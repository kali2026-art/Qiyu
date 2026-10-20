import type {
  ChatRequestMessage,
  MemoryEpisode,
  MemoryItem
} from '../../shared/types'
import {
  clampMemoryNumber,
  memoryContentLength,
  normalizeMemoryContent,
  normalizeTriggers
} from '../../shared/memory'
import { renderTurns, type MemoryTurn } from './extract'

export const EPISODE_INTERVAL_TURNS = 6
export const EPISODE_INTERVAL_TURNS_LOW = 10
export const EPISODE_EMOTION_INTENSITY_THRESHOLD = 0.5
export const EPISODE_SUMMARY_MAX_CHARS = 200
export const EPISODE_RETRIEVAL_MAX = 3
export const EPISODE_CHAR_BUDGET = 1200
export const EPISODE_MAX_STORED = 100

const DOMINANT_EMOTION_MAX_CHARS = 10

export interface EpisodeDraft {
  summary: string
  emotionalIntensity: number
  dominantEmotion?: string
  keywords?: string[]
}

/** 上次生成情节之后新抽取记忆的平均情绪强度；没有样本时视为平稳（0）。 */
export function windowEmotionIntensity(
  items: MemoryItem[],
  sinceTurn: number
): number {
  let total = 0
  let count = 0
  for (const item of items) {
    if (item.sourceTurnIndex === undefined || item.sourceTurnIndex <= sinceTurn) {
      continue
    }
    if (item.emotionalIntensity === undefined) continue
    total += item.emotionalIntensity
    count += 1
  }
  return count === 0 ? 0 : total / count
}

/** 情绪浓烈时 6 轮一段，情绪平稳时拉长到 10 轮。 */
export function episodeIntervalTurns(windowEmotion: number): number {
  return windowEmotion >= EPISODE_EMOTION_INTENSITY_THRESHOLD
    ? EPISODE_INTERVAL_TURNS
    : EPISODE_INTERVAL_TURNS_LOW
}

export function shouldGenerateEpisode(
  completedTurns: number,
  lastEpisodeTurn: number | undefined,
  windowEmotion: number
): boolean {
  if (completedTurns <= 0) return false
  return (
    completedTurns - (lastEpisodeTurn ?? 0) >=
    episodeIntervalTurns(windowEmotion)
  )
}

const SYSTEM_PROMPT = [
  '你是情节回忆助手。请把下面的对话片段压缩成一段情节摘要。',
  '要求：',
  '1. 只输出一个 JSON 对象，不要输出解释、前后缀或代码块标记。',
  '2. 形如 {"summary":"...","emotion":0.6,"dominantEmotion":"开心","keywords":["关键词"]}。',
  `3. summary 用第三人称概括这段时间发生了什么、用户的处境与感受，不超过 ${EPISODE_SUMMARY_MAX_CHARS} 字，不要逐句复述。`,
  '4. emotion 是 0 到 1 的整体情绪强度；dominantEmotion 用一个短词概括主要情绪；keywords 是 1 到 3 个以后可用来检索这段情节的短关键词，二者都可省略。',
  '5. 不要编造对话中没有的内容。'
].join('\n')

export function buildEpisodeMessages(
  turns: MemoryTurn[]
): ChatRequestMessage[] {
  return [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: renderTurns(turns) }
  ]
}

export function parseEpisodeOutput(raw: string): EpisodeDraft | null {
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

  const record = Array.isArray(payload) ? payload[0] : payload
  if (typeof record !== 'object' || record === null) return null
  const data = record as Record<string, unknown>
  if (typeof data.summary !== 'string') return null

  const normalized = normalizeMemoryContent(data.summary)
  if (!normalized) return null

  const draft: EpisodeDraft = {
    summary: Array.from(normalized).slice(0, EPISODE_SUMMARY_MAX_CHARS).join(''),
    emotionalIntensity: clampMemoryNumber(data.emotion, 0, 1) ?? 0
  }
  if (typeof data.dominantEmotion === 'string') {
    const emotion = normalizeMemoryContent(data.dominantEmotion)
    if (emotion && memoryContentLength(emotion) <= DOMINANT_EMOTION_MAX_CHARS) {
      draft.dominantEmotion = emotion
    }
  }
  const keywords = normalizeTriggers(data.keywords)
  if (keywords) draft.keywords = keywords
  return draft
}

/** 取最近的情节注入 prompt；命中当前话题关键词的情节优先，最多 3 段、1200 字。 */
export function pickEpisodesForInjection(
  episodes: MemoryEpisode[],
  options: { query?: string } = {}
): string[] {
  const query = normalizeMemoryContent(options.query ?? '').toLowerCase()
  const matches = (episode: MemoryEpisode): boolean => {
    if (query.length < 2) return false
    if (episode.summary.toLowerCase().includes(query)) return true
    return (
      episode.keywords?.some((keyword) =>
        query.includes(keyword.toLowerCase())
      ) ?? false
    )
  }

  const sorted = [...episodes].sort((left, right) => {
    const hit = Number(matches(right)) - Number(matches(left))
    return hit !== 0 ? hit : right.createdAt - left.createdAt
  })

  const picked = sorted
    .slice(0, EPISODE_RETRIEVAL_MAX)
    .map((episode) => episode.summary)
  const totalChars = (list: string[]): number =>
    list.reduce((total, entry) => total + memoryContentLength(entry) + 2, 0)
  while (picked.length > 1 && totalChars(picked) > EPISODE_CHAR_BUDGET) {
    picked.pop()
  }
  return picked
}
