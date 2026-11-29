import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  MemoryGraphDataset,
  MemoryGraphEdgeType,
  MemoryGraphNode,
  MemoryGraphNodeType
} from '@shared/memory-graph'
import { memoryItemIdFromNodeId } from '@shared/memory-graph'
import { projectRetention } from '@shared/memory'
import type {
  MemoryAddInput,
  MemoryItemInput
} from '@shared/types'
import type {
  MemoryDomainId,
  MemorySubcategoryId
} from '@shared/memory-taxonomy'
import {
  MEMORY_DOMAINS,
  UNCATEGORIZED_LABEL
} from '@shared/memory-taxonomy'
import {
  buildDemoMemoryGraph,
  DEMO_GRAPH_LABEL
} from '../../lib/memory-graph-demo'
import GlassSelect from '../GlassSelect'
import type { GlassSelectOption } from '../GlassSelect'
import AddMemoryDialog from './AddMemoryDialog'
import { buildAssociation } from './association'
import { GraphCanvas } from './GraphCanvas'
import type { GraphCanvasHandle } from './GraphCanvas'
import NodeDetailsPanel from './NodeDetailsPanel'
import {
  DEFAULT_GRAPH_FILTER,
  TIME_RANGE_LABEL,
  filterGraph,
  isGraphFilterActive
} from './filter'
import type {
  GraphDomainFilter,
  GraphFilterState,
  GraphTimeRange
} from './filter'
import { personaClusterLayout, startForceLayout } from './layout'
import type { GraphLayoutMode, GraphPositions } from './layout'
import {
  EDGE_COLOR,
  EDGE_LABEL,
  NODE_COLOR,
  NODE_TYPE_LABEL,
  NODE_TYPE_ORDER
} from './style'

export interface MemoryGraphViewProps {
  onClose: () => void
}

const EMPTY_SET = new Set<string>()

/** 时间流速模拟：最多向未来推演的天数 */
const SIM_MAX_DAYS = 720
/** 播放时每秒推进的天数 */
const SIM_DAYS_PER_SEC = 45

const DOMAIN_OPTIONS: GlassSelectOption[] = [
  { value: '', label: '全部领域' },
  ...MEMORY_DOMAINS.map((domain) => ({
    value: domain.id,
    label: domain.label
  })),
  { value: 'unclassified', label: UNCATEGORIZED_LABEL }
]

const RANGE_OPTIONS: GlassSelectOption[] = (
  Object.keys(TIME_RANGE_LABEL) as GraphTimeRange[]
).map((value) => ({ value, label: TIME_RANGE_LABEL[value] }))

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function ToolbarButton({
  label,
  title,
  onClick,
  disabled = false,
  active = false
}: {
  label: string
  title: string
  onClick: () => void
  disabled?: boolean
  active?: boolean
}): JSX.Element {
  return (
    <button
      type="button"
      aria-label={title}
      title={title}
      onClick={onClick}
      disabled={disabled}
      className={`interactive rounded-xl px-2.5 py-1 text-xs transition-colors duration-150 disabled:opacity-40 ${
        active
          ? 'glass-field text-ink'
          : 'glass-field text-ink-secondary hover:text-ink'
      }`}
    >
      {label}
    </button>
  )
}

