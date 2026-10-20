import { describe, expect, it } from 'vitest'
import type { MemoryItem } from '../../src/shared/types'
import {
  PERIODIC_CONTRADICTION_SAMPLE_PAIRS,
  buildContradictionMessages,
  parseContradictionOutput,
  pickContradictionPairs,
  weakerOfPair
} from '../../src/main/memory/contradiction'

const NOW = 1_756_000_000_000

function item(overrides: Partial<MemoryItem> = {}): MemoryItem {
  return {
    id: 'm1',
    kind: 'detail',
    content: '用户喜欢喝美式咖啡',
    source: 'auto',
    enabled: true,
    weight: 2,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides
  }
}

describe('pickContradictionPairs', () => {
  it('挑出措辞相近的高权重对子', () => {
    const pairs = pickContradictionPairs(
      [
        item({ id: 'a' }),
        item({ id: 'b', content: '用户讨厌喝美式咖啡' }),
        item({ id: 'c', content: '项目使用 Electron' })
      ],
      NOW
    )

    expect(pairs).toHaveLength(1)
    expect(pairs[0].a.id).toBe('a')
    expect(pairs[0].b.id).toBe('b')
  })

  it('低权重、停用与 avoid 的记忆不参与', () => {
    const pairs = pickContradictionPairs(
      [
        item({ id: 'a', weight: 1 }),
        item({ id: 'b', content: '用户讨厌喝美式咖啡', enabled: false }),
        item({
          id: 'c',
          content: '用户喜欢喝美式咖啡',
          sensitivity: 'avoid'
        })
      ],
      NOW
    )

    expect(pairs).toHaveLength(0)
  })

  it('最多取 3 对且同一条记忆不重复出现', () => {
    const items = [
      item({ id: 'a', content: '用户喜欢喝美式咖啡' }),
      item({ id: 'b', content: '用户讨厌喝美式咖啡' }),
      item({ id: 'c', content: '用户喜欢喝美式咖啡呀' }),
      item({ id: 'd', content: '用户住在杭州西湖区' }),
      item({ id: 'e', content: '用户搬离了杭州西湖区' }),
      item({ id: 'f', content: '用户是前端工程师' }),
      item({ id: 'g', content: '用户不是前端工程师' }),
      item({ id: 'h', content: '用户养了一只猫' }),
      item({ id: 'i', content: '用户没养任何猫' })
    ]

    const pairs = pickContradictionPairs(items, NOW)

    expect(pairs.length).toBeLessThanOrEqual(PERIODIC_CONTRADICTION_SAMPLE_PAIRS)
    const ids = pairs.flatMap((pair) => [pair.a.id, pair.b.id])
    expect(new Set(ids).size).toBe(ids.length)
  })
})

describe('buildContradictionMessages', () => {
  it('按序号列出记忆对', () => {
    const messages = buildContradictionMessages([
      { a: item({ id: 'a' }), b: item({ id: 'b', content: '用户讨厌喝美式咖啡' }), similarity: 0.5 }
    ])
    expect(messages[0].role).toBe('system')
    expect(messages[1].content).toContain('记忆对 1')
    expect(messages[1].content).toContain('A. 用户喜欢喝美式咖啡')
    expect(messages[1].content).toContain('B. 用户讨厌喝美式咖啡')
  })
})

describe('parseContradictionOutput', () => {
  it('按 pair 序号映射判断结果', () => {
    expect(
      parseContradictionOutput(
        '[{"pair":2,"contradictory":true},{"pair":1,"contradictory":false}]',
        2
      )
    ).toEqual([false, true])
  })

  it('非法输出与空判断返回 null', () => {
    expect(parseContradictionOutput('not json', 2)).toBeNull()
    expect(parseContradictionOutput('[]', 2)).toBeNull()
    expect(parseContradictionOutput('[{"pair":9,"contradictory":true}]', 2)).toBeNull()
  })

  it('兼容代码块包裹', () => {
    expect(
      parseContradictionOutput('```json\n[{"pair":1,"contradictory":true}]\n```', 1)
    ).toEqual([true])
  })
})

describe('weakerOfPair', () => {
  it('回忆分低者退役，打平时保留较新的', () => {
    const weak = item({ id: 'weak', weight: 1.5 })
    const strong = item({ id: 'strong', weight: 3 })
    expect(weakerOfPair({ a: strong, b: weak, similarity: 0.5 }, NOW).id).toBe(
      'weak'
    )

    const older = item({ id: 'older', updatedAt: NOW - 1000 })
    const newer = item({ id: 'newer', updatedAt: NOW })
    expect(weakerOfPair({ a: newer, b: older, similarity: 0.5 }, NOW).id).toBe(
      'older'
    )
  })
})
