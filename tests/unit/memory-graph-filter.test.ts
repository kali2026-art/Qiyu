import { describe, expect, it } from 'vitest'
import {
  DEFAULT_GRAPH_FILTER,
  filterGraph,
  isGraphFilterActive,
  neighborIds,
  TIME_RANGE_LABEL,
  type GraphFilterState
} from '../../src/renderer/src/components/graph/filter'
import { buildMemoryGraph } from '../../src/shared/memory-graph'
import type {
  ConversationMemory,
  KnowledgeTriple,
  MemoryEpisode,
  MemoryItem
} from '../../src/shared/types'

const DAY = 24 * 60 * 60 * 1000
const NOW = Date.UTC(2026, 0, 15)

function item(overrides: Partial<MemoryItem> = {}): MemoryItem {
  return {
    id: 'm1',
    kind: 'detail',
    content: '用户喜欢手冲咖啡',
    source: 'auto',
    enabled: true,
    domain: 'identity',
    subcategory: 'basic_profile',
    createdAt: NOW - 5 * DAY,
    updatedAt: NOW - 2 * DAY,
    ...overrides
  }
}

function episode(overrides: Partial<MemoryEpisode> = {}): MemoryEpisode {
  return {
    id: 'e1',
    summary: '聊了最近的工作节奏',
    emotionalIntensity: 0.5,
    startTurn: 0,
    endTurn: 5,
    createdAt: NOW - 10 * DAY,
    ...overrides
  }
}

function triple(overrides: Partial<KnowledgeTriple> = {}): KnowledgeTriple {
  return {
    id: 't1',
    subject: '阿屿',
    relation: '住在',
    object: '杭州',
    weight: 1,
    createdAt: NOW - 3 * DAY,
    updatedAt: NOW - 3 * DAY,
    ...overrides
  }
}

function buildDataset() {
  const memory: ConversationMemory = {
    conversationId: 'c1',
    personaId: 'p1',
    lastExtractedMessageId: null,
    items: [
      item({ id: 'm1', sourceTurnIndex: 1 }),
      item({
        id: 'm2',
        content: '和阿哲认识十年了',
        domain: 'social',
        subcategory: 'friends',
        enabled: false,
        createdAt: NOW - 60 * DAY,
        updatedAt: NOW - 40 * DAY
      }),
      item({
        id: 'm3',
        content: '随手记下的一件小事',
        domain: undefined,
        subcategory: undefined,
        createdAt: NOW - 220 * DAY,
        updatedAt: NOW - 200 * DAY
      })
    ],
    episodes: [episode()],
    triples: [triple()]
  }
  return buildMemoryGraph({
    entries: [{ conversationId: 'c1', memory, corrupted: false }],
    conversations: [{ id: 'c1', title: '与知煜的日常', personaId: 'p1' }],
    personas: [{ id: 'p1', name: '知煜' }],
    builtAt: NOW
  })
}

const dataset = buildDataset()

function filter(overrides: Partial<GraphFilterState> = {}): GraphFilterState {
  return { ...DEFAULT_GRAPH_FILTER, ...overrides }
}

function run(overrides: Partial<GraphFilterState> = {}) {
  return filterGraph(dataset, filter(overrides), NOW)
}

const MEMORY_1 = 'memory:c1::p1:m1'
const MEMORY_2 = 'memory:c1::p1:m2'
const MEMORY_3 = 'memory:c1::p1:m3'
const EPISODE_1 = 'episode:c1::p1:e1'

describe('isGraphFilterActive', () => {
  it('默认筛选不视为激活', () => {
    expect(isGraphFilterActive(DEFAULT_GRAPH_FILTER)).toBe(false)
    expect(isGraphFilterActive(filter({ query: '   ' }))).toBe(false)
  })

  it('任一条件变化都视为激活', () => {
    expect(isGraphFilterActive(filter({ query: '咖啡' }))).toBe(true)
    expect(isGraphFilterActive(filter({ domain: 'identity' }))).toBe(true)
    expect(isGraphFilterActive(filter({ types: ['memory'] }))).toBe(true)
    expect(isGraphFilterActive(filter({ range: '7d' }))).toBe(true)
    expect(isGraphFilterActive(filter({ onlyEnabled: true }))).toBe(true)
    expect(
      isGraphFilterActive(filter({ domain: 'social', subcategory: 'friends' }))
    ).toBe(true)
  })
})

describe('filterGraph 基础结构', () => {
  it('默认展示全部节点与两端都可见的连线', () => {
    const result = run()
    expect(result.visibleNodeIds.size).toBe(dataset.nodes.length)
    expect(result.visibleEdgeIds.size).toBe(dataset.edges.length)
    expect(result.hiddenNodeCount).toBe(0)
    expect(result.matchedIds.size).toBe(0)
    expect(result.active).toBe(false)
  })

  it('时间范围文案完整', () => {
    expect(Object.keys(TIME_RANGE_LABEL)).toEqual([
      'all',
      '7d',
      '30d',
      '90d',
      '365d'
    ])
  })
})

