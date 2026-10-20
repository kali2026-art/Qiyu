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
