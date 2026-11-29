import type { MemoryItem } from '../../shared/types'
import { MEMORY_LIMITS } from '../../shared/types'
import {
  countOfKind,
  findEvictionIndex,
  memoryContentLength,
  normalizeMemoryContent,
  normalizeTriggers
} from '../../shared/memory'
import { memoryMetaOf } from '../../shared/memory-taxonomy'
import type { MemoryCandidate } from './extract'
import {
  CORE_MEMORY_MAX_COUNT,
  CORE_MEMORY_WEIGHT_THRESHOLD,
  JACCARD_MERGE_THRESHOLD,
  jaccardSimilarity,
  memoryMeta,
  recallScore
} from './score'

export const MERGE_WEIGHT_BONUS = 0.5

export interface MergeExtractedInput {
  items: MemoryItem[]
  candidates: MemoryCandidate[]
  now: number
  createId: () => string
  turnIndex?: number
}

export interface MergeExtractedResult {
  items: MemoryItem[]
  added: number
  skipped: number
  evicted: number
  merged: number
}

function keyOf(content: string): string {
  return normalizeMemoryContent(content).toLowerCase()
}

function categoryOf(candidate: MemoryCandidate): Partial<MemoryItem> {
  return candidate.domain && candidate.subcategory
    ? { domain: candidate.domain, subcategory: candidate.subcategory }
    : {}
}

function categoryCompatible(
  item: MemoryItem,
  candidate: MemoryCandidate
): boolean {
  if (!item.domain || !item.subcategory) return true
  if (!candidate.domain || !candidate.subcategory) return true
  return (
    item.domain === candidate.domain &&
    item.subcategory === candidate.subcategory
  )
}

function mergeTriggers(
  current: string[] | undefined,
  incoming: string[] | undefined
): string[] | undefined {
  return normalizeTriggers([...(current ?? []), ...(incoming ?? [])])
}

/** 把一次新的抽取结果合并进已有记忆：权重累加，其余信息取更强的一方。 */
function applyMerge(
  existing: MemoryItem,
  candidate: MemoryCandidate,
  now: number
): MemoryItem {
  const base = memoryMeta(existing)
  const incoming = memoryMetaOf(candidate.domain, candidate.subcategory)
  const longer =
    memoryContentLength(candidate.content) > memoryContentLength(existing.content)
      ? candidate.content
      : existing.content
  const triggers = mergeTriggers(existing.triggers, candidate.triggers)
  const emotion = Math.max(
    existing.emotionalIntensity ?? 0,
    candidate.emotion ?? 0
  )
  const category =
    existing.domain && existing.subcategory ? {} : categoryOf(candidate)
  const dominantEmotion = candidate.dominantEmotion ?? existing.dominantEmotion

  return {
    ...existing,
    kind: candidate.kind === 'core' ? 'core' : existing.kind,
    ...category,
    content: longer,
    weight: base.weight + MERGE_WEIGHT_BONUS,
    confidence: Math.max(base.confidence, incoming.confidence),
    ...(triggers ? { triggers } : {}),
    ...(emotion > 0 ? { emotionalIntensity: emotion } : {}),
    ...(dominantEmotion ? { dominantEmotion } : {}),
    // 又被重新提到，说明细节刚被验证过，保留度回满
    detailRetention: 100,
    lastRecalledAt: now,
    updatedAt: now
  }
}

function findSimilarIndex(
  items: MemoryItem[],
  candidate: MemoryCandidate
): number {
  let best = -1
  let bestScore = JACCARD_MERGE_THRESHOLD

  items.forEach((item, index) => {
    if (!categoryCompatible(item, candidate)) return
    const score = jaccardSimilarity(item.content, candidate.content)
    if (score < bestScore) return
    if (score > bestScore || best === -1) {
      bestScore = score
      best = index
      return
    }
    if (items[best].updatedAt < item.updatedAt) best = index
  })

  return best
}

