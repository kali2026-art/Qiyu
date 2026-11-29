import { describe, expect, it } from 'vitest'
import {
  buildMemoryGraph,
  domainGraphNodeId,
  memoryGraphNodeId,
  memoryGraphScopeId,
  memoryItemIdFromNodeId,
  subcategoryGraphNodeId
} from '../../src/shared/memory-graph'
import type {
  ConversationMemory,
  KnowledgeTriple,
  MemoryEpisode,
  MemoryItem
} from '../../src/shared/types'

function item(overrides: Partial<MemoryItem> = {}): MemoryItem {
  return {
    id: 'm1',
    kind: 'detail',
    content: '用户喜欢手冲咖啡',
    source: 'auto',
    enabled: true,
    domain: 'identity',
    subcategory: 'basic_profile',
    createdAt: 1_000,
    updatedAt: 2_000,
    ...overrides
  }
}

function episode(overrides: Partial<MemoryEpisode> = {}): MemoryEpisode {
  return {
    id: 'e1',
    summary: '聊了最近的工作节奏',
    emotionalIntensity: 0.5,
    startTurn: 0,
    endTurn: 10,
    createdAt: 1_000,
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
    createdAt: 1_000,
    updatedAt: 1_000,
    ...overrides
  }
}

function memory(overrides: Partial<ConversationMemory> = {}): ConversationMemory {
  return {
    conversationId: 'c1',
    personaId: 'p1',
    lastExtractedMessageId: null,
    items: [],
    episodes: [],
    triples: [],
    ...overrides
  }
}

const conversations = [{ id: 'c1', title: '与知煜的日常', personaId: 'p1' }]
const personas = [{ id: 'p1', name: '知煜' }]

function build(
  overrides: { memory?: ConversationMemory; corrupted?: boolean } = {}
) {
  return buildMemoryGraph({
    entries: [
      {
        conversationId: 'c1',
        memory: overrides.memory ?? memory(),
        corrupted: overrides.corrupted ?? false
      }
    ],
    conversations,
    personas,
    builtAt: 42
  })
}

describe('图谱 id 工具', () => {
  it('scope 与节点 id 可互相反解', () => {
    expect(memoryGraphScopeId('c1', null)).toBe('c1::none')
    expect(memoryGraphScopeId('c1', 'p1')).toBe('c1::p1')
    expect(memoryGraphNodeId('c1', 'p1', 'm1')).toBe('memory:c1::p1:m1')
    expect(memoryItemIdFromNodeId('c1', 'p1', 'memory:c1::p1:m1')).toBe('m1')
  })

  it('非记忆节点无法反解出记忆 id', () => {
    expect(
      memoryItemIdFromNodeId('c1', 'p1', 'episode:c1::p1:e1')
    ).toBeNull()
    expect(memoryItemIdFromNodeId('c1', 'p1', 'entity:杭州')).toBeNull()
  })

  it('分类节点 id 按人格隔离，未分类使用统一兜底', () => {
    expect(domainGraphNodeId('p1', null)).toBe('domain:p1:unclassified')
    expect(subcategoryGraphNodeId('p1', null, null)).toBe(
      'subcategory:p1:unclassified'
    )
    expect(subcategoryGraphNodeId('p1', 'identity', 'basic_profile')).toBe(
      'subcategory:p1:identity:basic_profile'
    )
    expect(domainGraphNodeId('p1', 'identity')).not.toBe(
      domainGraphNodeId('p2', 'identity')
    )
  })
})

