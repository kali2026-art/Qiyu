import type { MemoryItem } from '../../shared/types'
import { MEMORY_LIMITS } from '../../shared/types'
import {
  countOfKind,
  findEvictionIndex,
  normalizeMemoryContent
} from '../../shared/memory'
import type { MemoryCandidate } from './extract'

export interface MergeExtractedInput {
  items: MemoryItem[]
  candidates: MemoryCandidate[]
  now: number
  createId: () => string
}

export interface MergeExtractedResult {
  items: MemoryItem[]
  added: number
  skipped: number
  evicted: number
}

function keyOf(content: string): string {
  return normalizeMemoryContent(content).toLowerCase()
}

export function mergeExtractedItems(
  input: MergeExtractedInput
): MergeExtractedResult {
  const next = input.items.map((item) => ({ ...item }))
  let added = 0
  let skipped = 0
  let evicted = 0

  const indexByContent = new Map<string, number>()
  const reindex = (): void => {
    indexByContent.clear()
    next.forEach((item, index) => indexByContent.set(keyOf(item.content), index))
  }
  reindex()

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

      if (countOfKind(next, 'core') >= MEMORY_LIMITS.core) {
        const evictIndex = findEvictionIndex(next, 'core')
        if (evictIndex === -1) {
          skipped += 1
          continue
        }
        next.splice(evictIndex, 1)
        evicted += 1
        reindex()
      }

      const target = indexByContent.get(key)
      if (target === undefined) {
        skipped += 1
        continue
      }
      next[target] = { ...next[target], kind: 'core', updatedAt: input.now }
      continue
    }

    if (countOfKind(next, candidate.kind) >= MEMORY_LIMITS[candidate.kind]) {
      const evictIndex = findEvictionIndex(next, candidate.kind)
      if (evictIndex === -1) {
        skipped += 1
        continue
      }
      next.splice(evictIndex, 1)
      evicted += 1
      reindex()
    }

    next.push({
      id: input.createId(),
      kind: candidate.kind,
      content,
      source: 'auto',
      enabled: true,
      createdAt: input.now,
      updatedAt: input.now
    })
    indexByContent.set(key, next.length - 1)
    added += 1
  }

  return { items: next, added, skipped, evicted }
}
