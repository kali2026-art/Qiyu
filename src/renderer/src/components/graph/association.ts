import type { MemoryGraphEdge, MemoryGraphNode } from '@shared/memory-graph'

/** 联想最多向外扩散的跳数，再远就只剩微光，避免整图全亮 */
export const ASSOCIATION_MAX_HOP = 4

/** 每跳点亮间隔（毫秒） */
export const ASSOCIATION_STEP_MS = 110

export interface AssociationTrace {
  anchorId: string
  /** 节点 id → 跳数，0 是锚点本身 */
  hops: Map<string, number>
  /** 连线 id → 被点亮时所属的跳数 */
  edgeHops: Map<string, number>
  /** 每一跳的节点，下标即跳数 */
  byHop: MemoryGraphNode[][]
  nodeCount: number
  edgeCount: number
  maxHop: number
}

/**
 * 从锚点节点出发做无向广度优先，得到「第几跳被想起」的节点与连线。
 * 只走当前可见的节点和连线，保证点亮范围和屏幕上看到的图一致。
 */
export function buildAssociation(
  nodes: MemoryGraphNode[],
  edges: MemoryGraphEdge[],
  anchorId: string | null,
  visibleNodeIds: Set<string>,
  visibleEdgeIds: Set<string>
): AssociationTrace | null {
  if (!anchorId || !visibleNodeIds.has(anchorId)) return null

  const nodeById = new Map(nodes.map((node) => [node.id, node]))
  if (!nodeById.has(anchorId)) return null

  const adjacency = new Map<string, { id: string; nodeId: string }[]>()
  const usable: MemoryGraphEdge[] = []
  for (const edge of edges) {
    if (!visibleEdgeIds.has(edge.id)) continue
    if (!visibleNodeIds.has(edge.source) || !visibleNodeIds.has(edge.target)) continue
    if (!nodeById.has(edge.source) || !nodeById.has(edge.target)) continue
    usable.push(edge)
    const from = adjacency.get(edge.source)
    if (from) from.push({ id: edge.id, nodeId: edge.target })
    else adjacency.set(edge.source, [{ id: edge.id, nodeId: edge.target }])
    const to = adjacency.get(edge.target)
    if (to) to.push({ id: edge.id, nodeId: edge.source })
    else adjacency.set(edge.target, [{ id: edge.id, nodeId: edge.source }])
  }

  const hops = new Map<string, number>([[anchorId, 0]])
  const frontier: string[] = [anchorId]
  let hop = 0
  while (frontier.length > 0 && hop < ASSOCIATION_MAX_HOP) {
    hop += 1
    const next: string[] = []
    for (const id of frontier) {
      for (const link of adjacency.get(id) ?? []) {
        if (hops.has(link.nodeId)) continue
        hops.set(link.nodeId, hop)
        next.push(link.nodeId)
      }
    }
    frontier.length = 0
    frontier.push(...next)
  }

  const edgeHops = new Map<string, number>()
  for (const edge of usable) {
    const a = hops.get(edge.source)
    const b = hops.get(edge.target)
    if (a === undefined || b === undefined) continue
    edgeHops.set(edge.id, Math.max(a, b))
  }

  const maxHop = Math.min(hop, ASSOCIATION_MAX_HOP)
  const byHop: MemoryGraphNode[][] = []
  for (let index = 0; index <= maxHop; index += 1) byHop.push([])
  for (const [id, value] of hops) {
    const node = nodeById.get(id)
    if (!node) continue
    const bucket = byHop[value]
    if (bucket) bucket.push(node)
  }
  for (const bucket of byHop) {
    bucket.sort((left, right) => right.weight - left.weight)
  }

  return {
    anchorId,
    hops,
    edgeHops,
    byHop,
    nodeCount: hops.size,
    edgeCount: edgeHops.size,
    maxHop
  }
}