export default function MemoryGraphView({
  onClose
}: MemoryGraphViewProps): JSX.Element {
  const [demo, setDemo] = useState(false)
  const [dataset, setDataset] = useState<MemoryGraphDataset | null>(null)
  const [pending, setPending] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [filter, setFilter] = useState<GraphFilterState>(DEFAULT_GRAPH_FILTER)
  const [layoutMode, setLayoutMode] = useState<GraphLayoutMode>('cluster')
  const [userPositions, setUserPositions] = useState<GraphPositions>(new Map())
  const [forceState, setForceState] = useState<{
    key: string
    positions: GraphPositions
  } | null>(null)
  const [layoutBusy, setLayoutBusy] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [addOpen, setAddOpen] = useState(false)
  const [simDays, setSimDays] = useState(0)
  const [playing, setPlaying] = useState(false)

  const canvasRef = useRef<GraphCanvasHandle | null>(null)
  // rAF 循环里读最新值，避免把 simDays 塞进 effect 依赖导致每帧重建循环
  const simDaysRef = useRef(0)
  simDaysRef.current = simDays

  const demoRef = useRef(demo)
  demoRef.current = demo

  useEffect(() => {
    setLoadError(null)
    setPending(true)
    let active = true

    const task = demo
      ? Promise.resolve(buildDemoMemoryGraph())
      : window.api.getMemoryGraph()

    task
      .then((next) => {
        if (!active) return
        setDataset(next)
        setPending(false)
      })
      .catch((error: unknown) => {
        if (!active) return
        setLoadError(errorText(error))
        setPending(false)
      })

    return () => {
      active = false
    }
  }, [demo, reloadKey])

  useEffect(() => {
    return window.api.onMemoryUpdated(() => {
      if (demoRef.current) return
      setReloadKey((value) => value + 1)
    })
  }, [])

  const nodeById = useMemo(
    () => new Map((dataset?.nodes ?? []).map((node) => [node.id, node])),
    [dataset]
  )

  const filtered = useMemo(
    () => (dataset ? filterGraph(dataset, filter) : null),
    [dataset, filter]
  )

  const visibleNodeIds = filtered?.visibleNodeIds ?? EMPTY_SET
  const visibleEdgeIds = filtered?.visibleEdgeIds ?? EMPTY_SET
  const matchedIds = filtered?.matchedIds ?? EMPTY_SET

  const basePositions = useMemo(
    () => (dataset ? personaClusterLayout(dataset.nodes) : new Map()),
    [dataset]
  )

  // 同数量的节点替换或连线修改也必须触发重新布局。
  const topologyKey = useMemo(() => JSON.stringify([
    dataset?.nodes.map((node) => [node.id, node.type, node.personaId, node.domain, node.subcategory]),
    dataset?.edges.map((edge) => [edge.id, edge.source, edge.target, edge.type])
  ]), [dataset])
  const structureKey = `${demo ? 'demo' : 'real'}:${layoutMode}:${topologyKey}`

  const basePositionsRef = useRef(basePositions)
  basePositionsRef.current = basePositions
  const datasetRef = useRef(dataset)
  datasetRef.current = dataset

  useEffect(() => {
    if (layoutMode !== 'force') {
      setLayoutBusy(false)
      return
    }
    const current = datasetRef.current
    if (!current || current.nodes.length === 0) {
      setLayoutBusy(false)
      return
    }

    let active = true
    setLayoutBusy(true)
    const cancel = startForceLayout({
      nodes: current.nodes,
      edges: current.edges,
      initial: basePositionsRef.current,
      onTick: (positions) => {
        if (!active) return
        setForceState({ key: structureKey, positions })
      },
      onDone: () => {
        if (active) setLayoutBusy(false)
      }
    })

    return () => {
      active = false
      cancel()
      setLayoutBusy(false)
    }
  }, [structureKey, layoutMode])

  const layoutPositions =
    layoutMode === 'force' && forceState && forceState.key === structureKey
      ? forceState.positions
      : basePositions

  // 力导向刚开始时节点还挤在初始位置，此时 fit 出来的缩放比会失准，结束后再适应一次
  const forceBusyRef = useRef(false)
  useEffect(() => {
    if (forceBusyRef.current && !layoutBusy) {
      // 等最后一帧坐标提交完再适应，否则量到的还是收缩中的包围盒
      const timer = window.setTimeout(() => canvasRef.current?.fit(), 160)
      return () => window.clearTimeout(timer)
    }
    forceBusyRef.current = layoutBusy
    return undefined
  }, [layoutBusy])

  const positions = useMemo(() => {
    if (userPositions.size === 0) return layoutPositions
    const next = new Map(layoutPositions)
    for (const [id, point] of userPositions) {
      if (next.has(id)) next.set(id, point)
    }
    return next
  }, [layoutPositions, userPositions])

  // 重新加载或切换数据集后，旧的拖拽坐标与选中项可能已失效
  useEffect(() => {
    setUserPositions(new Map())
    setSelectedId((current) =>
      current && nodeById.has(current) ? current : null
    )
    // 数据集换了，时间投影也回到此刻
    simDaysRef.current = 0
    setSimDays(0)
    setPlaying(false)
  }, [nodeById])

  useEffect(() => {
    setUserPositions(new Map())
  }, [layoutMode])

  // 时间流速播放：按帧把天数往后推，到上限自动停下
  useEffect(() => {
    if (!playing) return
    let raf = 0
    let last = performance.now()
    const tick = (now: number): void => {
      const delta = Math.min(0.25, (now - last) / 1000)
      last = now
      const next = Math.min(
        SIM_MAX_DAYS,
        simDaysRef.current + delta * SIM_DAYS_PER_SEC
      )
      simDaysRef.current = next
      setSimDays(next)
      if (next >= SIM_MAX_DAYS) {
        setPlaying(false)
        return
      }
      raf = window.requestAnimationFrame(tick)
    }
    raf = window.requestAnimationFrame(tick)
    return () => window.cancelAnimationFrame(raf)
  }, [playing])

  // 筛选后若选中节点被隐藏，关闭详情面板，避免面板与画布状态不一致
  useEffect(() => {
    if (!selectedId) return
    if (!nodeById.has(selectedId)) {
      setSelectedId(null)
      return
    }
    if (!visibleNodeIds.has(selectedId)) setSelectedId(null)
  }, [selectedId, nodeById, visibleNodeIds])

  const selectedNode = selectedId ? nodeById.get(selectedId) ?? null : null

  // 联想路径只沿真实存在的连线扩散，不做任何推测
  const association = useMemo(
    () =>
      dataset
        ? buildAssociation(
            dataset.nodes,
            dataset.edges,
            selectedId,
            visibleNodeIds,
            visibleEdgeIds
          )
        : null,
    [dataset, selectedId, visibleNodeIds, visibleEdgeIds]
  )

  // 数据集规模、布局、筛选都会改变可视节点范围，任一变化都应重新适应视图
  const filterKey = [
    filter.query.trim().toLowerCase(),
    filter.types.join(','),
    filter.onlyEnabled ? 'enabled' : 'all',
    filter.range,
    filter.domain ?? '',
    filter.subcategory ?? '',
    filter.persona ?? ''
  ].join('|')
  const dataKey = `${structureKey}:${filterKey}`

  const updateFilter = useCallback((patch: Partial<GraphFilterState>) => {
    setFilter((prev) => ({ ...prev, ...patch }))
  }, [])

  // 人格选项由数据集里的 scope 去重得到，按记忆量降序，让主力人格排在前面
  const personaOptions = useMemo((): GlassSelectOption[] => {
    const totals = new Map<string, { name: string; count: number }>()
    for (const scope of dataset?.scopes ?? []) {
      const key = scope.personaId ?? 'none'
      const current = totals.get(key)
      if (current) {
        current.count += scope.memoryCount
      } else {
        totals.set(key, {
          name: scope.personaName,
          count: scope.memoryCount
        })
      }
    }
    const options: GlassSelectOption[] = [{ value: '', label: '全部人格' }]
    return options.concat(
      [...totals.entries()]
        .sort((a, b) => b[1].count - a[1].count)
        .map(([value, meta]) => ({
          value,
          label: `${meta.name} · ${meta.count}`
        }))
    )
  }, [dataset])

  const subcategoryOptions = useMemo((): GlassSelectOption[] => {
    const options: GlassSelectOption[] = [{ value: '', label: '全部子类' }]
    if (filter.domain === 'unclassified') return options
    for (const domain of MEMORY_DOMAINS) {
      if (filter.domain && domain.id !== filter.domain) continue
      for (const sub of domain.subcategories) {
        options.push({
          value: sub.id,
          label: `${domain.label} · ${sub.label}`,
          group: filter.domain ? undefined : domain.label
        })
      }
    }
    return options
  }, [filter.domain])

  const handleSelect = useCallback((node: MemoryGraphNode | null) => {
    setSelectedId(node ? node.id : null)
  }, [])

  const handleBackgroundClick = useCallback(() => {
    setSelectedId(null)
  }, [])

  const handleTogglePlaying = useCallback(() => {
    if (playing) {
      setPlaying(false)
      return
    }
    // 已经推到上限时再按一次播放，从头开始
    if (simDaysRef.current >= SIM_MAX_DAYS) {
      simDaysRef.current = 0
      setSimDays(0)
    }
    setPlaying(true)
  }, [playing])

  const handleSimChange = useCallback((days: number) => {
    setPlaying(false)
    simDaysRef.current = days
    setSimDays(days)
  }, [])

  const handleResetSim = useCallback(() => {
    setPlaying(false)
    simDaysRef.current = 0
    setSimDays(0)
  }, [])

  const handleNodeMove = useCallback(
    (nodeId: string, x: number, y: number, z: number) => {
      setUserPositions((prev) => {
        const next = new Map(prev)
        next.set(nodeId, { x, y, z })
        return next
      })
    },
    []
  )

  const memoryItemIdOf = useCallback((node: MemoryGraphNode): string | null => {
    if (!node.conversationId) return null
    return memoryItemIdFromNodeId(
      node.conversationId,
      node.personaId,
      node.id
    )
  }, [])

  const handleSaveMemory = useCallback(
    async (node: MemoryGraphNode, patch: MemoryItemInput): Promise<string | null> => {
      if (demoRef.current) return '演示数据不可编辑'
      const itemId = memoryItemIdOf(node)
      if (!itemId || !node.conversationId) return '无法定位这条记忆'
      try {
        const result = await window.api.updateMemory({
          conversationId: node.conversationId,
          personaId: node.personaId,
          item: { ...patch, id: itemId }
        })
        if (!result.ok) return result.message ?? '保存失败'
        setReloadKey((value) => value + 1)
        return null
      } catch (error) {
        return errorText(error)
      }
    },
    [memoryItemIdOf]
  )

  const handleUpdateRelations = useCallback(
    async (
      node: MemoryGraphNode,
      derivedFrom: string[]
    ): Promise<string | null> => {
      if (demoRef.current) return '演示数据不可编辑'
      const itemId = memoryItemIdOf(node)
      if (!itemId || !node.conversationId) return '无法定位这条记忆'
      try {
        const result = await window.api.updateMemory({
          conversationId: node.conversationId,
          personaId: node.personaId,
          item: {
            id: itemId,
            kind: node.kind ?? 'detail',
            content: node.content ?? node.label,
            enabled: node.enabled,
            derivedFrom
          }
        })
        if (!result.ok) return result.message ?? '更新关联失败'
        setReloadKey((value) => value + 1)
        return null
      } catch (error) {
        return errorText(error)
      }
    },
    [memoryItemIdOf]
  )

  const handleDelete = useCallback(
    async (node: MemoryGraphNode): Promise<string | null> => {
      if (demoRef.current) return '演示数据不可编辑'
      const itemId = memoryItemIdOf(node)
      if (!itemId || !node.conversationId) return '无法定位这条记忆'
      try {
        await window.api.deleteMemory({
          conversationId: node.conversationId,
          personaId: node.personaId,
          id: itemId
        })
        setSelectedId((current) => (current === node.id ? null : current))
        setReloadKey((value) => value + 1)
        return null
      } catch (error) {
        return errorText(error)
      }
    },
    [memoryItemIdOf]
  )

  const handleAddMemory = useCallback(
    async (input: MemoryAddInput): Promise<string | null> => {
      if (demoRef.current) return '演示数据不可编辑'
      try {
        const result = await window.api.addMemory(input)
        if (!result.ok) return result.message ?? '新增记忆失败'
        setReloadKey((value) => value + 1)
        return null
      } catch (error) {
        return errorText(error)
      }
    },
    []
  )

  const handleFocus = useCallback((nodeId: string) => {
    canvasRef.current?.focusNode(nodeId)
  }, [])

  const filterActive = isGraphFilterActive(filter)
  const stats = dataset?.stats
  const hiddenCount = filtered?.hiddenNodeCount ?? 0

  // 默认缩放下记忆节点只是微光点，靠这条聚合读数让「时间在走」可被直接看见
  const simReadout = useMemo(() => {
    if (!dataset || simDays <= 0) return null
    let baseSum = 0
    let projectedSum = 0
    for (const node of dataset.nodes) {
      if (node.type !== 'memory' || node.kind === 'core') continue
      if (!visibleNodeIds.has(node.id)) continue
      const base = node.detailRetention
      if (typeof base !== 'number' || base <= 0) continue
      baseSum += base
      projectedSum += projectRetention(base, simDays)
    }
    if (baseSum <= 0) return null
    return Math.round((projectedSum / baseSum) * 100)
  }, [dataset, simDays, visibleNodeIds])

  return (
    <div className="star-sea animate-fade-in flex h-full min-h-0 flex-col">
      <header className="graph-header flex min-h-12 shrink-0 flex-wrap items-center gap-3 border-b border-line px-4 py-1.5">
        <span aria-hidden="true" className="text-base text-accent-deep">
          ◈
        </span>
        <div className="flex min-w-0 items-center gap-2">
          <div><p className="graph-eyebrow">MEMORY ATLAS</p><h2 className="serif truncate text-sm">记忆图谱</h2></div>
          {demo && (
            <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[11px] text-accent-deep">
              {DEMO_GRAPH_LABEL}
            </span>
          )}
          {pending && dataset && (
            <span className="text-[11px] text-ink-tertiary">刷新中…</span>
          )}
          {layoutBusy && (
            <span className="text-[11px] text-ink-tertiary">布局计算中…</span>
          )}
        </div>

        <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-1.5">
          <div className="glass-sunken flex items-center gap-0.5 rounded-xl p-0.5">
            {(['cluster', 'force'] as GraphLayoutMode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                aria-label={mode === 'cluster' ? '人格棱体布局' : '力导向布局'}
                aria-pressed={layoutMode === mode}
                onClick={() => setLayoutMode(mode)}
                className={`interactive rounded-lg px-2 py-1 text-[11px] transition-colors duration-150 ${
                  layoutMode === mode
                    ? 'bg-[var(--surface-raised)] text-ink shadow-[var(--nm-out-xs)]'
                    : 'text-ink-tertiary hover:text-ink'
                }`}
              >
                {mode === 'cluster' ? '人格棱体' : '力导向'}
              </button>
            ))}
          </div>
          <ToolbarButton
            label="＋ 新增记忆"
            title="新增记忆"
            disabled={demo || pending || !dataset}
            onClick={() => setAddOpen(true)}
          />
          <ToolbarButton
            label={demo ? '退出演示' : '演示数据'}
            title={demo ? '退出演示数据' : '加载 1000+ 节点的演示数据'}
            active={demo}
            onClick={() => {
              setSelectedId(null)
              setAddOpen(false)
              setDataset(null)
              setDemo((value) => !value)
            }}
          />
          <ToolbarButton
            label="↻"
            title="重新加载图谱"
            onClick={() => setReloadKey((value) => value + 1)}
          />
          <button
            type="button"
            aria-label="关闭记忆图谱"
            onClick={onClose}
            className="interactive rounded-lg px-2 py-0.5 text-xs text-ink-secondary hover:bg-accent-soft hover:text-ink"
          >
            关闭
          </button>
        </div>
      </header>

      <div className="graph-filters flex shrink-0 flex-wrap items-center gap-2 border-b border-line bg-white/[0.18] px-4 py-2">
        <input
          aria-label="搜索记忆"
          value={filter.query}
          onChange={(event) => updateFilter({ query: event.target.value })}
          placeholder="搜索记忆内容、触发词、会话或实体…"
          className="glass-sunken h-8 min-w-[190px] flex-[1_1_220px] rounded-xl px-3 text-xs outline-none placeholder:text-ink-tertiary/75"
        />
        <GlassSelect
          ariaLabel="按人格筛选"
          value={filter.persona ?? ''}
          options={personaOptions}
          onChange={(value) =>
            updateFilter({ persona: value === '' ? null : value })
          }
          size="xs"
        />
        <GlassSelect
          ariaLabel="按领域筛选"
          value={filter.domain ?? ''}
          options={DOMAIN_OPTIONS}
          onChange={(value) =>
            updateFilter({
              domain: value === '' ? null : (value as GraphDomainFilter),
              subcategory: null
            })
          }
          size="xs"
        />
        <GlassSelect
          ariaLabel="按子类筛选"
          value={filter.subcategory ?? ''}
          options={subcategoryOptions}
          disabled={filter.domain === 'unclassified'}
          onChange={(value) =>
            updateFilter({
              subcategory: value === '' ? null : (value as MemorySubcategoryId)
            })
          }
          size="xs"
        />
        <GlassSelect
          ariaLabel="按时间范围筛选"
          value={filter.range}
          options={RANGE_OPTIONS}
          onChange={(value) =>
            updateFilter({ range: value as GraphTimeRange })
          }
          size="xs"
        />

        <div className="flex flex-wrap items-center gap-1 rounded-xl bg-black/[0.035] p-1">
          {NODE_TYPE_ORDER.map((type: MemoryGraphNodeType) => {
            const active = filter.types.includes(type)
            return (
              <button
                key={type}
                type="button"
                aria-label={`筛选节点类型：${NODE_TYPE_LABEL[type]}`}
                aria-pressed={active}
                onClick={() =>
                  updateFilter({
                    types: active
                      ? filter.types.filter((item) => item !== type)
                      : [...filter.types, type]
                  })
                }
                className={`interactive flex items-center gap-1.5 rounded-lg px-2 py-1 text-[11px] transition-colors duration-150 ${
                  active
                    ? 'bg-[var(--surface-raised)] text-ink shadow-[var(--nm-out-xs)]'
                    : 'text-ink-tertiary hover:bg-white/50 hover:text-ink'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`inline-block h-1.5 w-1.5 shrink-0 ${type === 'episode' ? 'rotate-45 rounded-[1px]' : type === 'entity' ? 'rounded-[2px]' : 'rounded-full'}`}
                  style={{ backgroundColor: NODE_COLOR[type], opacity: active ? 1 : 0.5 }}
                />
                {NODE_TYPE_LABEL[type]}
              </button>
            )
          })}
        </div>

        <label className="flex items-center gap-1.5 rounded-lg px-1.5 text-[11px] text-ink-secondary">
          <input
            type="checkbox"
            className="glass-check"
            checked={filter.onlyEnabled}
            onChange={(event) =>
              updateFilter({ onlyEnabled: event.target.checked })
            }
          />
          仅启用
        </label>

        <button
          type="button"
          onClick={() => setFilter(DEFAULT_GRAPH_FILTER)}
          disabled={!filterActive}
          className="ml-auto rounded-lg px-1.5 py-1 text-[11px] text-ink-tertiary underline-offset-2 hover:text-ink hover:underline disabled:opacity-40"
        >
          清除筛选
        </button>
      </div>

      <div className="relative flex min-h-0 flex-1">
        <div className="relative min-w-0 flex-1">
          <GraphCanvas
            ref={canvasRef}
            nodes={dataset?.nodes ?? []}
            edges={dataset?.edges ?? []}
            positions={positions}
            visibleNodeIds={visibleNodeIds}
            visibleEdgeIds={visibleEdgeIds}
            matchedIds={matchedIds}
            selectedId={selectedId}
            pulse={association}
            simDays={simDays}
            dataKey={dataKey}
            onSelect={handleSelect}
            onNodeMove={handleNodeMove}
            onBackgroundClick={handleBackgroundClick}
          />

          {loadError && (
            <div
              role="alert"
              className="absolute left-1/2 top-3 z-20 flex -translate-x-1/2 items-center gap-2 rounded-xl border border-danger bg-[rgba(163,59,43,0.08)] px-3 py-2 text-xs text-danger"
            >
              <span>{loadError}</span>
              <button
                type="button"
                onClick={() => setReloadKey((value) => value + 1)}
                className="underline"
              >
                重试
              </button>
            </div>
          )}

          {stats && (
            <div className="graph-map-stats glass-soft pointer-events-none absolute right-4 top-4 rounded-2xl border border-white/50 px-3 py-2.5 text-[11px] leading-5 text-ink-secondary shadow-[0_8px_24px_rgba(91,67,45,0.08)]">
              <p className="mb-1 text-[10px] font-medium tracking-wide text-ink-tertiary">
                图谱概览
              </p>
              <div className="flex items-end gap-4">
                <p className="leading-4">
                  <strong className="text-base font-semibold tabular-nums text-ink">
                    {stats.nodeCount}
                  </strong>{' '}
                  节点
                </p>
                <p className="leading-4">
                  <strong className="text-base font-semibold tabular-nums text-ink">
                    {stats.edgeCount}
                  </strong>{' '}
                  连线
                </p>
              </div>
              <p className="mt-1.5 border-t border-line pt-1.5 text-[10px] text-ink-tertiary">
                记忆 {stats.memoryCount}（核心 {stats.coreCount} · 细节{' '}
                {stats.detailCount}）
                <br />
                时间线 {stats.episodeCount} · 实体 {stats.entityCount} · 关系{' '}
                {stats.tripleCount}
              </p>
              {filterActive && (
                <p className="mt-1 rounded-lg bg-accent-soft px-2 py-0.5 text-accent-deep">
                  可见 {visibleNodeIds.size} · 隐藏 {hiddenCount}
                </p>
              )}
            </div>
          )}

          <details className="graph-legend absolute left-4 top-4 z-10 max-w-[280px] rounded-2xl px-3.5 py-2.5 text-[11px] leading-5 text-ink-tertiary"><summary className="cursor-pointer select-none text-ink-secondary">图例与操作</summary><div className="pt-3">
            <p className="mb-1 text-[10px] font-medium tracking-wide text-ink-secondary">
              节点
            </p>
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              {NODE_TYPE_ORDER.map((type) => (
                <span key={type} className="flex items-center gap-1">
                  <span
                    aria-hidden="true"
                    className={`inline-block h-1.5 w-1.5 ${type === 'episode' ? 'rotate-45 rounded-[1px]' : type === 'entity' ? 'rounded-[2px]' : 'rounded-full'}`}
                    style={{ backgroundColor: NODE_COLOR[type] }}
                  />
                  {NODE_TYPE_LABEL[type]}
                </span>
              ))}
            </div>
            <p className="mb-1 mt-2 border-t border-line pt-1.5 text-[10px] font-medium tracking-wide text-ink-secondary">
              关系
            </p>
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              {(Object.keys(EDGE_LABEL) as MemoryGraphEdgeType[]).map((type) => (
                <span key={type} className="flex items-center gap-1">
                  <span
                    aria-hidden="true"
                    className="inline-block h-[2px] w-4 rounded"
                    style={{ background: EDGE_COLOR[type] }}
                  />
                  {EDGE_LABEL[type]}
                </span>
              ))}
            </div>
            <p className="mt-2 border-t border-line pt-1.5 text-[10px] text-ink-tertiary">
              拖拽旋转 · Shift / 中键平移 · 滚轮缩放
            </p>
          </div></details>

          <div
            title="时间流速：向后推演，细节记忆逐渐变淡，核心记忆不变"
            className="graph-time glass-soft absolute bottom-4 left-1/2 z-10 flex w-80 max-w-[calc(100%-24px)] -translate-x-1/2 flex-col gap-1 rounded-2xl px-3 py-2"
          >
            <div className="flex items-center gap-2">
              <button
                type="button"
                aria-label={playing ? '暂停时间' : '播放时间'}
                title={playing ? '暂停时间' : '播放时间'}
                onClick={handleTogglePlaying}
                className="interactive flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs text-ink-secondary hover:text-ink"
              >
                {playing ? '❚❚' : '▶'}
              </button>
              <input
                type="range"
                min={0}
                max={SIM_MAX_DAYS}
                step={1}
                value={Math.round(simDays)}
                aria-label="模拟时间（天）"
                onChange={(event) => handleSimChange(Number(event.target.value))}
                className="min-w-0 flex-1 cursor-pointer accent-[var(--accent)]"
              />
              <span className="w-14 shrink-0 text-right text-[11px] tabular-nums text-ink-secondary">
                {simDays > 0 ? `+${Math.round(simDays)} 天` : '此刻'}
              </span>
              <button
                type="button"
                aria-label="重置时间"
                title="重置时间"
                onClick={handleResetSim}
                disabled={simDays === 0 && !playing}
                className="interactive flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs text-ink-tertiary hover:text-ink disabled:opacity-30"
              >
                ↺
              </button>
            </div>
            {simReadout !== null && (
              <p className="flex items-center justify-between text-[11px] text-ink-tertiary">
                <span>细节记忆平均还剩</span>
                <span className="tabular-nums text-accent">{simReadout}%</span>
              </p>
            )}
          </div>

          <div className="graph-navigation absolute bottom-4 right-4 flex flex-col gap-1.5">
            <button
              type="button"
              aria-label="适应视图"
              title="适应视图"
              onClick={() => canvasRef.current?.fit()}
              className="glass-field interactive flex h-8 w-8 items-center justify-center rounded-xl text-sm text-ink-secondary hover:text-ink"
            >
              ⤢
            </button>
            <button
              type="button"
              aria-label="放大"
              title="放大"
              onClick={() => canvasRef.current?.zoomIn()}
              className="glass-field interactive flex h-8 w-8 items-center justify-center rounded-xl text-sm text-ink-secondary hover:text-ink"
            >
              ＋
            </button>
            <button
              type="button"
              aria-label="缩小"
              title="缩小"
              onClick={() => canvasRef.current?.zoomOut()}
              className="glass-field interactive flex h-8 w-8 items-center justify-center rounded-xl text-sm text-ink-secondary hover:text-ink"
            >
              －
            </button>
          </div>

          {!dataset && pending && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <p className="glass-soft rounded-xl px-4 py-2 text-xs text-ink-secondary">
                正在构建记忆图谱…
              </p>
            </div>
          )}

          {dataset && dataset.stats.nodeCount === 0 && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center px-6">
              <div className="glass-soft max-w-sm rounded-2xl px-6 py-5 text-center text-sm text-ink-secondary">
                <p>还没有可展示的记忆。</p>
                <p className="mt-1 text-xs leading-5 text-ink-tertiary">
                  先在对话里积累记忆，或点击右上角「演示数据」查看 1000+ 节点的效果。
                </p>
              </div>
            </div>
          )}

          {dataset &&
            dataset.stats.nodeCount > 0 &&
            visibleNodeIds.size === 0 &&
            filterActive && (
              <div className="absolute inset-0 flex items-center justify-center px-6">
                <div className="glass-soft max-w-sm rounded-2xl px-6 py-5 text-center text-sm text-ink-secondary">
                  <p>没有符合筛选条件的记忆。</p>
                  <button
                    type="button"
                    onClick={() => setFilter(DEFAULT_GRAPH_FILTER)}
                    className="mt-2 text-xs text-accent underline"
                  >
                    清除筛选
                  </button>
                </div>
              </div>
            )}
        </div>

        {selectedNode && dataset && (
          <NodeDetailsPanel
            node={selectedNode}
            dataset={dataset}
            association={association}
            simDays={simDays}
            readOnly={demo}
            onClose={() => setSelectedId(null)}
            onSelect={setSelectedId}
            onFocus={handleFocus}
            onSave={handleSaveMemory}
            onUpdateRelations={handleUpdateRelations}
            onDelete={handleDelete}
          />
        )}
      </div>

      <AddMemoryDialog
        open={addOpen}
        scopes={dataset?.scopes ?? []}
        defaultScopeId={
          selectedNode?.scopeId ?? dataset?.scopes[0]?.id ?? null
        }
        onClose={() => setAddOpen(false)}
        onSubmit={handleAddMemory}
      />
    </div>
  )
}
