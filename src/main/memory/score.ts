import { memoryMetaOf, type MemoryMeta } from '../../shared/memory-taxonomy'
import { normalizeMemoryContent } from '../../shared/memory'
import type { MemoryItem } from '../../shared/types'

export const MIN_CONFIDENCE_FOR_INJECTION = 0.55
export const TRIGGER_MATCH_BOOST = 2
export const RECENCY_BOOST_WINDOW_HOURS = 4
export const RECENCY_BOOST_FACTOR = 1.8
export const RETIRED_GRACE_DAYS = 30
export const JACCARD_MERGE_THRESHOLD = 0.42
export const CORE_MEMORY_WEIGHT_THRESHOLD = 3.0
export const CORE_MEMORY_MAX_COUNT = 12
export const CONSOLIDATED_DECAY_LAMBDA = 0.003

const DAY_MS = 86_400_000
const HOUR_MS = 3_600_000

export type MemoryLifecycle = 'active' | 'retired' | 'expired'

/**
 * 记忆的实际打分参数：条目上的显式值优先，缺失时回落到子类默认值。
 * λ 与退役天数只由子类决定，避免同一条目在不同人格间漂移；
 * 整合洞察属于更稳定的记忆层，统一使用更低的 λ。
 */
export function memoryMeta(item: MemoryItem): MemoryMeta {
  const base = memoryMetaOf(item.domain, item.subcategory)
  return {
    weight: item.weight ?? base.weight,
    confidence: item.confidence ?? base.confidence,
    selfRelevance: item.selfRelevance ?? base.selfRelevance,
    decayLambda:
      item.factLayer === 'consolidated'
        ? CONSOLIDATED_DECAY_LAMBDA
        : base.decayLambda,
    ...(base.retireDays !== undefined ? { retireDays: base.retireDays } : {})
  }
}

export function decayFactor(item: MemoryItem, now: number): number {
  const lambda = memoryMeta(item).decayLambda
  if (lambda === 0) return 1
  const days = Math.max(0, (now - item.updatedAt) / DAY_MS)
  return Math.exp(-lambda * days)
}

export function recallScore(item: MemoryItem, now: number): number {
  const meta = memoryMeta(item)
  const emotion = item.emotionalIntensity ?? 0
  return (
    meta.weight *
    decayFactor(item, now) *
    meta.selfRelevance *
    (1 + emotion * 0.5)
  )
}

function matchesTrigger(item: MemoryItem, query: string): boolean {
  if (!query || !item.triggers?.length) return false
  return item.triggers.some((trigger) => {
    const normalized = normalizeMemoryContent(trigger).toLowerCase()
    return normalized !== '' && query.includes(normalized)
  })
}

export interface MemoryScoreOptions {
  query?: string
  now?: number
}

export function searchScore(
  item: MemoryItem,
  options: MemoryScoreOptions = {}
): number {
  const now = options.now ?? Date.now()
  const query = normalizeMemoryContent(options.query ?? '').toLowerCase()

  let score = recallScore(item, now)
  if (matchesTrigger(item, query)) score *= TRIGGER_MATCH_BOOST

  const age = now - item.updatedAt
  if (age >= 0 && age <= RECENCY_BOOST_WINDOW_HOURS * HOUR_MS) {
    score *= RECENCY_BOOST_FACTOR
  }
  return score
}

export function memoryLifecycle(
  item: MemoryItem,
  now: number
): MemoryLifecycle {
  if (item.status === 'retired') {
    const retiredDays = (now - item.updatedAt) / DAY_MS
    return retiredDays >= RETIRED_GRACE_DAYS ? 'expired' : 'retired'
  }

  const retireDays = memoryMeta(item).retireDays
  if (retireDays === undefined) return 'active'

  const days = (now - item.updatedAt) / DAY_MS
  if (days < retireDays) return 'active'
  if (days < retireDays + RETIRED_GRACE_DAYS) return 'retired'
  return 'expired'
}

export function isInjectable(item: MemoryItem, now: number): boolean {
  if (!item.enabled) return false
  if (item.sensitivity === 'avoid') return false
  if (memoryMeta(item).confidence < MIN_CONFIDENCE_FOR_INJECTION) return false
  return memoryLifecycle(item, now) === 'active'
}

function bigrams(content: string): Set<string> {
  const text = normalizeMemoryContent(content)
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, '')
  const chars = Array.from(text)
  if (chars.length === 0) return new Set()
  if (chars.length === 1) return new Set(chars)
  const result = new Set<string>()
  for (let index = 0; index < chars.length - 1; index += 1) {
    result.add(chars[index] + chars[index + 1])
  }
  return result
}

/** 字符二元组 Jaccard 相似度，用于判断两条记忆是否在说同一件事。 */
export function jaccardSimilarity(a: string, b: string): number {
  const left = bigrams(a)
  const right = bigrams(b)
  if (left.size === 0 || right.size === 0) return 0

  let intersection = 0
  for (const token of left) {
    if (right.has(token)) intersection += 1
  }
  const union = left.size + right.size - intersection
  return union === 0 ? 0 : intersection / union
}
