import type { MemoryItem } from '../../shared/types'
import { isInjectable, recallScore } from './score'

export const ACTIVE_RECALL_MIN_INTERVAL = 8
export const ACTIVE_RECALL_PROBABILITY = 0.15
/** 至少一天没更新的记忆才算「旧事」，避免复述刚聊过的内容。 */
export const ACTIVE_RECALL_MIN_AGE_MS = 86_400_000

export function shouldAttemptActiveRecall(
  completedTurns: number,
  lastActiveRecallTurn: number | undefined,
  random: () => number
): boolean {
  if (
    completedTurns - (lastActiveRecallTurn ?? 0) <
    ACTIVE_RECALL_MIN_INTERVAL
  ) {
    return false
  }
  return random() < ACTIVE_RECALL_PROBABILITY
}

/** 从够老的活跃记忆里挑回忆分最高的一条；打平时挑更久没提起的。 */
export function pickActiveRecallItem(
  items: MemoryItem[],
  now: number
): MemoryItem | null {
  const candidates = items.filter(
    (item) =>
      isInjectable(item, now) &&
      now - item.updatedAt >= ACTIVE_RECALL_MIN_AGE_MS
  )
  if (candidates.length === 0) return null
  candidates.sort(
    (left, right) =>
      recallScore(right, now) - recallScore(left, now) ||
      left.updatedAt - right.updatedAt
  )
  return candidates[0]
}

export function renderActiveRecallBlock(item: MemoryItem): string {
  return [
    '【主动回忆】下面是一条被唤起的旧记忆：如果当前氛围合适，可以自然地提起它；不合适就忽略，不要生硬插入，也不要复述本说明。',
    `- ${item.content}`
  ].join('\n')
}