describe('buildMemoryGraph 层级与统计', () => {
  it('按领域 → 子类 → 记忆建立层级并统计', () => {
    const data = build({ memory: memory({ items: [item()] }) })
    const ids = data.nodes.map((node) => node.id)

    expect(ids).toContain('domain:p1:identity')
    expect(ids).toContain('subcategory:p1:identity:basic_profile')
    expect(ids).toContain('memory:c1::p1:m1')
    expect(data.edges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'hierarchy',
          source: 'domain:p1:identity',
          target: 'subcategory:p1:identity:basic_profile'
        }),
        expect.objectContaining({
          type: 'hierarchy',
          source: 'subcategory:p1:identity:basic_profile',
          target: 'memory:c1::p1:m1'
        })
      ])
    )

    expect(data.stats).toEqual({
      nodeCount: 3,
      edgeCount: 2,
      memoryCount: 1,
      coreCount: 0,
      detailCount: 1,
      episodeCount: 0,
      entityCount: 0,
      tripleCount: 0,
      conversationCount: 1,
      corruptedCount: 0,
      uncategorizedCount: 0
    })
    expect(data.builtAt).toBe(42)
    expect(data.scopes[0]).toEqual(
      expect.objectContaining({
        conversationId: 'c1',
        personaName: '知煜',
        memoryCount: 1,
        corrupted: false
      })
    )
  })

  it('没有分类的记忆挂到未分类领域', () => {
    const data = build({
      memory: memory({
        items: [item({ domain: undefined, subcategory: undefined })]
      })
    })
    expect(data.nodes.map((node) => node.id)).toContain(
      'domain:p1:unclassified'
    )
    expect(data.stats.nodeCount).toBe(2)
    expect(data.stats.edgeCount).toBe(1)
    expect(data.stats.uncategorizedCount).toBe(1)
  })

  it('core / detail 分别计数', () => {
    const data = build({
      memory: memory({
        items: [item({ id: 'a', kind: 'core' }), item({ id: 'b' })]
      })
    })
    expect(data.stats.coreCount).toBe(1)
    expect(data.stats.detailCount).toBe(1)
    expect(data.stats.memoryCount).toBe(2)
  })

  it('记忆节点上标记敏感与启用状态', () => {
    const data = build({
      memory: memory({
        items: [item({ sensitivity: 'avoid', enabled: false })]
      })
    })
    const node = data.nodes.find((n) => n.id === 'memory:c1::p1:m1')
    expect(node).toEqual(
      expect.objectContaining({ sensitivity: true, enabled: false })
    )
  })

  it('损坏的记忆文件计入 corruptedCount', () => {
    const data = build({ corrupted: true })
    expect(data.stats.corruptedCount).toBe(1)
    expect(data.scopes[0].corrupted).toBe(true)
    expect(data.stats.nodeCount).toBe(0)
  })

  it('度数按连线两端累计', () => {
    const data = build({ memory: memory({ items: [item()] }) })
    const byId = (id: string) => data.nodes.find((node) => node.id === id)

    expect(byId('domain:p1:identity')?.degree).toBe(1)
    expect(byId('subcategory:p1:identity:basic_profile')?.degree).toBe(2)
    expect(byId('memory:c1::p1:m1')?.degree).toBe(1)
  })
})

