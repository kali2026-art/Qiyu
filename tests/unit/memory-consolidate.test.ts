import { describe, expect, it } from 'vitest'
import type { MemoryItem } from '../../src/shared/types'
import {
  CONSOLIDATION_INTERVAL_TURNS,
  CONSOLIDATION_MAX_FACTS_INPUT,
  CONSOLIDATION_MAX_INSIGHTS,
  buildConsolidationMessages,
  parseConsolidationOutput,
  pickConsolidationFacts,
  shouldConsolidate
} from '../../src/main/memory/consolidate'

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

describe('shouldConsolidate', () => {
  it('间隔满 30 轮且活跃记忆达标才整合', () => {
    expect(shouldConsolidate(CONSOLIDATION_INTERVAL_TURNS, undefined, 6)).toBe(
      true
    )
    expect(shouldConsolidate(CONSOLIDATION_INTERVAL_TURNS - 1, undefined, 6)).toBe(
      false
    )
    expect(shouldConsolidate(CONSOLIDATION_INTERVAL_TURNS, undefined, 5)).toBe(
      false
    )
    expect(shouldConsolidate(59, 30, 10)).toBe(false)
    expect(shouldConsolidate(60, 30, 10)).toBe(true)
  })
})

describe('pickConsolidationFacts', () => {
  it('按回忆分排序并排除不可注入的条目', () => {
    const facts = pickConsolidationFacts(
      [
        item({ id: 'weak', content: '弱事实' }),
        item({
          id: 'strong',
          content: '强事实',
          domain: 'identity',
          subcategory: 'basic_profile'
        }),
        item({ id: 'avoid', content: '别提起', sensitivity: 'avoid' }),
        item({ id: 'off', content: '已停用', enabled: false }),
        item({ id: 'retired', content: '已退役', status: 'retired' })
      ],
      NOW
    )

    expect(facts.map((fact) => fact.id)).toEqual(['strong', 'weak'])
  })

  it('最多取 30 条', () => {
    const facts = pickConsolidationFacts(
      Array.from({ length: 40 }, (_, index) =>
        item({ id: `m${index}`, content: `事实${index}` })
      ),
      NOW
    )
    expect(facts).toHaveLength(CONSOLIDATION_MAX_FACTS_INPUT)
  })
})

describe('buildConsolidationMessages', () => {
  it('把事实逐条放进用户消息', () => {
    const messages = buildConsolidationMessages([
      item({ content: '甲' }),
      item({ id: 'm2', content: '乙' })
    ])
    expect(messages[0].role).toBe('system')
    expect(messages[1].content).toBe('已有记忆：\n- 甲\n- 乙')
  })
})

describe('parseConsolidationOutput', () => {
  it('解析合法洞察并保留情绪与触发词', () => {
    expect(
      parseConsolidationOutput(
        '[{"content":"用户偏好简洁工具","emotion":0.4,"triggers":["偏好"]}]'
      )
    ).toEqual([{ content: '用户偏好简洁工具', emotion: 0.4, triggers: ['偏好'] }])
  })

  it('兼容代码块包裹，去掉重复与空内容', () => {
    const raw = '```json\n[{"content":"甲"},{"content":"甲"},{"content":"  "}]\n```'
    expect(parseConsolidationOutput(raw)).toEqual([{ content: '甲' }])
  })

  it('最多 4 条，非法输出返回 null', () => {
    const many = Array.from({ length: 6 }, (_, index) => ({
      content: `洞察${index}`
    }))
    expect(parseConsolidationOutput(JSON.stringify(many))).toHaveLength(
      CONSOLIDATION_MAX_INSIGHTS
    )
    expect(parseConsolidationOutput('not json')).toBeNull()
    expect(parseConsolidationOutput('[]')).toBeNull()
    expect(parseConsolidationOutput('[{"content":1}]')).toBeNull()
  })

  it('超长内容被丢弃', () => {
    expect(
      parseConsolidationOutput(
        JSON.stringify([{ content: '字'.repeat(121) }, { content: '合理长度' }])
      )
    ).toEqual([{ content: '合理长度' }])
  })
})
