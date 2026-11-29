import type {
  MemoryGraphDataset,
  MemoryGraphEdge,
  MemoryGraphNode,
  MemoryGraphNodeType
} from '@shared/memory-graph'
import {
  domainGraphNodeId,
  subcategoryGraphNodeId
} from '@shared/memory-graph'
import type {
  MemoryDomainId,
  MemorySubcategoryId
} from '@shared/memory-taxonomy'

export type GraphTimeRange = 'all' | '7d' | '30d' | '90d' | '365d'

/** `unclassified` 表示「未分类」这一伪领域，与 null（不筛选）区分 */
export type GraphDomainFilter = MemoryDomainId | 'unclassified' | null

export interface GraphFilterState {
  query: string
  /** null 表示全部人格；'none' 代表未绑定人格（默认人格） */
  persona: string | null
  domain: GraphDomainFilter
  subcategory: MemorySubcategoryId | null
  /** 空数组表示不限制节点类型 */
  types: MemoryGraphNodeType[]
  range: GraphTimeRange
  onlyEnabled: boolean
}

export const DEFAULT_GRAPH_FILTER: GraphFilterState = {
  query: '',
  persona: null,
  domain: null,
  subcategory: null,
  types: [],
  range: 'all',
  onlyEnabled: false
}

export const TIME_RANGE_LABEL: Record<GraphTimeRange, string> = {
  all: '全部时间',
  '7d': '近 7 天',
  '30d': '近 30 天',
  '90d': '近 90 天',
  '365d': '近一年'
}

const TIME_RANGE_MS: Record<GraphTimeRange, number> = {
  all: Number.POSITIVE_INFINITY,
  '7d': 7 * 24 * 60 * 60 * 1000,
  '30d': 30 * 24 * 60 * 60 * 1000,
  '90d': 90 * 24 * 60 * 60 * 1000,
  '365d': 365 * 24 * 60 * 60 * 1000
}

export function isGraphFilterActive(filter: GraphFilterState): boolean {
  return (
    filter.query.trim().length > 0 ||
    filter.persona !== null ||
    filter.domain !== null ||
    filter.subcategory !== null ||
    filter.types.length > 0 ||
    filter.range !== 'all' ||
    filter.onlyEnabled
  )
}

export interface GraphFilterResult {
  visibleNodeIds: Set<string>
  visibleEdgeIds: Set<string>
  /** 搜索直接命中的节点，用于画布高亮；无搜索词时为空 */
  matchedIds: Set<string>
  hiddenNodeCount: number
  active: boolean
}

function haystack(node: MemoryGraphNode): string {
  const parts: string[] = [
    node.label,
    node.content ?? '',
    node.conversationTitle ?? '',
    node.personaName ?? ''
  ]
  if (node.type === 'memory') {
    parts.push(node.kind === 'core' ? '核心记忆' : '细节记忆')
    parts.push(...node.triggers)
  }
  if (node.type === 'entity') parts.push(...node.keywords)
  return parts.join('\n').toLowerCase()
}

function timestampOf(node: MemoryGraphNode): number {
  if (node.type === 'memory' || node.type === 'entity') return node.updatedAt || node.createdAt
  return node.createdAt
}

/** 记忆节点的分类祖先 id（领域 + 子类），用于筛选后保持层级完整 */
function ancestorIdsOf(node: MemoryGraphNode): string[] {
  if (node.type !== 'memory') return []
  const ids = [domainGraphNodeId(node.personaId, node.domain)]
  if (node.domain && node.subcategory) {
    ids.push(
      subcategoryGraphNodeId(node.personaId, node.domain, node.subcategory)
    )
  }
  return ids
}

/**
 * 记忆图谱筛选：
 * 1. 内容节点（记忆/时间线/实体）按类型、分类、时间、启用状态过滤；
 * 2. 领域/子类节点只在仍有可见后代时保留，避免出现悬空的空分类；
 * 3. 时间线与实体本身没有分类信息，仅在邻接可见记忆时保留；
 * 4. 连线两端都可见才保留。
 * 纯函数，便于单测与在渲染循环外缓存结果。
 */
