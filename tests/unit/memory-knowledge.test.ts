import { describe, expect, it } from 'vitest'
import {
  KG_MAX_TRIPLES,
  mergeTriples,
  parseTripleOutput,
  pickTriplesForInjection,
  scoreTripleForQuery
} from '../../src/main/memory/knowledge'
import type { KnowledgeTriple } from '../../src/shared/types'

function triple(overrides: Partial<KnowledgeTriple> = {}): KnowledgeTriple {
  return {
    id: 't1',
    subject: '妈妈',
    relation: '生日是',
    object: '10月16日',
    weight: 1,
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  }
}

describe('parseTripleOutput', () => {
  it('解析合法三元组并去重、丢弃非法条目', () => {
    const raw = JSON.stringify([
      { subject: '妈妈', relation: '生日是', object: '10月16日', weight: 2 },
      { subject: ' 妈妈 ', relation: '生日是', object: '10月16日' },
      { subject: '', relation: '生日是', object: '10月16日' },
      {
        subject: '一个名字特别特别长的实体名称已经超过二十个字符了呀',
        relation: '是',
        object: '某物'
      },
      'junk'
    ])
    expect(parseTripleOutput(raw)).toEqual([
      { subject: '妈妈', relation: '生日是', object: '10月16日', weight: 2 }
    ])
  })

  it('空数组与坏输入返回 null', () => {
    expect(parseTripleOutput('[]')).toBeNull()
    expect(parseTripleOutput('not json')).toBeNull()
  })

  it('兼容代码块输出', () => {
    const fenced = parseTripleOutput(
      '```json\n[{"subject":"猫","relation":"名字是","object":"布丁"}]\n```'
    )
    expect(fenced?.[0]).toMatchObject({ subject: '猫', object: '布丁' })
  })
})

describe('mergeTriples', () => {
  it('新三元组直接追加，同键的加权封顶并刷新时间', () => {
    let seq = 0
    const first = mergeTriples({
      existing: [],
      incoming: [
        { subject: '妈妈', relation: '生日是', object: '10月16日', weight: 4.8 }
      ],
      now: 10,
      createId: () => `id-${++seq}`
    })
    expect(first.added).toBe(1)
    expect(first.triples[0]).toMatchObject({ weight: 4.8, createdAt: 10 })

    const second = mergeTriples({
      existing: first.triples,
      incoming: [{ subject: '妈妈', relation: '生日是', object: '10月16日' }],
      now: 20,
      createId: () => `id-${++seq}`
    })
    expect(second.bumped).toBe(1)
    expect(second.triples).toHaveLength(1)
    expect(second.triples[0].weight).toBe(5)
    expect(second.triples[0].updatedAt).toBe(20)
  })

  it('超出容量时淘汰权重最低、最旧的', () => {
    let seq = 0
    const existing = Array.from({ length: KG_MAX_TRIPLES }, (_, index) =>
      triple({
        id: `t${index}`,
        subject: `实体${index}`,
        weight: index === 0 ? 0.5 : 2,
        updatedAt: index === 0 ? 1 : 100
      })
    )
    const result = mergeTriples({
      existing,
      incoming: [
        { subject: '新实体', relation: '喜欢', object: '咖啡', weight: 3 }
      ],
      now: 200,
      createId: () => `id-${++seq}`
    })
    expect(result.triples).toHaveLength(KG_MAX_TRIPLES)
    expect(result.triples.some((entry) => entry.subject === '新实体')).toBe(
      true
    )
    expect(result.triples.some((entry) => entry.id === 't0')).toBe(false)
  })
})

describe('scoreTripleForQuery', () => {
  it('实体命中各得 3 分', () => {
    expect(scoreTripleForQuery(triple(), '妈妈生日快到了')).toBe(3)
    expect(scoreTripleForQuery(triple(), '10月16日要不要准备礼物')).toBe(3)
    expect(scoreTripleForQuery(triple(), '妈妈和10月16日')).toBe(6)
  })

  it('仅关键词擦边得 1 分，完全无关得 0 分', () => {
    expect(
      scoreTripleForQuery(
        triple({ subject: '阿', object: '书单' }),
        '生日宴会'
      )
    ).toBe(1)
    expect(scoreTripleForQuery(triple(), '今天天气不错')).toBe(0)
    expect(scoreTripleForQuery(triple(), '')).toBe(0)
  })
})

describe('pickTriplesForInjection', () => {
  it('只返回相关三元组并渲染成一行', () => {
    const triples = [
      triple({ id: 'low', subject: '书单', relation: '有', object: '三体' }),
      triple({
        id: 'high',
        subject: '妈妈',
        relation: '生日是',
        object: '10月16日',
        weight: 2
      }),
      triple({ id: 'none', subject: '同事', relation: '负责', object: '后端' })
    ]
    expect(pickTriplesForInjection(triples, '妈妈生日送什么')).toEqual([
      '妈妈 · 生日是 · 10月16日'
    ])
  })

  it('无关查询返回空', () => {
    expect(pickTriplesForInjection([triple()], '今天天气怎么样')).toEqual([])
  })
})
