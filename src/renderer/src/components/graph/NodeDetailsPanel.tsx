import { useEffect, useMemo, useState } from 'react'
import type {
  MemoryGraphDataset,
  MemoryGraphEdge,
  MemoryGraphNode
} from '@shared/memory-graph'
import {
  memoryGraphNodeId,
  memoryItemIdFromNodeId
} from '@shared/memory-graph'
import type {
  MemoryItemInput,
  MemoryKind
} from '@shared/types'
import { MEMORY_CONTENT_LIMITS } from '@shared/types'
import {
  memoryContentError,
  memoryContentLength,
  projectRetention
} from '@shared/memory'
import type {
  MemoryDomainId,
  MemorySubcategoryId
} from '@shared/memory-taxonomy'
import {
  MEMORY_DOMAINS,
  UNCATEGORIZED_LABEL,
  memoryDomainLabel,
  memorySubcategoryLabel
} from '@shared/memory-taxonomy'
import GlassSelect from '../GlassSelect'
import type { AssociationTrace } from './association'
import { EDGE_LABEL, NODE_TYPE_LABEL, nodeColor } from './style'

export interface NodeDetailsPanelProps {
  node: MemoryGraphNode
  dataset: MemoryGraphDataset
  /** 当前锚点的联想逐跳结果，null 表示没有锁定锚点 */
  association: AssociationTrace | null
  /** 时间流速模拟：向后推演的天数，0 表示此刻 */
  simDays?: number
  readOnly: boolean
  onClose: () => void
  onSelect: (nodeId: string) => void
  onFocus: (nodeId: string) => void
  onSave: (node: MemoryGraphNode, patch: MemoryItemInput) => Promise<string | null>
  onUpdateRelations: (
    node: MemoryGraphNode,
    derivedFrom: string[]
  ) => Promise<string | null>
  onDelete: (node: MemoryGraphNode) => Promise<string | null>
}

interface NeighborEntry {
  edge: MemoryGraphEdge
  node: MemoryGraphNode
  direction: 'out' | 'in'
}

const KIND_OPTIONS = [
  { value: 'core', label: '核心' },
  { value: 'detail', label: '细节' }
]

const DOMAIN_OPTIONS = [
  { value: '', label: UNCATEGORIZED_LABEL },
  ...MEMORY_DOMAINS.map((domain) => ({ value: domain.id, label: domain.label }))
]

function formatTime(value: number): string {
  if (!value) return '—'
  return new Date(value).toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  })
}

function parseTriggers(value: string): string[] {
  return value
    .split(/[,，、\n]+/)
    .map((item) => item.trim())
    .filter(Boolean)
}