export function filterGraph(
  dataset: MemoryGraphDataset,
  filter: GraphFilterState,
  now: number = Date.now()
): GraphFilterResult {
  const nodeById = new Map(dataset.nodes.map((node) => [node.id, node]))
  const adjacency = new Map<string, string[]>()

  for (const edge of dataset.edges) {
    if (!nodeById.has(edge.source) || !nodeById.has(edge.target)) continue
    const sourceList = adjacency.get(edge.source)
    if (sourceList) sourceList.push(edge.target)
    else adjacency.set(edge.source, [edge.target])
    const targetList = adjacency.get(edge.target)
    if (targetList) targetList.push(edge.source)
    else adjacency.set(edge.target, [edge.source])
  }

  const query = filter.query.trim().toLowerCase()
  const typeFilter = filter.types.length > 0 ? new Set(filter.types) : null
  const cutoff =
    filter.range === 'all' ? Number.NEGATIVE_INFINITY : now - TIME_RANGE_MS[filter.range]

  const passesTaxonomy = (node: MemoryGraphNode): boolean => {
    if (filter.domain === null) return true
    if (filter.domain === 'unclassified') return node.domain === null
    return node.domain === filter.domain
  }

  const matchesPersona = (node: MemoryGraphNode): boolean =>
    filter.persona === null || (node.personaId ?? 'none') === filter.persona

  const passesStructure = (node: MemoryGraphNode): boolean => {
    // 实体跨人格共享，归属由后面的可见记忆邻接判断。
    if (node.type !== 'entity' && !matchesPersona(node)) return false
    if (node.type === 'memory' && (filter.domain !== null || filter.subcategory !== null)) {
      if (!passesTaxonomy(node)) return false
      if (filter.subcategory !== null && node.subcategory !== filter.subcategory) {
        return false
      }
    }
    if (typeFilter && !typeFilter.has(node.type)) {
      // 分类节点通过符合条件的后代记忆确定，不直接把分类筛选变成空图。
      if (node.type !== 'memory' || (!typeFilter.has('domain') && !typeFilter.has('subcategory'))) return false
    }
    const time = timestampOf(node)
    if (time > 0 && time < cutoff) return false
    if (filter.onlyEnabled && node.type === 'memory' && !node.enabled) return false
    return true
  }

  // 内容节点先过结构性条件（不包含搜索词），供搜索命中分类节点时批量带出
  const candidates = new Set<string>()
  const deferNeighbors: MemoryGraphNode[] = []
  for (const node of dataset.nodes) {
    if (node.type === 'domain' || node.type === 'subcategory') continue
    if (!passesStructure(node)) continue
    if (
      (filter.persona !== null ||
        filter.domain !== null ||
        filter.subcategory !== null) &&
      node.type !== 'memory'
    ) {
      // 时间线/实体没有分类，等可见记忆确定后再按邻接判断
      deferNeighbors.push(node)
      continue
    }
    candidates.add(node.id)
  }

  const visibleNodeIds = new Set<string>()
  const matchedIds = new Set<string>()

  if (query.length === 0) {
    for (const id of candidates) visibleNodeIds.add(id)
  } else {
    for (const id of candidates) {
      const node = nodeById.get(id)
      if (!node) continue
      if (!haystack(node).includes(query)) continue
      visibleNodeIds.add(id)
      matchedIds.add(id)
    }
    // 搜索命中领域/子类时，把其下符合结构性条件的记忆一并带出
    for (const node of dataset.nodes) {
      if (node.type !== 'domain' && node.type !== 'subcategory') continue
      if (!matchesPersona(node)) continue
      if (!node.label.toLowerCase().includes(query)) continue
      matchedIds.add(node.id)
      // 领域节点需要穿过子类一层才能到达记忆
      const pending = [node.id]
      while (pending.length > 0) {
        const currentId = pending.pop()
        if (currentId === undefined) continue
        for (const childId of adjacency.get(currentId) ?? []) {
          const child = nodeById.get(childId)
          if (!child) continue
          if (child.type === 'subcategory') pending.push(child.id)
          else if (child.type === 'memory' && candidates.has(child.id)) {
            visibleNodeIds.add(child.id)
          }
        }
      }
    }
  }

  for (const node of deferNeighbors) {
    const neighbors = adjacency.get(node.id) ?? []
    if (neighbors.some((id) => visibleNodeIds.has(id) && nodeById.get(id)?.type === 'memory')) {
      visibleNodeIds.add(node.id)
    }
  }

  // 补全可见记忆的分类祖先，让层级结构在筛选后依然完整
  for (const id of [...visibleNodeIds]) {
    const node = nodeById.get(id)
    if (!node) continue
    for (const ancestorId of ancestorIdsOf(node)) {
      if (nodeById.has(ancestorId)) visibleNodeIds.add(ancestorId)
    }
  }

  if (typeFilter && !typeFilter.has('memory')) {
    for (const id of visibleNodeIds) {
      const type = nodeById.get(id)?.type
      if (type === 'memory' || (type === 'subcategory' && !typeFilter.has('subcategory'))) {
        visibleNodeIds.delete(id)
      }
    }
  }

  const visibleEdgeIds = new Set<string>()
  for (const edge of dataset.edges) {
    if (visibleNodeIds.has(edge.source) && visibleNodeIds.has(edge.target)) {
      visibleEdgeIds.add(edge.id)
    }
  }

  return {
    visibleNodeIds,
    visibleEdgeIds,
    matchedIds,
    hiddenNodeCount: dataset.nodes.length - visibleNodeIds.size,
    active: isGraphFilterActive(filter)
  }
}

/** 取一组节点的直接邻居（不含自身），用于聚焦时高亮一圈关联节点 */
export function neighborIds(
  edges: MemoryGraphEdge[],
  ids: Iterable<string>
): Set<string> {
  const origin = new Set(ids)
  const result = new Set<string>()
  for (const edge of edges) {
    if (origin.has(edge.source) && !origin.has(edge.target)) result.add(edge.target)
    if (origin.has(edge.target) && !origin.has(edge.source)) result.add(edge.source)
  }
  return result
}
