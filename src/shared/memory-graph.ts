import type {
  ConversationMemory,
  MemoryEpisode,
  MemoryItem,
  MemoryKind,
  MemorySource
} from './types'
import {
  MEMORY_DOMAINS,
  UNCATEGORIZED_LABEL,
  type MemoryDomainId,
  type MemorySubcategoryId
} from './memory-taxonomy'
import { memoryRetention } from './memory'

export type MemoryGraphNodeType =
  | 'domain'
  | 'subcategory'
  | 'memory'
  | 'episode'
  | 'entity'

export type MemoryGraphEdgeType =
  | 'hierarchy'
  | 'derived'
  | 'timeline'
  | 'relation'
  | 'mention'

export interface MemoryGraphNode {
  id: string
  type: MemoryGraphNodeType
  label: string
  scopeId: string | null
  conversationId: string | null
  conversationTitle: string | null
  personaId: string | null
  personaName: string | null
  domain: MemoryDomainId | null
  subcategory: MemorySubcategoryId | null
  kind: MemoryKind | null
  content: string | null
  enabled: boolean
  sensitivity: boolean
  weight: number
  createdAt: number
  updatedAt: number
  triggers: string[]
  keywords: string[]
  emotionalIntensity: number | null
  /** 记忆条目的主要情绪名 */
  dominantEmotion?: string | null
  /** 被注入对话或主动回忆的累计次数 */
  recallCount?: number
  /** 结算到 builtAt 时刻的细节保留度（0-100） */
  detailRetention?: number | null
  /** 最近一次被想起的时间 */
  lastRecalledAt?: number | null
  source: MemorySource | null
  derivedFrom: string[]
  tripleIds: string[]
  degree: number
  count: number
}

export interface MemoryGraphEdge {
  id: string
  type: MemoryGraphEdgeType
  source: string
  target: string
  label: string | null
  weight: number
}

export interface MemoryGraphScopeMeta {
  id: string
  conversationId: string
  conversationTitle: string
  personaId: string | null
  personaName: string
  memoryCount: number
  episodeCount: number
  tripleCount: number
  corrupted: boolean
}

export interface MemoryGraphStats {
  nodeCount: number
  edgeCount: number
  memoryCount: number
  coreCount: number
  detailCount: number
  episodeCount: number
  entityCount: number
  tripleCount: number
  conversationCount: number
  corruptedCount: number
  uncategorizedCount: number
}

export interface MemoryGraphDataset {
  nodes: MemoryGraphNode[]
  edges: MemoryGraphEdge[]
  scopes: MemoryGraphScopeMeta[]
  stats: MemoryGraphStats
  builtAt: number
}

export interface MemoryGraphSourceEntry {
  conversationId: string
  memory: ConversationMemory
  corrupted: boolean
}

export interface MemoryGraphBuildInput {
  entries: MemoryGraphSourceEntry[]
  conversations: { id: string; title: string; personaId: string | null }[]
  personas: { id: string; name: string }[]
  builtAt?: number
}

const UNCLASSIFIED_KEY = 'unclassified'
const MENTION_EDGE_LIMIT = 6

export function memoryGraphScopeId(
  conversationId: string,
  personaId: string | null
): string {
  return `${conversationId}::${personaId ?? 'none'}`
}

export function memoryGraphNodeId(
  conversationId: string,
  personaId: string | null,
  itemId: string
): string {
  return `memory:${memoryGraphScopeId(conversationId, personaId)}:${itemId}`
}

/** 从记忆节点 id 反解出记忆条目 id；非记忆节点返回 null。 */
export function memoryItemIdFromNodeId(
  conversationId: string,
  personaId: string | null,
  nodeId: string
): string | null {
  const prefix = `memory:${memoryGraphScopeId(conversationId, personaId)}:`
  return nodeId.startsWith(prefix) ? nodeId.slice(prefix.length) : null
}

/** 无人格时的键，保证分类节点 id 里人格段始终存在 */
function personaKeyOf(personaId: string | null): string {
  return personaId ?? 'none'
}

/**
 * 分类节点按人格独立：每个「人格 × 领域」一张分类牌，
 * 这样图谱可以按人格干净地分簇，而不是所有对话共用同一套领域。
 */
export function domainGraphNodeId(
  personaId: string | null,
  domain: MemoryDomainId | null
): string {
  return `domain:${personaKeyOf(personaId)}:${domain ?? UNCLASSIFIED_KEY}`
}

