import { describe, expect, it } from 'vitest'
import {
  buildDemoMemoryGraph,
  DEMO_GRAPH_LABEL
} from '../../src/renderer/src/lib/memory-graph-demo'

const NOW = Date.UTC(2026, 9, 26)
const dataset = buildDemoMemoryGraph(NOW)

describe('演示数据规模', () => {
  it('提供超过 1000 个节点用于性能验证', () => {
    expect(DEMO_GRAPH_LABEL).toBe('演示数据')
    expect(dataset.stats.nodeCount).toBeGreaterThanOrEqual(1000)
    expect(dataset.nodes).toHaveLength(dataset.stats.nodeCount)
    expect(dataset.edges).toHaveLength(dataset.stats.edgeCount)
  })

  it('记忆数量与情节数量符合预设', () => {
    expect(dataset.stats.memoryCount).toBe(1180)
    expect(dataset.stats.episodeCount).toBe(60)
    expect(dataset.stats.conversationCount).toBe(4)
    expect(dataset.scopes).toHaveLength(4)
    expect(
      dataset.scopes.reduce((sum, scope) => sum + scope.memoryCount, 0)
    ).toBe(1180)
  })

  it('覆盖全部五种节点类型与完整分类', () => {
    const types = new Set(dataset.nodes.map((node) => node.type))
    expect(types).toEqual(
      new Set(['domain', 'subcategory', 'memory', 'episode', 'entity'])
    )
    // 分类节点按人格独立，3 个人格 × 6 个领域
    const domainNodes = dataset.nodes.filter((node) => node.type === 'domain')
    expect(domainNodes).toHaveLength(18)
    expect(new Set(domainNodes.map((node) => node.personaId)).size).toBe(3)
    expect(
      dataset.nodes.filter((node) => node.type === 'subcategory').length
    ).toBeGreaterThanOrEqual(20)
    expect(dataset.stats.uncategorizedCount).toBe(0)
    expect(dataset.stats.corruptedCount).toBe(0)
  })
})

describe('演示数据完整性', () => {
  it('节点 id 唯一且标签非空', () => {
    const ids = new Set(dataset.nodes.map((node) => node.id))
    expect(ids.size).toBe(dataset.nodes.length)
    expect(dataset.nodes.every((node) => node.label.length > 0)).toBe(true)
  })

  it('连线 id 唯一且两端节点都存在', () => {
    const ids = new Set(dataset.nodes.map((node) => node.id))
    const edgeIds = new Set(dataset.edges.map((edge) => edge.id))
    expect(edgeIds.size).toBe(dataset.edges.length)
    expect(
      dataset.edges.filter(
        (edge) => !ids.has(edge.source) || !ids.has(edge.target)
      )
    ).toEqual([])
  })

  it('记忆节点带有内容与创建时间', () => {
    const memories = dataset.nodes.filter((node) => node.type === 'memory')
    expect(memories.every((node) => !!node.content)).toBe(true)
    expect(memories.every((node) => node.createdAt > 0)).toBe(true)
  })

  it('包含时间线、派生与实体关系连线', () => {
    const types = new Set(dataset.edges.map((edge) => edge.type))
    expect(types).toEqual(
      new Set(['hierarchy', 'derived', 'timeline', 'relation', 'mention'])
    )
  })
})

describe('演示数据确定性', () => {
  it('短时间窗口内复用同一份数据', () => {
    expect(buildDemoMemoryGraph(NOW)).toBe(dataset)
    expect(buildDemoMemoryGraph(NOW + 30_000)).toBe(dataset)
  })

  it('固定种子下重建仍得到相同结构', () => {
    const again = buildDemoMemoryGraph(NOW + 24 * 60 * 60 * 1000)
    expect(again).not.toBe(dataset)
    expect(again.nodes.map((node) => node.id)).toEqual(
      dataset.nodes.map((node) => node.id)
    )
    expect(again.edges.map((edge) => edge.id)).toEqual(
      dataset.edges.map((edge) => edge.id)
    )
  })
})
