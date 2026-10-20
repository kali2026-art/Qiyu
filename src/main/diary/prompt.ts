import type { ChatRequestMessage, Persona } from '../../shared/types'
import { DIARY_LIMITS } from '../../shared/types'
import { AppError } from '../errors'

export interface DiaryPromptInput {
  persona: Persona | null
  date: string
  digest: string
}

const RULES = [
  '现在请以你的身份写一篇今天的日记。',
  '要求：',
  '1. 用第一人称书写，语气与你的性格保持一致。',
  '2. 只依据给出的对话摘要，不要编造未发生的事。',
  '3. 正文 300 到 600 字，分 2 到 4 段，写真实感受与细节，不要写成流水账。',
  `4. 标题不超过 ${DIARY_LIMITS.title} 字，情绪词不超过 ${DIARY_LIMITS.mood} 字，关键词最多 ${DIARY_LIMITS.keywords} 个。`,
  '5. 只输出 JSON，不要输出代码块以外的任何说明，格式：',
  '{"title":"标题","content":"正文","mood":"情绪","keywords":["关键词"]}'
].join('\n')

function clip(value: unknown, max: number): string {
  if (typeof value !== 'string') return ''
  return Array.from(value.trim()).slice(0, max).join('')
}

function normalizeKeywords(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const seen = new Set<string>()
  const result: string[] = []
  for (const item of raw) {
    const keyword = clip(item, DIARY_LIMITS.keyword)
    if (!keyword || seen.has(keyword)) continue
    seen.add(keyword)
    result.push(keyword)
    if (result.length >= DIARY_LIMITS.keywords) break
  }
  return result.length > 0 ? result : undefined
}

export function buildDiaryMessages(input: DiaryPromptInput): ChatRequestMessage[] {
  const identity = input.persona?.systemPrompt?.trim()
    ? input.persona.systemPrompt.trim()
    : '你是一个善于观察、愿意坦诚记录内心的对话助手。'
  const name = input.persona?.name?.trim() || '助手'

  return [
    {
      role: 'system',
      content: `${identity}\n\n你的名字是「${name}」。\n\n${RULES}`
    },
    {
      role: 'user',
      content: `日期：${input.date}\n\n今天的对话摘要：\n${input.digest}\n\n请写今天的日记。`
    }
  ]
}

function stripFence(raw: string): string {
  const text = raw.trim()
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(text)
  return fenced ? fenced[1].trim() : text
}

function fallbackFromText(text: string): {
  title: string
  content: string
} {
  const lines = text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
  if (lines.length === 0) return { title: '', content: '' }
  if (lines.length === 1) return { title: '', content: lines[0] }

  const title = lines[0].replace(/^#+\s*/, '').trim()
  return { title, content: lines.slice(1).join('\n') }
}

export function parseDiaryOutput(raw: string): {
  title: string
  content: string
  mood?: string
  keywords?: string[]
} {
  const text = stripFence(raw)
  let parsed: unknown = null
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start !== -1 && end > start) {
    try {
      parsed = JSON.parse(text.slice(start, end + 1))
    } catch {
      parsed = null
    }
  }

  let title = ''
  let content = ''
  let mood = ''
  let keywords: string[] | undefined

  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    const record = parsed as Record<string, unknown>
    title = clip(record.title, DIARY_LIMITS.title)
    content = clip(record.content, DIARY_LIMITS.content)
    mood = clip(record.mood, DIARY_LIMITS.mood)
    keywords = normalizeKeywords(record.keywords)
  } else {
    const fallback = fallbackFromText(text)
    title = clip(fallback.title, DIARY_LIMITS.title)
    content = clip(fallback.content, DIARY_LIMITS.content)
  }

  if (!content) throw new AppError('server', '日记生成失败')

  return {
    title,
    content,
    ...(mood ? { mood } : {}),
    ...(keywords ? { keywords } : {})
  }
}