describe('filterGraph 搜索', () => {
  it('命中记忆内容时保留其分类祖先，不保留无关节点', () => {
    const result = run({ query: '咖啡' })
    expect(result.visibleNodeIds).toEqual(
      new Set([MEMORY_1, 'domain:p1:identity', 'subcategory:p1:identity:basic_profile'])
    )
    expect(result.matchedIds).toEqual(new Set([MEMORY_1]))
    expect(result.hiddenNodeCount).toBe(dataset.nodes.length - 3)
    // 只有 identity → sub → m1 两条层级连线两端可见
    expect(result.visibleEdgeIds.size).toBe(2)
  })

  it('命中领域名称时带出其下记忆', () => {
    const result = run({ query: '人际关系' })
    expect(result.matchedIds).toEqual(new Set(['domain:p1:social']))
    expect(result.visibleNodeIds).toEqual(
      new Set([MEMORY_2, 'domain:p1:social', 'subcategory:p1:social:friends'])
    )
  })

  it('命中实体名称时只显示该实体', () => {
    const result = run({ query: '杭州' })
    expect(result.visibleNodeIds).toEqual(new Set(['entity:杭州']))
    expect(result.matchedIds).toEqual(new Set(['entity:杭州']))
    expect(result.visibleEdgeIds.size).toBe(0)
  })

  it('搜索词大小写不敏感', () => {
    const result = run({ query: '阿哲' })
    expect(result.visibleNodeIds.has(MEMORY_2)).toBe(true)
  })
})

describe('filterGraph 分类与状态', () => {
  it('按领域筛选只保留该领域记忆与祖先', () => {
    const result = run({ domain: 'social' })
    expect(result.visibleNodeIds).toEqual(
      new Set([MEMORY_2, 'domain:p1:social', 'subcategory:p1:social:friends'])
    )
    expect(result.matchedIds.size).toBe(0)
  })

  it('未分类伪领域只保留没有分类的记忆', () => {
    const result = run({ domain: 'unclassified' })
    expect(result.visibleNodeIds).toEqual(
      new Set([MEMORY_3, 'domain:p1:unclassified'])
    )
  })

  it('子类筛选同时限制领域与子类', () => {
    const result = run({ domain: 'social', subcategory: 'friends' })
    expect(result.visibleNodeIds).toEqual(
      new Set([MEMORY_2, 'domain:p1:social', 'subcategory:p1:social:friends'])
    )
  })

  it('仅启用会隐藏停用的记忆及其独有分类', () => {
    const result = run({ onlyEnabled: true })
    expect(result.visibleNodeIds.has(MEMORY_2)).toBe(false)
    expect(result.visibleNodeIds.has('domain:p1:social')).toBe(false)
    expect(result.visibleNodeIds.has('subcategory:p1:social:friends')).toBe(false)
    expect(result.visibleNodeIds.has(MEMORY_1)).toBe(true)
    expect(result.visibleNodeIds.has(MEMORY_3)).toBe(true)
  })

  it('按类型筛选只保留记忆与祖先', () => {
    const result = run({ types: ['memory'] })
    expect(result.visibleNodeIds.has(EPISODE_1)).toBe(false)
    expect(result.visibleNodeIds.has('entity:杭州')).toBe(false)
    expect(result.visibleNodeIds.size).toBe(8)
    expect(result.visibleEdgeIds.size).toBe(5)
  })
})

describe('filterGraph 时间范围', () => {
  it('按更新时间淘汰过期记忆与实体', () => {
    const result = run({ range: '30d' })
    expect(result.visibleNodeIds.has(MEMORY_1)).toBe(true)
    expect(result.visibleNodeIds.has(MEMORY_2)).toBe(false)
    expect(result.visibleNodeIds.has(MEMORY_3)).toBe(false)
    expect(result.visibleNodeIds.has(EPISODE_1)).toBe(true)
    expect(result.hiddenNodeCount).toBe(5)
  })

  it('近 90 天保留 40 天前的记忆但淘汰 200 天前的记忆', () => {
    const result = run({ range: '90d' })
    expect(result.visibleNodeIds.has(MEMORY_2)).toBe(true)
    expect(result.visibleNodeIds.has(MEMORY_3)).toBe(false)
  })
})

describe('neighborIds', () => {
  it('返回双向直接邻居且不含自身', () => {
    const neighbors = neighborIds(dataset.edges, [MEMORY_1])
    expect(neighbors).toEqual(
      new Set(['subcategory:p1:identity:basic_profile', EPISODE_1])
    )
  })

  it('多个起点时合并邻居', () => {
    const neighbors = neighborIds(dataset.edges, [
      MEMORY_1,
      'entity:杭州'
    ])
    expect(neighbors.has(EPISODE_1)).toBe(true)
    expect(neighbors.has('entity:阿屿')).toBe(true)
    expect(neighbors.has('subcategory:p1:identity:basic_profile')).toBe(true)
  })
})


describe('graph filter regressions', () => {
  it('领域筛选保留关联时间线，并继续遵守时间和类型筛选', () => {
    expect(run({ domain: 'identity' }).visibleNodeIds.has(EPISODE_1)).toBe(true)
    expect(run({ domain: 'identity', range: '7d' }).visibleNodeIds.has(EPISODE_1)).toBe(false)
    expect(run({ domain: 'identity', types: ['memory'] }).visibleNodeIds.has(EPISODE_1)).toBe(false)
  })

  it('领域和子类类型按钮不会把有记忆的分类全部隐藏', () => {
    const domains = run({ types: ['domain'] }).visibleNodeIds
    expect(domains).toEqual(new Set(['domain:p1:identity', 'domain:p1:social', 'domain:p1:unclassified']))
    const subcategories = run({ types: ['subcategory'], domain: 'identity' }).visibleNodeIds
    expect(subcategories.has('subcategory:p1:identity:basic_profile')).toBe(true)
    expect(subcategories.has(MEMORY_1)).toBe(false)
  })

  it('关联实体不因共享的空人格和空分类提前被移除', () => {
    const linked = { ...dataset, edges: [...dataset.edges, {
      id: 'mention-entity', type: 'mention' as const, source: MEMORY_1,
      target: 'entity:杭州', label: null, weight: 1
    }] }
    const result = filterGraph(linked, filter({ persona: 'p1', domain: 'identity' }), NOW)
    expect(result.visibleNodeIds.has('entity:杭州')).toBe(true)
    expect(result.visibleNodeIds.has('entity:阿屿')).toBe(false)
  })
})