export function subcategoryGraphNodeId(
  personaId: string | null,
  domain: MemoryDomainId | null,
  subcategory: MemorySubcategoryId | null
): string {
  const key = personaKeyOf(personaId)
  if (!domain || !subcategory) return `subcategory:${key}:${UNCLASSIFIED_KEY}`
  return `subcategory:${key}:${domain}:${subcategory}`
}

function clip(text: string, max = 26): string {
  const chars = Array.from(text)
  if (chars.length <= max) return text
  return `${chars.slice(0, max).join('')}…`
}

function entityKey(name: string): string {
  return name.toLowerCase().replace(/\s+/g, ' ').trim()
}

function relationLabel(relation: string): string {
  return clip(relation, 14)
}

function resolveCategory(item: MemoryItem): {
  domain: MemoryDomainId | null
  subcategory: MemorySubcategoryId | null
} {
  const domainDef = item.domain
    ? MEMORY_DOMAINS.find((domain) => domain.id === item.domain)
    : undefined
  if (!domainDef) return { domain: null, subcategory: null }
  const subDef = item.subcategory
    ? domainDef.subcategories.find((sub) => sub.id === item.subcategory)
    : undefined
  return {
    domain: domainDef.id,
    subcategory: subDef?.id ?? null
  }
}

export function buildMemoryGraph(
  input: MemoryGraphBuildInput
): MemoryGraphDataset {
  const nodes = new Map<string, MemoryGraphNode>()
  const edges = new Map<string, MemoryGraphEdge>()
  const scopes = new Map<string, MemoryGraphScopeMeta>()
  const taxonomyCounts = new Map<string, number>()
  const builtAt = input.builtAt ?? Date.now()

  const conversationTitles = new Map(
    input.conversations.map((item) => [item.id, item.title])
  )
  const personaNames = new Map(
    input.personas.map((item) => [item.id, item.name])
  )

  const addNode = (node: MemoryGraphNode): void => {
    if (!nodes.has(node.id)) nodes.set(node.id, node)
  }

  const addEdge = (
    edge: Omit<MemoryGraphEdge, 'id'> & { id?: string }
  ): void => {
    if (edge.source === edge.target) return
    const id =
      edge.id ??
      `${edge.type}:${edge.source}->${edge.target}${
        edge.label ? `:${edge.label}` : ''
      }`
    if (edges.has(id)) return
    edges.set(id, { ...edge, id })
  }

  const ensureTaxonomy = (
    personaId: string | null,
    personaName: string | null,
    domain: MemoryDomainId | null,
    subcategory: MemorySubcategoryId | null
  ): void => {
    const domainId = domainGraphNodeId(personaId, domain)
    if (!nodes.has(domainId)) {
      const label = domain
        ? MEMORY_DOMAINS.find((item) => item.id === domain)?.label ??
          UNCATEGORIZED_LABEL
        : UNCATEGORIZED_LABEL
      addNode({
        id: domainId,
        type: 'domain',
        label,
        scopeId: null,
        conversationId: null,
        conversationTitle: null,
        personaId,
        personaName,
        domain,
        subcategory: null,
        kind: null,
        content: null,
        enabled: true,
        sensitivity: false,
        weight: 0,
        createdAt: 0,
        updatedAt: 0,
        triggers: [],
        keywords: [],
        emotionalIntensity: null,
        source: null,
        derivedFrom: [],
        tripleIds: [],
        degree: 0,
        count: 0
      })
    }
    taxonomyCounts.set(domainId, (taxonomyCounts.get(domainId) ?? 0) + 1)

    if (!domain || !subcategory) return
    const subId = subcategoryGraphNodeId(personaId, domain, subcategory)
    if (!nodes.has(subId)) {
      const label =
        MEMORY_DOMAINS.find((item) => item.id === domain)?.subcategories.find(
          (item) => item.id === subcategory
        )?.label ?? UNCATEGORIZED_LABEL
      addNode({
        id: subId,
        type: 'subcategory',
        label,
        scopeId: null,
        conversationId: null,
        conversationTitle: null,
        personaId,
        personaName,
        domain,
        subcategory,
        kind: null,
        content: null,
        enabled: true,
        sensitivity: false,
        weight: 0,
        createdAt: 0,
        updatedAt: 0,
        triggers: [],
        keywords: [],
        emotionalIntensity: null,
        source: null,
        derivedFrom: [],
        tripleIds: [],
        degree: 0,
        count: 0
      })
    }
    taxonomyCounts.set(subId, (taxonomyCounts.get(subId) ?? 0) + 1)
    addEdge({
      type: 'hierarchy',
      source: domainId,
      target: subId,
      label: null,
      weight: 1
    })
  }

  let memoryCount = 0
  let coreCount = 0
  let detailCount = 0
  let episodeCount = 0
  let tripleCount = 0
  let uncategorizedCount = 0
  let corruptedCount = 0

  const memoryIdInScope = (
    scopeId: string,
    itemId: string
  ): string => `memory:${scopeId}:${itemId}`

  for (const entry of input.entries) {
    const { conversationId, memory, corrupted } = entry
    const personaId = memory.personaId ?? null
    const scopeId = memoryGraphScopeId(conversationId, personaId)
    const conversationTitle =
      conversationTitles.get(conversationId) ??
      `会话 ${conversationId.slice(0, 8)}`
    const personaName = personaId
      ? personaNames.get(personaId) ?? '未知人格'
      : '默认人格'

    if (corrupted) corruptedCount += 1

    const items = memory.items ?? []
    const episodes = memory.episodes ?? []
    const triples = memory.triples ?? []

    scopes.set(scopeId, {
      id: scopeId,
      conversationId,
      conversationTitle,
      personaId,
      personaName,
      memoryCount: items.length,
      episodeCount: episodes.length,
      tripleCount: triples.length,
      corrupted
    })

    const existingMemoryIds = new Set(items.map((item) => item.id))

    for (const item of items) {
      const category = resolveCategory(item)
      ensureTaxonomy(personaId, personaName, category.domain, category.subcategory)
      memoryCount += 1
      if (item.kind === 'core') coreCount += 1
      else detailCount += 1
      if (!category.domain) uncategorizedCount += 1

      const nodeId = memoryGraphNodeId(conversationId, personaId, item.id)
      addNode({
        id: nodeId,
        type: 'memory',
        label: clip(item.content),
        scopeId,
        conversationId,
        conversationTitle,
        personaId,
        personaName,
        domain: category.domain,
        subcategory: category.subcategory,
        kind: item.kind,
        content: item.content,
        enabled: item.enabled,
        sensitivity: item.sensitivity === 'avoid',
        weight: item.weight ?? 1,
        createdAt: item.createdAt,
        updatedAt: item.updatedAt,
        triggers: item.triggers ?? [],
        keywords: [],
        emotionalIntensity: item.emotionalIntensity ?? null,
        dominantEmotion: item.dominantEmotion ?? null,
        recallCount: item.recallCount ?? 0,
        detailRetention: memoryRetention(item, builtAt),
        lastRecalledAt: item.lastRecalledAt ?? null,
        source: item.source,
        derivedFrom: item.derivedFrom ?? [],
        tripleIds: [],
        degree: 0,
        count: 1
      })

      const parentId = category.subcategory
        ? subcategoryGraphNodeId(personaId, category.domain, category.subcategory)
        : domainGraphNodeId(personaId, category.domain)
      addEdge({
        type: 'hierarchy',
        source: parentId,
        target: nodeId,
        label: null,
        weight: 1
      })

      for (const sourceId of item.derivedFrom ?? []) {
        if (!existingMemoryIds.has(sourceId)) continue
        addEdge({
          type: 'derived',
          source: nodeId,
          target: memoryIdInScope(scopeId, sourceId),
          label: '整合自',
          weight: 1
        })
      }
    }

    const episodeIds = new Set(episodes.map((episode) => episode.id))
    for (const episode of episodes) {
      episodeCount += 1
      addEpisodeNode({
        addNode,
        addEdge,
        scopeId,
        conversationId,
        conversationTitle,
        personaId,
        personaName,
        episode,
        items
      })
      if (episode.prevEpisodeId) {
        const prevId = `episode:${scopeId}:${episode.prevEpisodeId}`
        if (episodeIds.has(episode.prevEpisodeId)) {
          addEdge({
            type: 'timeline',
            source: prevId,
            target: `episode:${scopeId}:${episode.id}`,
            label: '之后',
            weight: 1
          })
        }
      }
    }

    for (const triple of triples) {
      tripleCount += 1
      const subjectKey = entityKey(triple.subject)
      const objectKey = entityKey(triple.object)
      if (!subjectKey || !objectKey) continue
      const subjectId = `entity:${subjectKey}`
      const objectId = `entity:${objectKey}`

      for (const [entityId, name, key] of [
        [subjectId, triple.subject, subjectKey],
        [objectId, triple.object, objectKey]
      ] as const) {
        const existing = nodes.get(entityId)
        if (existing) {
          existing.count += 1
          existing.tripleIds.push(triple.id)
          existing.updatedAt = Math.max(existing.updatedAt, triple.updatedAt)
          if (!existing.keywords.includes(key)) existing.keywords.push(key)
          continue
        }
        addNode({
          id: entityId,
          type: 'entity',
          label: clip(name, 18),
          scopeId: null,
          conversationId: null,
          conversationTitle: null,
          personaId: null,
          personaName: null,
          domain: null,
          subcategory: null,
          kind: null,
          content: name,
          enabled: true,
          sensitivity: false,
          weight: triple.weight,
          createdAt: triple.createdAt,
          updatedAt: triple.updatedAt,
          triggers: [],
          keywords: [key],
          emotionalIntensity: null,
          source: null,
          derivedFrom: [],
          tripleIds: [triple.id],
          degree: 0,
          count: 1
        })
      }

      addEdge({
        type: 'relation',
        source: subjectId,
        target: objectId,
        label: relationLabel(triple.relation),
        weight: triple.weight
      })
    }
  }

  // 新建会话尚无记忆文件时，也提供可写入的归属，允许新增第一条记忆。
  for (const conversation of input.conversations) {
    const personaId = conversation.personaId
    const id = memoryGraphScopeId(conversation.id, personaId)
    if (scopes.has(id)) continue
    scopes.set(id, {
      id,
      conversationId: conversation.id,
      conversationTitle: conversation.title,
      personaId,
      personaName: personaId ? personaNames.get(personaId) ?? '未知人格' : '默认人格',
      memoryCount: 0,
      episodeCount: 0,
      tripleCount: 0,
      corrupted: false
    })
  }

  for (const [id, count] of taxonomyCounts) {
    const node = nodes.get(id)
    if (node) node.count = count
  }

  for (const edge of edges.values()) {
    const source = nodes.get(edge.source)
    const target = nodes.get(edge.target)
    if (source) source.degree += 1
    if (target) target.degree += 1
  }

  const nodeList = [...nodes.values()].sort(
    (a, b) => nodeTypeOrder(a.type) - nodeTypeOrder(b.type)
  )

  const stats: MemoryGraphStats = {
    nodeCount: nodeList.length,
    edgeCount: edges.size,
    memoryCount,
    coreCount,
    detailCount,
    episodeCount,
    entityCount: nodeList.filter((node) => node.type === 'entity').length,
    tripleCount,
    conversationCount: new Set(input.entries.map((entry) => entry.conversationId))
      .size,
    corruptedCount,
    uncategorizedCount
  }

  return {
    nodes: nodeList,
    edges: [...edges.values()],
    scopes: [...scopes.values()].sort(
      (a, b) => b.memoryCount - a.memoryCount
    ),
    stats,
    builtAt
  }
}

