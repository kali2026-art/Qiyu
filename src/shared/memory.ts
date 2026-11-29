import {
  MEMORY_CONTENT_LIMITS,
  MEMORY_LIMITS,
  type MemoryItem,
  type MemoryKind
} from './types'

const CONVERSATION_ID = /^[A-Za-z0-9_-]+$/

export function normalizeMemoryContent(content: string): string {
  return content
    .replace(/\r\n?/g, '\n')
    .replace(/\s+/g, ' ')
    .trim()
}

export function clampMemoryNumber(
  value: unknown,
  min: number,
  max: number
): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined
  return Math.min(max, Math.max(min, value))
}

export const MEMORY_TRIGGER_MAX = 5
export const MEMORY_TRIGGER_LENGTH_MAX = 20

export function normalizeTriggers(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const triggers: string[] = []
  const seen = new Set<string>()
  for (const entry of value) {
    if (typeof entry !== 'string') continue
    const trigger = normalizeMemoryContent(entry).slice(0, MEMORY_TRIGGER_LENGTH_MAX)
    if (!trigger) continue
    const key = trigger.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    triggers.push(trigger)
    if (triggers.length >= MEMORY_TRIGGER_MAX) break
  }
  return triggers.length > 0 ? triggers : undefined
}

export const MEMORY_EMOTION_LENGTH_MAX = 6

/** 情绪名只保留短标签，超长或空的直接丢弃 */
export function normalizeEmotionName(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const name = normalizeMemoryContent(value).slice(0, MEMORY_EMOTION_LENGTH_MAX)
  return name || undefined
}

/** 细节保留度的半衰期（天）：越久没被想起，细节掉得越多 */
export const MEMORY_RETENTION_HALF_LIFE_DAYS = 180
/** 记忆不会彻底清零，长期没被想起也只掉到这个下限 */
export const MEMORY_RETENTION_FLOOR = 30
const DAY_MS = 24 * 60 * 60 * 1000

/**
 * 结算某条记忆此刻的细节保留度（0-100 整数）。
 * 以最近一次被想起的时间为锚点做指数衰减；被想起时由写入侧回补结算值。
 */
export function memoryRetention(
  item: Pick<MemoryItem, 'detailRetention' | 'lastRecalledAt' | 'updatedAt'>,
  now: number
): number {
  const base = clampMemoryNumber(item.detailRetention, 0, 100) ?? 100
  const anchor = item.lastRecalledAt ?? item.updatedAt
  const days = Math.max(0, now - anchor) / DAY_MS
  const decayed = base * Math.pow(0.5, days / MEMORY_RETENTION_HALF_LIFE_DAYS)
  return Math.round(Math.max(MEMORY_RETENTION_FLOOR, decayed))
}

/**
 * 把当前细节保留度按天数向未来投影（只降不升，不低于下限）。
 * 用于图谱的「时间流速」模拟：不写库，只算一个观感用的值。
 */
export function projectRetention(retention: number, days: number): number {
  const base = clampMemoryNumber(retention, 0, 100) ?? 100
  if (!(days > 0)) return Math.round(base)
  const decayed = base * Math.pow(0.5, days / MEMORY_RETENTION_HALF_LIFE_DAYS)
  return Math.round(Math.max(MEMORY_RETENTION_FLOOR, decayed))
}

export function memoryContentLength(content: string): number {
  return Array.from(content).length
}

export function memoryKindLabel(kind: MemoryKind): string {
  return kind === 'core' ? '核心' : '细节'
}

export function memoryContentError(
  kind: MemoryKind,
  content: string
): string | null {
  const text = normalizeMemoryContent(content)
  if (!text) return '记忆内容不能为空'
  const limit = MEMORY_CONTENT_LIMITS[kind]
  if (memoryContentLength(text) > limit) {
    return `${memoryKindLabel(kind)}记忆最多 ${limit} 字`
  }
  return null
}

export function truncateMemoryContent(
  content: string,
  kind: MemoryKind
): string {
  const limit = MEMORY_CONTENT_LIMITS[kind]
  const chars = Array.from(normalizeMemoryContent(content))
  return chars.length > limit ? chars.slice(0, limit).join('') : chars.join('')
}

export function countOfKind(items: MemoryItem[], kind: MemoryKind): number {
  return items.filter((item) => item.kind === kind).length
}

export function findEvictionIndex(
  items: MemoryItem[],
  kind: MemoryKind
): number {
  let index = -1
  let oldest = Number.POSITIVE_INFINITY
  items.forEach((item, current) => {
    if (item.kind !== kind) return
    if (!item.enabled || item.source !== 'auto') return
    if (item.updatedAt < oldest) {
      oldest = item.updatedAt
      index = current
    }
  })
  return index
}

export function fullLayerMessage(kind: MemoryKind): string {
  return `${memoryKindLabel(kind)}记忆已满 ${MEMORY_LIMITS[kind]} 条，请先删除或停用部分记忆`
}

export function isValidConversationId(id: string): boolean {
  return CONVERSATION_ID.test(id)
}