export function mergeExtractedItems(
  input: MergeExtractedInput
): MergeExtractedResult {
  const next = input.items.map((item) => ({ ...item }))
  let added = 0
  let skipped = 0
  let evicted = 0
  let merged = 0

  const indexByContent = new Map<string, number>()
  const reindex = (): void => {
    indexByContent.clear()
    next.forEach((item, index) => indexByContent.set(keyOf(item.content), index))
  }
  reindex()

  const evict = (kind: MemoryCandidate['kind']): boolean => {
    if (countOfKind(next, kind) < MEMORY_LIMITS[kind]) return true
    const evictIndex = findEvictionIndex(next, kind)
    if (evictIndex === -1) return false
    next.splice(evictIndex, 1)
    evicted += 1
    reindex()
    return true
  }

  for (const candidate of input.candidates) {
    const content = normalizeMemoryContent(candidate.content)
    if (!content) {
      skipped += 1
      continue
    }

    const key = keyOf(content)
    const existingIndex = indexByContent.get(key)

    if (existingIndex !== undefined) {
      const existing = next[existingIndex]
      if (candidate.kind !== 'core' || existing.kind !== 'detail') {
        skipped += 1
        continue
      }
      if (!evict('core')) {
        skipped += 1
        continue
      }

      const target = indexByContent.get(key)
      if (target === undefined) {
        skipped += 1
        continue
      }
      next[target] = applyMerge(next[target], { ...candidate, content }, input.now)
      reindex()
      continue
    }

    const similarIndex = findSimilarIndex(next, candidate)
    if (similarIndex !== -1) {
      const existing = next[similarIndex]
      if (candidate.kind === 'detail' && existing.kind === 'core') {
        skipped += 1
        continue
      }
      if (candidate.kind === 'core' && existing.kind === 'detail') {
        if (!evict('core')) {
          skipped += 1
          continue
        }
      }

      const target = findSimilarIndex(next, candidate)
      if (target === -1) {
        skipped += 1
        continue
      }
      next[target] = applyMerge(next[target], { ...candidate, content }, input.now)
      reindex()
      merged += 1
      continue
    }

    if (!evict(candidate.kind)) {
      skipped += 1
      continue
    }

    const meta = memoryMetaOf(candidate.domain, candidate.subcategory)
    next.push({
      id: input.createId(),
      kind: candidate.kind,
      content,
      source: 'auto',
      enabled: true,
      ...categoryOf(candidate),
      weight: meta.weight,
      confidence: meta.confidence,
      selfRelevance: meta.selfRelevance,
      ...(candidate.emotion !== undefined
        ? { emotionalIntensity: candidate.emotion }
        : {}),
      ...(candidate.dominantEmotion
        ? { dominantEmotion: candidate.dominantEmotion }
        : {}),
      recallCount: 0,
      detailRetention: 100,
      ...(candidate.triggers ? { triggers: candidate.triggers } : {}),
      ...(input.turnIndex !== undefined
        ? { sourceTurnIndex: input.turnIndex }
        : {}),
      createdAt: input.now,
      updatedAt: input.now
    })
    indexByContent.set(key, next.length - 1)
    added += 1
  }

  rebalanceTiers(next, input.now)
  return { items: next, added, skipped, evicted, merged }
}

/**
 * 核心席位再平衡：权重复利到阈值的启用细节自动升为核心；
 * 核心超出席位上限时，按当前回忆分把最弱者降回细节。
 */
export function rebalanceTiers(items: MemoryItem[], now: number): void {
  for (const item of items) {
    if (item.kind !== 'detail' || !item.enabled) continue
    if (memoryMeta(item).weight >= CORE_MEMORY_WEIGHT_THRESHOLD) {
      item.kind = 'core'
    }
  }

  const cores = items.filter((item) => item.kind === 'core')
  if (cores.length <= CORE_MEMORY_MAX_COUNT) return

  cores.sort((a, b) => recallScore(a, now) - recallScore(b, now))
  let excess = cores.length - CORE_MEMORY_MAX_COUNT
  for (const item of cores) {
    if (excess <= 0) break
    item.kind = 'detail'
    excess -= 1
  }
}
