import { describe, expect, it } from 'vitest'
import type { MemoryItem } from '../../src/shared/types'
import {
  CONSOLIDATED_DECAY_LAMBDA,
  JACCARD_MERGE_THRESHOLD,
  MIN_CONFIDENCE_FOR_INJECTION,
  RETIRED_GRACE_DAYS,
  decayFactor,
  isInjectable,
  jaccardSimilarity,
  memoryLifecycle,
  memoryMeta,
  recallScore,
  searchScore
} from '../../src/main/memory/score'

const DAY = 86_400_000
const NOW = 1_756_000_000_000

function item(overrides: Partial<MemoryItem> = {}): MemoryItem {
  return {
    id: 'm1',
    kind: 'detail',
    content: '用户喜欢喝咖啡',
    source: 'auto',
    enabled: true,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides
  }
}

describe('memoryMeta', () => {
  it('未分类条目回落到默认参数且不衰减', () => {
    expect(memoryMeta(item())).toEqual({
      weight: 1,
      confidence: 0.8,
      decayLambda: 0,
      selfRelevance: 0.7
    })
  })

  it('分类提供默认值，条目显式值优先，λ 只由分类决定', () => {
    const meta = memoryMeta(
      item({
        domain: 'identity',
        subcategory: 'basic_profile',
        weight: 5,
        confidence: 0.6,
        selfRelevance: 0.5
      })
    )

    expect(meta).toEqual({
      weight: 5,
      confidence: 0.6,
      decayLambda: 0.001,
      selfRelevance: 0.5
    })
  })

  it('整合洞察覆盖 λ 但保留子类退役期限', () => {
    const meta = memoryMeta(
      item({
        domain: 'temporal',
        subcategory: 'now',
        factLayer: 'consolidated'
      })
    )

    expect(meta.decayLambda).toBe(CONSOLIDATED_DECAY_LAMBDA)
    expect(meta.retireDays).toBe(3)
  })
})

describe('decayFactor', () => {
  it('λ 为 0 时不衰减', () => {
    expect(decayFactor(item({ updatedAt: NOW - 365 * DAY }), NOW)).toBe(1)
  })

  it('按子类 λ 指数衰减', () => {
    const mood = item({ domain: 'inner', subcategory: 'mood' })
    expect(decayFactor(mood, NOW)).toBe(1)
    expect(decayFactor(mood, NOW + 10 * DAY)).toBeCloseTo(Math.exp(-0.5), 5)
  })
})

describe('recallScore', () => {
  it('叠加权重、衰减、自我相关与情绪强度', () => {
    const strong = item({
      domain: 'identity',
      subcategory: 'basic_profile',
      emotionalIntensity: 0.8
    })
    expect(recallScore(strong, NOW)).toBeCloseTo(3 * 1 * 1 * 1.4, 5)
  })
})

describe('searchScore', () => {
  it('触发词命中权重翻倍', () => {
    const base = item({ triggers: ['咖啡'] })
    const query = '今天想喝咖啡'

    expect(searchScore(base, { query, now: NOW })).toBeCloseTo(
      searchScore(base, { now: NOW }) * 2,
      5
    )
    expect(searchScore(base, { query: '想喝茶', now: NOW })).toBeCloseTo(
      searchScore(base, { now: NOW }),
      5
    )
  })

  it('4 小时内更新有加成，超出窗口没有', () => {
    const fresh = item({ updatedAt: NOW - 3_600_000 })
    const stale = item({ updatedAt: NOW - 5 * 3_600_000 })

    expect(searchScore(fresh, { now: NOW })).toBeCloseTo(0.7 * 1.8, 5)
    expect(searchScore(stale, { now: NOW })).toBeCloseTo(0.7, 5)
  })
})

describe('memoryLifecycle', () => {
  it('没有退役期限的条目始终活跃', () => {
    expect(memoryLifecycle(item({ updatedAt: NOW - 1000 * DAY }), NOW)).toBe(
      'active'
    )
  })

  it('到期后先进入退役，宽限期结束才算过期', () => {
    const now = item({
      domain: 'temporal',
      subcategory: 'now',
      updatedAt: NOW - 4 * DAY
    })
    expect(memoryLifecycle(now, NOW)).toBe('retired')
    expect(memoryLifecycle(now, NOW + 20 * DAY)).toBe('retired')
    expect(memoryLifecycle(now, NOW + (RETIRED_GRACE_DAYS + 1) * DAY)).toBe(
      'expired'
    )
  })

  it('矛盾退役的条目按显式状态判断，同样保留 30 天宽限', () => {
    const retired = item({ status: 'retired', updatedAt: NOW - 10 * DAY })
    expect(memoryLifecycle(retired, NOW)).toBe('retired')
    expect(memoryLifecycle(retired, NOW + 21 * DAY)).toBe('expired')
  })
})

describe('isInjectable', () => {
  it('停用、低置信度或退役的记忆不注入', () => {
    expect(isInjectable(item({ enabled: false }), NOW)).toBe(false)
    expect(
      isInjectable(
        item({ confidence: MIN_CONFIDENCE_FOR_INJECTION - 0.01 }),
        NOW
      )
    ).toBe(false)
    expect(
      isInjectable(
        item({ domain: 'temporal', subcategory: 'now', updatedAt: NOW - 4 * DAY }),
        NOW
      )
    ).toBe(false)
    expect(isInjectable(item({ status: 'retired' }), NOW)).toBe(false)
    expect(isInjectable(item(), NOW)).toBe(true)
  })

  it('标记为 avoid 的记忆不主动注入', () => {
    expect(isInjectable(item({ sensitivity: 'avoid' }), NOW)).toBe(false)
  })
})

describe('jaccardSimilarity', () => {
  it('相同内容为 1，完全无关接近 0', () => {
    expect(jaccardSimilarity('用户喜欢喝咖啡', '用户喜欢喝咖啡')).toBe(1)
    expect(jaccardSimilarity('用户喜欢喝咖啡', '项目使用 Electron')).toBeLessThan(
      JACCARD_MERGE_THRESHOLD
    )
  })

  it('忽略空白与标点，近似表述达到合并阈值', () => {
    expect(
      jaccardSimilarity('用户喜欢喝咖啡。', '用户 喜欢喝 咖啡')
    ).toBeGreaterThanOrEqual(JACCARD_MERGE_THRESHOLD)
  })
})
