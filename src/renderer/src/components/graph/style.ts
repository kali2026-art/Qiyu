import type {
  MemoryGraphEdgeType,
  MemoryGraphNode,
  MemoryGraphNodeType
} from '@shared/memory-graph'
import type { MemoryDomainId } from '@shared/memory-taxonomy'

/** 领域配色：柔和但易区分的纸面地图色簇 */
export const DOMAIN_COLOR: Record<string, string> = {
  identity: '#b66b4f',
  social: '#b66f7d',
  daily: '#518a78',
  pursuits: '#b28a49',
  inner: '#8e7aa9',
  temporal: '#568baf',
  unclassified: '#8f8578'
}

export const NODE_COLOR: Record<MemoryGraphNodeType, string> = {
  domain: '#8c7159',
  subcategory: '#9a8268',
  memory: '#71856f',
  episode: '#68859a',
  entity: '#89789a'
}

export const EDGE_COLOR: Record<MemoryGraphEdgeType, string> = {
  hierarchy: 'rgba(112,91,70,0.19)',
  derived: 'rgba(185,109,75,0.4)',
  timeline: 'rgba(102,137,160,0.36)',
  relation: 'rgba(136,114,158,0.36)',
  mention: 'rgba(100,133,108,0.32)'
}

export const EDGE_LABEL: Record<MemoryGraphEdgeType, string> = {
  hierarchy: '层级',
  derived: '整合自',
  timeline: '时间线',
  relation: '实体关系',
  mention: '提及'
}

export const NODE_TYPE_LABEL: Record<MemoryGraphNodeType, string> = {
  domain: '领域',
  subcategory: '子类',
  memory: '记忆',
  episode: '时间线',
  entity: '实体'
}

export const NODE_TYPE_ORDER: MemoryGraphNodeType[] = [
  'memory',
  'episode',
  'entity',
  'subcategory',
  'domain'
]

export function domainColor(domain: MemoryDomainId | null | undefined): string {
  return DOMAIN_COLOR[domain ?? 'unclassified'] ?? DOMAIN_COLOR.unclassified
}

/** 世界坐标下的节点半径；同一函数同时用于绘制、碰撞力与命中测试 */
export function nodeRadius(node: MemoryGraphNode): number {
  switch (node.type) {
    case 'domain':
      return 20
    case 'subcategory':
      return 13
    case 'memory': {
      const base = node.kind === 'core' ? 8.5 : 6
      return base + Math.min(4, Math.max(0, node.weight - 1) * 1.6)
    }
    case 'episode':
      return 7.5
    case 'entity':
      return 7
  }
}

export function nodeColor(node: MemoryGraphNode): string {
  if (node.type === 'memory' || node.type === 'subcategory' || node.type === 'domain') {
    return domainColor(node.domain)
  }
  return NODE_COLOR[node.type]
}

/** 力导向碰撞半径：在可视半径上留一点呼吸空间 */
export function nodeCollideRadius(node: MemoryGraphNode): number {
  return nodeRadius(node) + (node.type === 'domain' ? 26 : node.type === 'subcategory' ? 16 : 5)
}

export function nodeTypeLabel(type: MemoryGraphNodeType): string {
  return NODE_TYPE_LABEL[type]
}