describe('buildMemoryGraph 派生与时间线', () => {
  it('derivedFrom 只连到同 scope 内存在的记忆', () => {
    const data = build({
      memory: memory({
        items: [item({ id: 'a' }), item({ id: 'b', derivedFrom: ['a', 'missing'] })]
      })
    })
    const derived = data.edges.filter((edge) => edge.type === 'derived')
    expect(derived).toHaveLength(1)
    expect(derived[0]).toEqual(
      expect.objectContaining({
        source: 'memory:c1::p1:b',
        target: 'memory:c1::p1:a',
        label: '整合自'
      })
    )
  })

  it('prevEpisodeId 生成时间线连线', () => {
    const data = build({
      memory: memory({
        episodes: [
          episode({ id: 'e1', startTurn: 0, endTurn: 5 }),
          episode({ id: 'e2', prevEpisodeId: 'e1', startTurn: 6, endTurn: 10 })
        ]
      })
    })
    const timeline = data.edges.filter((edge) => edge.type === 'timeline')
    expect(timeline).toHaveLength(1)
    expect(timeline[0]).toEqual(
      expect.objectContaining({
        source: 'episode:c1::p1:e1',
        target: 'episode:c1::p1:e2',
        label: '之后'
      })
    )
    expect(data.stats.episodeCount).toBe(2)
  })

  it('prevEpisodeId 指向缺失情节时不生成连线', () => {
    const data = build({
      memory: memory({
        episodes: [episode({ id: 'e2', prevEpisodeId: 'missing' })]
      })
    })
    expect(data.edges.filter((edge) => edge.type === 'timeline')).toHaveLength(0)
  })

  it('情节只在回合区间内引用记忆，且最多 6 条', () => {
    const items = Array.from({ length: 8 }, (_, index) =>
      item({ id: `m${index}`, sourceTurnIndex: index })
    )
    const data = build({
      memory: memory({
        items,
        episodes: [episode({ id: 'e1', startTurn: 0, endTurn: 20 })]
      })
    })
    const mention = data.edges.filter((edge) => edge.type === 'mention')
    expect(mention).toHaveLength(6)
    expect(mention.every((edge) => edge.source === 'episode:c1::p1:e1')).toBe(
      true
    )
    expect(mention.map((edge) => edge.target)).toEqual([
      'memory:c1::p1:m0',
      'memory:c1::p1:m1',
      'memory:c1::p1:m2',
      'memory:c1::p1:m3',
      'memory:c1::p1:m4',
      'memory:c1::p1:m5'
    ])
  })
})

describe('buildMemoryGraph 实体关系', () => {
  it('实体按名称合并并累计次数', () => {
    const data = build({
      memory: memory({
        triples: [
          triple({ id: 't1' }),
          triple({ id: 't2', relation: '工作于', updatedAt: 3_000 })
        ]
      })
    })
    const relations = data.edges.filter((edge) => edge.type === 'relation')
    expect(relations).toHaveLength(2)

    const hangzhou = data.nodes.find((node) => node.id === 'entity:杭州')
    expect(hangzhou).toEqual(
      expect.objectContaining({
        type: 'entity',
        count: 2,
        tripleIds: ['t1', 't2'],
        updatedAt: 3_000,
        degree: 2
      })
    )
    expect(data.stats.entityCount).toBe(2)
    expect(data.stats.tripleCount).toBe(2)
  })

  it('实体名称大小写与空白归一化后合并', () => {
    const data = build({
      memory: memory({
        triples: [
          triple({ id: 't1', subject: 'TypeScript', object: '杭州' }),
          triple({ id: 't2', subject: ' typescript ', object: '苏州' })
        ]
      })
    })
    const entities = data.nodes.filter((node) => node.type === 'entity')
    const ts = entities.find((node) => node.id === 'entity:typescript')
    expect(ts?.count).toBe(2)
    expect(entities).toHaveLength(3)
  })

  it('自环关系不生成连线', () => {
    const data = build({
      memory: memory({
        triples: [triple({ subject: '杭州', object: '杭州' })]
      })
    })
    expect(data.edges.filter((edge) => edge.type === 'relation')).toHaveLength(0)
  })

  it('空实体名被跳过', () => {
    const data = build({
      memory: memory({ triples: [triple({ subject: '  ', object: '杭州' })] })
    })
    expect(data.stats.tripleCount).toBe(1)
    expect(data.stats.entityCount).toBe(0)
    expect(data.edges).toHaveLength(0)
  })
})


describe('graph scope and timeline regressions', () => {
  it('没有记忆文件的新会话仍能成为新增记忆的归属', () => {
    const data = buildMemoryGraph({ entries: [], conversations, personas })
    expect(data.nodes).toHaveLength(0)
    expect(data.scopes).toHaveLength(1)
    expect(data.scopes[0]).toMatchObject({ conversationId: 'c1', personaId: 'p1', memoryCount: 0 })
  })

  it('时间线关系不依赖情节在文件里的排列顺序', () => {
    const data = build({ memory: memory({ episodes: [
      episode({ id: 'e2', prevEpisodeId: 'e1' }), episode({ id: 'e1' })
    ] }) })
    expect(data.edges.filter(edge => edge.type === 'timeline')).toHaveLength(1)
  })
})
