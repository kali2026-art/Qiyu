import { describe, expect, it } from 'vitest'
import {
  ACTIVE_RECALL_MIN_INTERVAL,
  pickActiveRecallItem,
  renderActiveRecallBlock,
  shouldAttemptActiveRecall
} from '../../src/main/memory/active-recall'
import type { MemoryItem } from '../../src/shared/types'

const DAY_MS = 86_400_000

function item(overrides: Partial<MemoryItem> = {}): MemoryItem {
  return {
    id: 'm1',
    kind: 'detail',
    content: '用户喜欢喝咖啡',
    source: 'auto',
    enabled: true,
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  }
}

describe('shouldAttemptActiveRecall', () => {
  it('隔满 8 轮才允许，且按 15% 概率触发', () => {
    expect(
      shouldAttemptActiveRecall(ACTIVE_RECALL_MIN_INTERVAL - 1, undefined, () => 0)
    ).toBe(false)
    expect(
      shouldAttemptActiveRecall(ACTIVE_RECALL_MIN_INTERVAL, undefined, () => 0)
    ).toBe(true)
    expect(
      shouldAttemptActiveRecall(ACTIVE_RECALL_MIN_INTERVAL, undefined, () => 0.2)
    ).toBe(false)
  })

  it('以上次主动回忆为基准计算间隔', () => {
    expect(shouldAttemptActiveRecall(20, 15, () => 0)).toBe(false)
    expect(shouldAttemptActiveRecall(23, 15, () => 0)).toBe(true)
  })
})

describe('pickActiveRecallItem', () => {
  const now = 10 * DAY_MS

  it('只挑至少一天前更新且可注入的记忆', () => {
    const items = [
      item({ id: 'fresh', content: '刚聊过的事', updatedAt: now - 1000 }),
      item({
        id: 'avoid',
        content: '别主动提',
        sensitivity: 'avoid',
        updatedAt: now - 5 * DAY_MS
      }),
      item({
        id: 'off',
        content: '已停用',
        enabled: false,
        updatedAt: now - 5 * DAY_MS
      }),
      item({
        id: 'old',
        content: '一件旧事',
        weight: 2,
        updatedAt: now - 5 * DAY_MS
      })
    ]
    expect(pickActiveRecallItem(items, now)?.id).toBe('old')
  })

  it('回忆分高者优先', () => {
    const items = [
      item({ id: 'weak', content: '弱', weight: 1, updatedAt: now - 10 * DAY_MS }),
      item({
        id: 'strong',
        content: '强',
        weight: 3,
        updatedAt: now - 2 * DAY_MS
      })
    ]
    expect(pickActiveRecallItem(items, now)?.id).toBe('strong')
  })

  it('没有候选时返回 null', () => {
    expect(pickActiveRecallItem([item({ updatedAt: now })], now)).toBeNull()
  })
})

describe('renderActiveRecallBlock', () => {
  it('渲染主动回忆提示块', () => {
    const block = renderActiveRecallBlock(item({ content: '用户养过一只猫' }))
    expect(block).toContain('【主动回忆】')
    expect(block).toContain('- 用户养过一只猫')
  })
})
