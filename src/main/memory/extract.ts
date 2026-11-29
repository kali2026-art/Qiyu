import type {
  ChatMessage,
  ChatRequestMessage,
  ConversationMemory,
  MemoryKind
} from '../../shared/types'
import { MEMORY_CONTENT_LIMITS } from '../../shared/types'
import {
  MEMORY_TAXONOMY_PROMPT,
  resolveMemoryCategory,
  type MemoryDomainId,
  type MemorySubcategoryId
} from '../../shared/memory-taxonomy'
import {
  clampMemoryNumber,
  memoryContentLength,
  normalizeEmotionName,
  normalizeMemoryContent,
  normalizeTriggers
} from '../../shared/memory'

export interface MemoryTurn {
  userMessageId: string
  userContent: string
  assistantMessageId: string
  assistantContent: string
}

export interface MemoryCandidate {
  kind: MemoryKind
  content: string
  domain?: MemoryDomainId
  subcategory?: MemorySubcategoryId
  emotion?: number
  /** 主要情绪名，例如「愉快」「犹豫」，最长 6 字 */
  dominantEmotion?: string
  triggers?: string[]
}

export const EXTRACTION_MAX_ITEMS = 8
export const EXTRACTION_MAX_CORE = 3
export const EXTRACTION_MIN_CHARS = 40
export const EXTRACTION_DETAIL_CONTEXT_LIMIT = 40

const SYSTEM_PROMPT = [
  '你是记忆整理助手。请从下面的对话中提取值得长期记住的事实与偏好。',
  '要求：',
  '1. 只输出 JSON 数组，不要输出解释、前后缀或代码块标记。',
  '2. 元素形如 {"kind":"core","content":"...","domain":"identity","subcategory":"basic_profile","emotion":0.6,"emotionName":"愉快","triggers":["关键词"]}，kind 只能是 core 或 detail。',
  '3. core 表示长期稳定的用户事实、身份、偏好或明确要求；detail 表示具体事件、项目细节或一次性约定。',
  '4. 每条记忆必须是单句陈述，不要包含换行，不要编造对话中没有出现的信息。',
  '5. domain 与 subcategory 只能从下列分类中选择，无法判断时可省略这两个字段：',
  MEMORY_TAXONOMY_PROMPT,
  '6. emotion 是 0 到 1 的情绪强度，emotionName 是这件事对应的情绪名（2 到 4 个字，如「愉快」「焦虑」「平静」「期待」），triggers 是 1 到 3 个以后可能用来检索这条记忆的短关键词，三者都可省略。',
  '7. 最多 8 条，其中 core 最多 3 条；没有值得记录的内容时输出 []。'
].join('\n')

function isFinalText(message: ChatMessage): boolean {
  return (
    message.kind === 'text' &&
    (message.status === 'done' || message.status === 'aborted') &&
    normalizeMemoryContent(message.content) !== ''
  )
}

export function collectTurns(
  messages: ChatMessage[],
  personaId: string | null,
  cursor: string | null
): MemoryTurn[] {
  let start = 0
  if (cursor) {
    const index = messages.findIndex((message) => message.id === cursor)
    if (index !== -1) start = index + 1
  }

  const turns: MemoryTurn[] = []
  let pending: ChatMessage | null = null

  for (let index = start; index < messages.length; index += 1) {
    const message = messages[index]
    if (message.role === 'user') {
      pending = isFinalText(message) ? message : null
      continue
    }
    if (message.role !== 'assistant') continue
    if ((message.personaId ?? null) !== personaId) continue

    const current = pending
    pending = null
    if (!current || !isFinalText(message)) continue

    turns.push({
      userMessageId: current.id,
      userContent: current.content,
      assistantMessageId: message.id,
      assistantContent: message.content
    })
  }

  return turns
}

export function renderTurns(turns: MemoryTurn[]): string {
  return turns
    .map(
      (turn) =>
        `用户：${normalizeMemoryContent(turn.userContent)}\n助手：${normalizeMemoryContent(turn.assistantContent)}`
    )
    .join('\n\n')
}

export function extractionCharCount(turns: MemoryTurn[]): number {
  return turns.reduce(
    (total, turn) =>
      total +
      memoryContentLength(turn.userContent) +
      memoryContentLength(turn.assistantContent),
    0
  )
}

export function meetsExtractionThreshold(turns: MemoryTurn[]): boolean {
  return turns.length > 0 && extractionCharCount(turns) >= EXTRACTION_MIN_CHARS
}

export function summarizeMemory(memory: ConversationMemory): string {
  const enabled = memory.items.filter((item) => item.enabled)
  const core = enabled.filter((item) => item.kind === 'core')
  const detail = enabled
    .filter((item) => item.kind === 'detail')
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, EXTRACTION_DETAIL_CONTEXT_LIMIT)

  return [
    '核心记忆：',
    ...(core.length ? core.map((item) => `- ${item.content}`) : ['（暂无）']),
    '细节记忆：',
    ...(detail.length ? detail.map((item) => `- ${item.content}`) : ['（暂无）'])
  ].join('\n')
}

export function buildExtractionMessages(input: {
  turns: MemoryTurn[]
  memory: ConversationMemory
}): ChatRequestMessage[] {
  const userContent = [
    '已有记忆（避免重复）：',
    summarizeMemory(input.memory),
    '',
    '新增对话：',
    renderTurns(input.turns)
  ].join('\n')

  return [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: userContent }
  ]
}

function parseCandidates(value: unknown[]): MemoryCandidate[] {
  const candidates: MemoryCandidate[] = []
  const seen = new Set<string>()
  let coreCount = 0

  for (const entry of value) {
    if (candidates.length >= EXTRACTION_MAX_ITEMS) break
    if (typeof entry !== 'object' || entry === null) continue
    const record = entry as Record<string, unknown>
    const kind = record.kind
    if (kind !== 'core' && kind !== 'detail') continue
    if (typeof record.content !== 'string') continue

    const content = normalizeMemoryContent(record.content)
    if (!content) continue
    if (memoryContentLength(content) > MEMORY_CONTENT_LIMITS[kind]) continue
    if (kind === 'core' && coreCount >= EXTRACTION_MAX_CORE) continue

    const key = content.toLowerCase()
    if (seen.has(key)) continue

    seen.add(key)
    if (kind === 'core') coreCount += 1
    const category = resolveMemoryCategory(record.domain, record.subcategory)
    const emotion = clampMemoryNumber(record.emotion, 0, 1)
    const dominantEmotion = normalizeEmotionName(record.emotionName)
    const triggers = normalizeTriggers(record.triggers)

    const candidate: MemoryCandidate = { kind, content, ...(category ?? {}) }
    if (emotion !== undefined) candidate.emotion = emotion
    if (dominantEmotion !== undefined) candidate.dominantEmotion = dominantEmotion
    if (triggers !== undefined) candidate.triggers = triggers
    candidates.push(candidate)
  }

  return candidates
}

export function parseExtractionOutput(raw: string): MemoryCandidate[] | null {
  const text = raw.trim()
  if (!text) return null

  let payload: unknown
  try {
    payload = JSON.parse(text)
  } catch {
    const fenced = text.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i)
    if (!fenced) return null
    try {
      payload = JSON.parse(fenced[1])
    } catch {
      return null
    }
  }

  if (!Array.isArray(payload)) return null
  if (payload.length === 0) return []

  const candidates = parseCandidates(payload)
  return candidates.length > 0 ? candidates : null
}