/** 最近想起时间用相对说法，比具体到分钟更符合「记忆」的语感 */
function formatRelative(value: number | null | undefined): string {
  if (!value) return '—'
  const diff = Date.now() - value
  if (diff < 60_000) return '刚刚'
  const minutes = Math.floor(diff / 60_000)
  if (minutes < 60) return `${minutes} 分钟前`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} 小时前`
  const days = Math.floor(hours / 24)
  if (days < 30) return `${days} 天前`
  return new Date(value).toLocaleDateString('zh-CN', {
    month: '2-digit',
    day: '2-digit'
  })
}

/** 判断两个记忆节点之间是否存在直接环路 */
function hasReverseRelation(
  candidate: MemoryGraphNode,
  itemId: string | null
): boolean {
  if (!itemId) return false
  return candidate.derivedFrom.includes(itemId)
}

/**
 * 时间流速模拟下展示的细节保留度。
 * 核心记忆不随时间衰减；非记忆节点没有这个指标，返回 null。
 */
function simulatedRetentionOf(
  node: MemoryGraphNode,
  simDays: number
): number | null {
  if (typeof node.detailRetention !== 'number') return null
  if (node.kind === 'core') return node.detailRetention
  return projectRetention(node.detailRetention, simDays)
}

export default function NodeDetailsPanel({
  node,
  dataset,
  association,
  simDays = 0,
  readOnly,
  onClose,
  onSelect,
  onFocus,
  onSave,
  onUpdateRelations,
  onDelete
}: NodeDetailsPanelProps): JSX.Element {
  const [editing, setEditing] = useState(false)
  const [draftKind, setDraftKind] = useState<MemoryKind>('detail')
  const [draftContent, setDraftContent] = useState('')
  const [draftDomain, setDraftDomain] = useState('')
  const [draftSubcategory, setDraftSubcategory] = useState('')
  const [draftTriggers, setDraftTriggers] = useState('')
  const [draftEnabled, setDraftEnabled] = useState(true)
  const [draftAvoid, setDraftAvoid] = useState(false)
  const [busy, setBusy] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [relationQuery, setRelationQuery] = useState('')
  const [relationError, setRelationError] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)

  useEffect(() => {
    setEditing(false)
    setBusy(false)
    setFormError(null)
    setRelationQuery('')
    setRelationError(null)
    setConfirmDelete(false)
  }, [node.id])

  const nodeById = useMemo(
    () => new Map(dataset.nodes.map((item) => [item.id, item])),
    [dataset.nodes]
  )

  const nodeIdText = node.id
  const itemId = node.conversationId
    ? memoryItemIdFromNodeId(node.conversationId, node.personaId, node.id)
    : null

  const scopeNodes = useMemo(
    () =>
      node.scopeId
        ? dataset.nodes.filter(
            (item) => item.type === 'memory' && item.scopeId === node.scopeId
          )
        : [],
    [dataset.nodes, node.scopeId]
  )

  const linkedNodes = useMemo(() => {
    if (!node.conversationId || !itemId) return []
    const result: MemoryGraphNode[] = []
    for (const linkedId of node.derivedFrom) {
      const linkedNode = nodeById.get(
        memoryGraphNodeId(node.conversationId, node.personaId, linkedId)
      )
      if (linkedNode) result.push(linkedNode)
    }
    return result
  }, [node.conversationId, node.personaId, node.derivedFrom, itemId, nodeById])

  const relationCandidates = useMemo(() => {
    const query = relationQuery.trim().toLowerCase()
    if (!query || !itemId) return []
    const linked = new Set(node.derivedFrom)
    return scopeNodes
      .filter((candidate) => {
        if (candidate.id === node.id) return false
        const candidateItemId = memoryItemIdFromNodeId(
          candidate.conversationId ?? '',
          candidate.personaId,
          candidate.id
        )
        if (!candidateItemId || linked.has(candidateItemId)) return false
        if (hasReverseRelation(candidate, itemId)) return false
        return (candidate.content ?? candidate.label)
          .toLowerCase()
          .includes(query)
      })
      .slice(0, 8)
  }, [scopeNodes, relationQuery, itemId, node.derivedFrom, node.id])

  const neighbors = useMemo(() => {
    const entries: NeighborEntry[] = []
    for (const edge of dataset.edges) {
      if (edge.source === nodeIdText) {
        const target = nodeById.get(edge.target)
        if (target) entries.push({ edge, node: target, direction: 'out' })
      } else if (edge.target === nodeIdText) {
        const source = nodeById.get(edge.source)
        if (source) entries.push({ edge, node: source, direction: 'in' })
      }
    }
    return entries.slice(0, 80)
  }, [dataset.edges, nodeById, nodeIdText])

  const subcategoryOptions = useMemo(() => {
    const def = MEMORY_DOMAINS.find((domain) => domain.id === draftDomain)
    return def
      ? def.subcategories.map((subcategory) => ({
          value: subcategory.id,
          label: subcategory.label
        }))
      : []
  }, [draftDomain])

  // 时间流速模拟下这条记忆的细节保留度；核心记忆不衰减
  const retention = simulatedRetentionOf(node, simDays)
  const simActive = simDays > 0 && node.kind !== 'core'

  function startEdit(): void {
    setDraftKind(node.kind ?? 'detail')
    setDraftContent(node.content ?? '')
    setDraftDomain(node.domain ?? '')
    setDraftSubcategory(node.subcategory ?? '')
    setDraftTriggers(node.triggers.join('、'))
    setDraftEnabled(node.enabled)
    setDraftAvoid(node.sensitivity)
    setFormError(null)
    setEditing(true)
  }

  async function submitEdit(): Promise<void> {
    if (busy) return
    const message = memoryContentError(draftKind, draftContent)
    if (message) {
      setFormError(message)
      return
    }

    setBusy(true)
    const error = await onSave(node, {
      kind: draftKind,
      content: draftContent,
      enabled: draftEnabled,
      sensitivity: draftAvoid ? 'avoid' : 'normal',
      domain: (draftDomain as MemoryDomainId) || null,
      subcategory: (draftSubcategory as MemorySubcategoryId) || null,
      triggers: parseTriggers(draftTriggers)
    })
    setBusy(false)

    if (error) {
      setFormError(error)
      return
    }
    setEditing(false)
  }

  async function submitDelete(): Promise<void> {
    if (busy) return
    setBusy(true)
    const error = await onDelete(node)
    setBusy(false)
    if (error) {
      setFormError(error)
      return
    }
    setConfirmDelete(false)
  }

  async function addRelation(candidate: MemoryGraphNode): Promise<void> {
    const candidateItemId = memoryItemIdFromNodeId(
      candidate.conversationId ?? '',
      candidate.personaId,
      candidate.id
    )
    if (!candidateItemId) return
    setRelationError(null)
    const error = await onUpdateRelations(node, [...node.derivedFrom, candidateItemId])
    if (error) {
      setRelationError(error)
      return
    }
    setRelationQuery('')
  }

  async function removeRelation(targetItemId: string): Promise<void> {
    setRelationError(null)
    const error = await onUpdateRelations(
      node,
      node.derivedFrom.filter((id) => id !== targetItemId)
    )
    if (error) setRelationError(error)
  }

  const draftError = editing
    ? memoryContentError(draftKind, draftContent)
    : null
  const dotColor = nodeColor(node)
  const readOnlyMemory = readOnly || node.type !== 'memory'
  // 副标题只放业务信息，不再暴露渲染半径这类实现细节
  const subtitle =
    node.type === 'memory'
      ? `${NODE_TYPE_LABEL.memory} · ${
          node.kind === 'core' ? '核心' : '细节'
        } · 被想起 ${node.recallCount ?? 0} 次`
      : node.type === 'domain' || node.type === 'subcategory'
        ? `${NODE_TYPE_LABEL[node.type]} · ${node.count} 条记忆`
        : node.type === 'entity'
          ? `实体 · 出现 ${node.count} 次`
          : `情节 · ${node.degree} 条关联`

  return (
    <aside
      aria-label="节点详情"
      className="star-sea-panel graph-details-panel flex h-full w-[340px] shrink-0 flex-col border-l border-line"
    >
      <header className="flex h-12 shrink-0 items-start gap-2 border-b border-line px-3 py-2">
        <span
          aria-hidden="true"
          className="mt-0.5 h-3 w-3 shrink-0 rounded-full"
          style={{
            backgroundColor: dotColor,
            boxShadow: `0 0 0 2px rgba(120,100,78,0.2)`,
            borderRadius: node.type === 'episode' ? 3 : 999
          }}
        />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[11px] text-ink-tertiary" title={subtitle}>
            {subtitle}
          </p>
          <h2 className="serif truncate text-sm" title={node.label}>
            {node.label}
          </h2>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => onFocus(node.id)}
            className="interactive rounded-lg px-1.5 py-0.5 text-[11px] text-ink-secondary hover:bg-accent-soft hover:text-ink"
          >
            聚焦
          </button>
          <button
            type="button"
            aria-label="关闭详情"
            onClick={onClose}
            className="interactive rounded-lg px-1.5 py-0.5 text-[11px] text-ink-secondary hover:bg-accent-soft hover:text-ink"
          >
            关闭
          </button>
        </div>
      </header>

      <div
        key={node.id}
        className="min-h-0 flex-1 overflow-y-auto px-3 py-3 text-xs"
        style={{ animation: 'rise 260ms var(--ease-soft)' }}
      >
        {node.type === 'memory' && (
          <section className="mb-4">
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-xs text-ink-secondary">记忆内容</h3>
              {!readOnlyMemory && !editing && (
                <button
                  type="button"
                  onClick={startEdit}
                  className="text-accent hover:underline"
                >
                  编辑
                </button>
              )}
            </div>

            {editing ? (
              <div>
                <textarea
                  aria-label="编辑记忆内容"
                  value={draftContent}
                  onChange={(event) => {
                    setDraftContent(event.target.value)
                    setFormError(null)
                  }}
                  rows={4}
                  className="glass-field w-full resize-none rounded-lg px-2 py-1.5 text-xs leading-5 outline-none"
                />
                <div className="mt-1 flex items-center justify-between text-[11px] text-ink-tertiary">
                  <span>{draftError ?? ''}</span>
                  <span>
                    {memoryContentLength(draftContent)}/
                    {MEMORY_CONTENT_LIMITS[draftKind]}
                  </span>
                </div>

                <div className="mt-2 grid grid-cols-2 gap-1.5">
                  <GlassSelect
                    ariaLabel="记忆类型"
                    value={draftKind}
                    onChange={(value) => setDraftKind(value as MemoryKind)}
                    size="xs"
                    options={KIND_OPTIONS}
                  />
                  <GlassSelect
                    ariaLabel="记忆领域"
                    value={draftDomain}
                    onChange={(value) => {
                      setDraftDomain(value)
                      setDraftSubcategory('')
                    }}
                    size="xs"
                    options={DOMAIN_OPTIONS}
                  />
                  <GlassSelect
                    ariaLabel="记忆子类"
                    value={draftSubcategory}
                    onChange={(value) => setDraftSubcategory(value)}
                    size="xs"
                    disabled={subcategoryOptions.length === 0}
                    options={
                      subcategoryOptions.length > 0
                        ? subcategoryOptions
                        : [{ value: '', label: '先选领域' }]
                    }
                  />
                  <input
                    aria-label="触发词"
                    value={draftTriggers}
                    onChange={(event) => setDraftTriggers(event.target.value)}
                    placeholder="触发词，用顿号分隔"
                    className="glass-field rounded-lg px-2 py-0.5 text-[11px] outline-none"
                  />
                </div>

                <div className="mt-2 flex items-center gap-3 text-[11px] text-ink-secondary">
                  <label className="flex items-center gap-1">
                    <input
                      type="checkbox"
                      className="glass-check"
                      checked={draftEnabled}
                      onChange={(event) => setDraftEnabled(event.target.checked)}
                    />
                    启用
                  </label>
                  <label className="flex items-center gap-1">
                    <input
                      type="checkbox"
                      className="glass-check"
                      checked={draftAvoid}
                      onChange={(event) => setDraftAvoid(event.target.checked)}
                    />
                    不主动提
                  </label>
                </div>

                {formError && (
                  <p role="alert" className="mt-1 text-[11px] text-danger">
                    {formError}
                  </p>
                )}

                <div className="mt-2 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setEditing(false)
                      setFormError(null)
                    }}
                    className="text-ink-secondary"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    onClick={() => void submitEdit()}
                    disabled={busy || Boolean(draftError)}
                    className="interactive rounded-lg bg-[var(--accent)] px-2.5 py-1 text-[11px] font-medium text-[#3b3229] disabled:opacity-40"
                  >
                    {busy ? '保存中…' : '保存'}
                  </button>
                </div>
              </div>
            ) : (
              <div
                className="rounded-2xl border border-line p-3"
                style={{
                  background:
                  'linear-gradient(155deg, rgba(255,252,247,0.92) 0%, rgba(243,234,220,0.9) 100%)'
                }}
              >
                <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                  <span className="rounded-full border border-line bg-accent-soft px-1.5 py-0.5 text-accent-deep">
                    {node.kind === 'core' ? '核心记忆' : '细节记忆'}
                  </span>
                  {node.dominantEmotion && (
                    <span className="rounded-full bg-black/[0.04] px-1.5 py-0.5 text-ink-secondary">
                      {node.dominantEmotion}
                    </span>
                  )}
                  {!node.enabled && (
                    <span className="rounded-full bg-black/[0.04] px-1.5 py-0.5 text-ink-tertiary">
                      已停用
                    </span>
                  )}
                  {node.sensitivity && (
                    <span className="rounded-full bg-[rgba(163,59,43,0.1)] px-1.5 py-0.5 text-danger">
                      不主动提
                    </span>
                  )}
                </div>

                <p className="serif mt-2 break-words text-[15px] leading-6">
                  {node.content ?? '（无内容）'}
                </p>

                <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-ink-tertiary">
                  <span>
                    被想起{' '}
                    <b className="font-medium text-ink-secondary">
                      {node.recallCount ?? 0}
                    </b>{' '}
                    次
                  </span>
                  {retention !== null && (
                    <span className="flex items-center gap-1.5">
                      细节还剩
                      <span className="h-1 w-12 overflow-hidden rounded-full bg-black/10">
                        <span
                          className="block h-full rounded-full bg-accent"
                          style={{
                            width: `${retention}%`,
                            opacity: 0.85
                          }}
                        />
                      </span>
                      <b className="font-medium text-ink-secondary">
                        {retention}%
                      </b>
                      {simActive && (
                        <span className="text-ink-tertiary">
                          （+{Math.round(simDays)} 天）
                        </span>
                      )}
                    </span>
                  )}
                  {node.lastRecalledAt ? (
                    <span>上次想起 {formatRelative(node.lastRecalledAt)}</span>
                  ) : null}
                </div>

                <p className="mt-1.5 text-[10px] text-ink-tertiary">
                  {memoryDomainLabel(node.domain)} ·{' '}
                  {memorySubcategoryLabel(node.subcategory)}
                </p>
              </div>
            )}
          </section>
        )}

        <section className="mb-4">
          <h3 className="mb-2 text-xs text-ink-secondary">节点信息</h3>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[11px]">
            {node.conversationTitle && (
              <>
                <dt className="text-ink-tertiary">所属会话</dt>
                <dd className="truncate">{node.conversationTitle}</dd>
              </>
            )}
            {node.personaName && (
              <>
                <dt className="text-ink-tertiary">人格</dt>
                <dd className="truncate">{node.personaName}</dd>
              </>
            )}
            {node.type === 'memory' && (
              <>
                <dt className="text-ink-tertiary">来源</dt>
                <dd>{node.source === 'auto' ? '自动整理' : node.source === 'manual' ? '手动添加' : '—'}</dd>
                <dt className="text-ink-tertiary">状态</dt>
                <dd>
                  {node.enabled ? '启用' : '停用'}
                  {node.sensitivity ? ' · 不主动提' : ''}
                </dd>
                <dt className="text-ink-tertiary">权重</dt>
                <dd>{node.weight.toFixed(1)}</dd>
                {node.emotionalIntensity !== null && (
                  <>
                    <dt className="text-ink-tertiary">情绪强度</dt>
                    <dd>{node.emotionalIntensity.toFixed(2)}</dd>
                  </>
                )}
              </>
            )}
            {node.type === 'domain' && (
              <>
                <dt className="text-ink-tertiary">包含记忆</dt>
                <dd>{node.count}</dd>
              </>
            )}
            {node.type === 'subcategory' && (
              <>
                <dt className="text-ink-tertiary">包含记忆</dt>
                <dd>{node.count}</dd>
              </>
            )}
            {node.type === 'entity' && node.keywords.length > 0 && (
              <>
                <dt className="text-ink-tertiary">同义/关键词</dt>
                <dd className="break-words">{node.keywords.join('、')}</dd>
              </>
            )}
            {node.triggers.length > 0 && (
              <>
                <dt className="text-ink-tertiary">触发词</dt>
                <dd className="break-words">{node.triggers.join('、')}</dd>
              </>
            )}
            <dt className="text-ink-tertiary">度数</dt>
            <dd>{node.degree}</dd>
            {node.createdAt > 0 && (
              <>
                <dt className="text-ink-tertiary">创建</dt>
                <dd>{formatTime(node.createdAt)}</dd>
              </>
            )}
            {node.updatedAt > 0 && (
              <>
                <dt className="text-ink-tertiary">更新</dt>
                <dd>{formatTime(node.updatedAt)}</dd>
              </>
            )}
          </dl>
        </section>

        {association && association.nodeCount > 1 && (
          <section className="mb-4">
            <h3 className="mb-2 flex items-center justify-between text-xs text-ink-secondary">
              <span>联想</span>
              <span className="text-[11px] text-ink-tertiary">
                命中 {association.nodeCount - 1} 条 · 共 {association.maxHop} 跳
              </span>
            </h3>
            <ul className="space-y-2">
              {association.byHop.map((group, hop) =>
                hop === 0 || group.length === 0 ? null : (
                  <li key={hop}>
                    <p className="mb-1 flex items-center gap-1.5 text-[10px] text-ink-tertiary">
                      <span
                        aria-hidden="true"
                        className="h-1 w-1 rounded-full bg-accent"
                        style={{ opacity: Math.max(0.3, 1 - hop * 0.18) }}
                      />
                      第 {hop} 跳 · {group.length} 条
                    </p>
                    <ul className="space-y-1">
                      {group.slice(0, 6).map((related) => {
                        const relatedRetention = simulatedRetentionOf(
                          related,
                          simDays
                        )
                        return (
                          <li key={related.id}>
                          <button
                            type="button"
                            onClick={() => onSelect(related.id)}
                            className="flex w-full items-center gap-1.5 rounded-lg px-1.5 py-1 text-left text-[11px] text-ink-secondary hover:bg-accent-soft hover:text-ink"
                            title={related.content ?? related.label}
                          >
                            <span
                              aria-hidden="true"
                              className="h-1.5 w-1.5 shrink-0 rounded-full"
                              style={{ background: nodeColor(related) }}
                            />
                            <span className="min-w-0 flex-1 truncate">{related.label}</span>
                            {related.dominantEmotion && (
                              <span className="shrink-0 text-[10px] text-ink-tertiary">
                                {related.dominantEmotion}
                              </span>
                            )}
                            {relatedRetention !== null && (
                              <>
                                <span className="h-1 w-8 shrink-0 overflow-hidden rounded-full bg-black/10">
                                  <span
                                    className="block h-full rounded-full bg-accent"
                                    style={{
                                      width: `${relatedRetention}%`,
                                      opacity: 0.7
                                    }}
                                  />
                                </span>
                                <span className="shrink-0 text-[10px] text-ink-tertiary">
                                  {relatedRetention}%
                                </span>
                              </>
                            )}
                          </button>
                        </li>
                        )
                      })}
                      {group.length > 6 && (
                        <li className="px-1.5 text-[10px] text-ink-tertiary">
                          还有 {group.length - 6} 条
                        </li>
                      )}
                    </ul>
                  </li>
                )
              )}
            </ul>
          </section>
        )}

        {node.type === 'memory' && (
          <section className="mb-4">
            <h3 className="mb-2 flex items-center justify-between text-xs text-ink-secondary">
              <span>整合来源</span>
              {!readOnlyMemory && (
                <span className="text-[11px] text-ink-tertiary">
                  {node.derivedFrom.length} 条
                </span>
              )}
            </h3>

            {linkedNodes.length === 0 ? (
              <p className="text-[11px] text-ink-tertiary">暂无整合来源</p>
            ) : (
              <ul className="space-y-1">
                {linkedNodes.map((linked) => (
                  <li
                    key={linked.id}
                    className="glass-soft flex items-center gap-1.5 rounded-lg px-2 py-1"
                  >
                    <button
                      type="button"
                      onClick={() => onSelect(linked.id)}
                      className="min-w-0 flex-1 truncate text-left hover:text-accent"
                      title={linked.content ?? linked.label}
                    >
                      {linked.label}
                    </button>
                    {!readOnlyMemory && (
                      <button
                        type="button"
                        aria-label={`解除与 ${linked.label} 的整合关系`}
                        onClick={() => {
                          const linkedItemId = memoryItemIdFromNodeId(
                            linked.conversationId ?? '',
                            linked.personaId,
                            linked.id
                          )
                          if (linkedItemId) void removeRelation(linkedItemId)
                        }}
                        className="shrink-0 text-ink-tertiary hover:text-danger"
                      >
                        解除
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}

            {!readOnlyMemory && (
              <div className="mt-2">
                <input
                  aria-label="搜索可关联的记忆"
                  value={relationQuery}
                  onChange={(event) => {
                    setRelationQuery(event.target.value)
                    setRelationError(null)
                  }}
                  placeholder="搜索同一会话的记忆，添加整合来源"
                  className="glass-sunken w-full rounded-lg px-2 py-1 text-[11px] outline-none"
                />
                {relationQuery.trim().length > 0 && (
                  <ul className="mt-1 space-y-1">
                    {relationCandidates.length === 0 ? (
                      <li className="text-[11px] text-ink-tertiary">没有可关联的记忆</li>
                    ) : (
                      relationCandidates.map((candidate) => (
                        <li key={candidate.id}>
                          <button
                            type="button"
                            onClick={() => void addRelation(candidate)}
                            className="glass-soft block w-full truncate rounded-lg px-2 py-1 text-left text-[11px] hover:text-accent"
                            title={candidate.content ?? candidate.label}
                          >
                            ＋ {candidate.label}
                          </button>
                        </li>
                      ))
                    )}
                  </ul>
                )}
                {relationError && (
                  <p role="alert" className="mt-1 text-[11px] text-danger">
                    {relationError}
                  </p>
                )}
              </div>
            )}
          </section>
        )}

        <section className="mb-4">
          <h3 className="mb-2 flex items-center justify-between text-xs text-ink-secondary">
            <span>关联节点</span>
            <span className="text-[11px] text-ink-tertiary">{neighbors.length}</span>
          </h3>
          {neighbors.length === 0 ? (
            <p className="text-[11px] text-ink-tertiary">暂无关联</p>
          ) : (
            <ul className="space-y-1">
              {neighbors.map(({ edge, node: neighbor, direction }) => (
                <li key={edge.id}>
                  <button
                    type="button"
                    onClick={() => onSelect(neighbor.id)}
                    className="flex w-full items-center gap-1.5 rounded-lg px-1.5 py-1 text-left text-[11px] text-ink-secondary hover:bg-accent-soft hover:text-ink"
                    title={neighbor.content ?? neighbor.label}
                  >
                    <span aria-hidden="true" className="text-ink-tertiary">
                      {direction === 'out' ? '→' : '←'}
                    </span>
                    <span className="shrink-0 text-[10px] text-ink-tertiary">
                      {EDGE_LABEL[edge.type]}
                    </span>
                    <span className="min-w-0 flex-1 truncate">{neighbor.label}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        {node.type === 'memory' && !readOnlyMemory && (
          <section className="border-t border-line pt-3">
            {confirmDelete ? (
              <div className="flex items-center justify-between text-[11px]">
                <span>删除这条记忆？</span>
                <span className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => void submitDelete()}
                    disabled={busy}
                    className="text-danger disabled:opacity-40"
                  >
                    {busy ? '删除中…' : '确认删除'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    className="text-ink-secondary"
                  >
                    取消
                  </button>
                </span>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="text-[11px] text-ink-tertiary hover:text-danger"
              >
                删除这条记忆
              </button>
            )}
          </section>
        )}
      </div>
    </aside>
  )
}