function addEpisodeNode(input: {
  addNode: (node: MemoryGraphNode) => void
  addEdge: (
    edge: Omit<MemoryGraphEdge, 'id'> & { id?: string }
  ) => void
  scopeId: string
  conversationId: string
  conversationTitle: string
  personaId: string | null
  personaName: string
  episode: MemoryEpisode
  items: MemoryItem[]
}): void {
  const { episode } = input
  const episodeId = `episode:${input.scopeId}:${episode.id}`
  input.addNode({
    id: `episode:${input.scopeId}:${episode.id}`,
    type: 'episode',
    label: clip(episode.summary, 20),
    scopeId: input.scopeId,
    conversationId: input.conversationId,
    conversationTitle: input.conversationTitle,
    personaId: input.personaId,
    personaName: input.personaName,
    domain: null,
    subcategory: null,
    kind: null,
    content: episode.summary,
    enabled: true,
    sensitivity: false,
    weight: 1,
    createdAt: episode.createdAt,
    updatedAt: episode.createdAt,
    triggers: [],
    keywords: episode.keywords ?? [],
    emotionalIntensity: episode.emotionalIntensity,
    dominantEmotion: episode.dominantEmotion ?? null,
    source: null,
    derivedFrom: [],
    tripleIds: [],
    degree: 0,
    count: 1
  })

  const mentioned = input.items
    .filter(
      (item) =>
        item.sourceTurnIndex !== undefined &&
        item.sourceTurnIndex >= episode.startTurn &&
        item.sourceTurnIndex <= episode.endTurn
    )
    .slice(0, MENTION_EDGE_LIMIT)
  for (const item of mentioned) {
    input.addEdge({
      type: 'mention',
      source: episodeId,
      target: `memory:${input.scopeId}:${item.id}`,
      label: null,
      weight: 1
    })
  }
}

function nodeTypeOrder(type: MemoryGraphNodeType): number {
  switch (type) {
    case 'domain':
      return 0
    case 'subcategory':
      return 1
    case 'memory':
      return 2
    case 'episode':
      return 3
    case 'entity':
      return 4
  }
}
