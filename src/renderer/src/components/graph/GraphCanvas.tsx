import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState
} from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import type {
  MemoryGraphEdge,
  MemoryGraphEdgeType,
  MemoryGraphNode
} from '@shared/memory-graph'
import type { GraphPoint, GraphPositions } from './layout'
import type { AssociationTrace } from './association'
import { ASSOCIATION_STEP_MS } from './association'
import { projectRetention } from '@shared/memory'
import { motionBlend, coastStep, wheelPixels } from './motion'
import { EDGE_COLOR, NODE_TYPE_LABEL, nodeColor, nodeRadius } from './style'
import {
  STAR_SEA,
  drawGlow,
  getBackdropLayer,
  paintBackdrop,
  withAlpha
} from './theme'

export interface GraphCanvasHandle {
  fit: () => void
  zoomIn: () => void
  zoomOut: () => void
  focusNode: (nodeId: string) => void
}

export interface GraphCanvasProps {
  nodes: MemoryGraphNode[]
  edges: MemoryGraphEdge[]
  positions: GraphPositions
  visibleNodeIds: Set<string>
  visibleEdgeIds: Set<string>
  matchedIds: Set<string>
  selectedId: string | null
  /** 联想逐跳点亮结果，null 表示没有锁定锚点 */
  pulse: AssociationTrace | null
  /** 时间流速模拟：向后推演的天数，0 表示此刻 */
  simDays: number
  /** 数据或布局切换标识，变化时自动适应视图 */
  dataKey: string
  onSelect: (node: MemoryGraphNode | null) => void
  onNodeMove: (nodeId: string, x: number, y: number, z: number) => void
  onBackgroundClick: () => void
}

interface Transform {
  x: number
  y: number
  k: number
}

/** 相机：yaw 绕 Y 轴、pitch 绕 X 轴，配合透视距离得到 3D 视图 */
interface Camera {
  yaw: number
  pitch: number
}

/** 透视投影结果：平面坐标仍与布局同量纲，可继续走 {x, y, k} 的屏幕映射 */
interface Projected {
  x: number
  y: number
  /** 相机空间深度，越大越远，用于绘制排序与拾取 */
  depth: number
  /** 透视缩放，近处 > 1、远处 < 1 */
  scale: number
}

/** 场景包围球：旋转不变，fit 时用它而不是轴对齐包围盒 */
interface SceneBounds {
  center: GraphPoint
  radius: number
}

const TAU = Math.PI * 2

/** 透视距离下限：太小会让近处节点畸形放大 */
const SCENE_MIN_DISTANCE = 900
/** 透视距离 = 场景半径 × 该比例，越大越接近正交投影 */
const SCENE_DISTANCE_RATIO = 2.6
/** 俯仰上限，避免越过极点后画面翻转 */
const MAX_PITCH = 1.25
const DEFAULT_CAMERA: Camera = { yaw: 0.42, pitch: 0.2 }

/**
 * 透视投影：绕 Y 轴 yaw → 绕 X 轴 pitch → 除以深度。
 * 布局铺在 XY 平面上、z 作为厚度，pitch=0 时 Z 轴不可见，正好压平厚度。
 */
function makeProjector(
  camera: Camera,
  distance: number
): (point: GraphPoint) => Projected {
  const cy = Math.cos(camera.yaw)
  const sy = Math.sin(camera.yaw)
  const cp = Math.cos(camera.pitch)
  const sp = Math.sin(camera.pitch)
  const floor = distance * 0.2
  return (point: GraphPoint): Projected => {
    const z = Number.isFinite(point.z) ? (point.z as number) : 0
    const x1 = point.x * cy + z * sy
    const z1 = -point.x * sy + z * cy
    const y2 = point.y * cp - z1 * sp
    const z2 = point.y * sp + z1 * cp
    const depth = distance + z2
    const scale = distance / Math.max(depth, floor)
    return { x: x1 * scale, y: y2 * scale, depth, scale }
  }
}

function cameraDistanceOf(scene: SceneBounds): number {
  return Math.max(SCENE_MIN_DISTANCE, scene.radius * SCENE_DISTANCE_RATIO)
}

const CANVAS_FONT =
  '"Segoe UI", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif'

const EDGE_DASH: Record<MemoryGraphEdgeType, number[]> = {
  hierarchy: [],
  derived: [],
  timeline: [5, 4],
  relation: [],
  mention: [2, 3]
}

const EDGE_WIDTH: Record<MemoryGraphEdgeType, number> = {
  hierarchy: 0.75,
  derived: 1.3,
  timeline: 1.1,
  relation: 1.3,
  mention: 0.8
}

const MIN_SCALE = 0.06
const MAX_SCALE = 3.2

/** 点亮完成后，呼吸光晕与流光再持续多久（毫秒），播完即停避免常驻动画 */
const PULSE_ANIM_MS = 1500
/** 流光沿边移动一周的时长 */
const PULSE_FLOW_MS = 1500
/** 超过这个连线数就不再画流光，保证大图仍然是批量描边 */
const PULSE_FLOW_MAX_EDGES = 400

/** 光晕离屏层的设备像素上限，避免大窗口高 DPR 下占用过多内存 */
const GLOW_LAYER_MAX_PIXELS = 4_000_000
/** 光晕层四周额外缓存的视口比例，决定平移多远才需要重绘一次光晕 */
const GLOW_PAD_RATIO = 0.35

/** 影响光晕像素的所有输入；引用不变即说明这一帧的光晕与上一帧完全一致 */
interface GlowInputs {
  nodes: MemoryGraphNode[]
  positions: GraphPositions
  visibleNodeIds: Set<string>
  matchedIds: Set<string>
  emphasisId: string | null
  pulse: AssociationTrace | null
  pulseAnimating: boolean
  simDays: number
  dataKey: string
  overridesVersion: number
  k: number
  yaw: number
  pitch: number
  distance: number
  width: number
  height: number
  dpr: number
}

function sameGlowInputs(a: GlowInputs, b: GlowInputs): boolean {
  return (
    a.nodes === b.nodes &&
    a.positions === b.positions &&
    a.visibleNodeIds === b.visibleNodeIds &&
    a.matchedIds === b.matchedIds &&
    a.emphasisId === b.emphasisId &&
    a.pulse === b.pulse &&
    a.pulseAnimating === b.pulseAnimating &&
    a.simDays === b.simDays &&
    a.dataKey === b.dataKey &&
    a.overridesVersion === b.overridesVersion &&
    a.k === b.k &&
    a.yaw === b.yaw &&
    a.pitch === b.pitch &&
    a.distance === b.distance &&
    a.width === b.width &&
    a.height === b.height &&
    a.dpr === b.dpr
  )
}

interface GlowLayer {
  canvas: HTMLCanvasElement
  ctx: CanvasRenderingContext2D
}

interface GlowLayerCache {
  inputs: GlowInputs
  tx: number
  ty: number
  pad: number
  cssWidth: number
  cssHeight: number
  layer: GlowLayer
}

/**
 * 光晕层按 CSS 尺寸 × DPR 分配；超大窗口时按像素上限降低分辨率（光晕是柔和渐变，看不出差别）。
 */
function ensureGlowLayer(
  existing: GlowLayer | null,
  cssWidth: number,
  cssHeight: number,
  dpr: number
): GlowLayer | null {
  const canvas = existing?.canvas ?? document.createElement('canvas')
  const pixelRatio = Math.min(
    dpr,
    Math.sqrt(GLOW_LAYER_MAX_PIXELS / (cssWidth * cssHeight))
  )
  const deviceWidth = Math.max(1, Math.round(cssWidth * pixelRatio))
  const deviceHeight = Math.max(1, Math.round(cssHeight * pixelRatio))
  // 只在尺寸变化时重设，避免每帧重新分配并清空画布
  if (canvas.width !== deviceWidth) canvas.width = deviceWidth
  if (canvas.height !== deviceHeight) canvas.height = deviceHeight
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  return { canvas, ctx }
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

/**
 * 时间流速模拟下节点的视觉保留比例（1 = 未衰减）。
 * 核心记忆不衰减；细节记忆按半衰期把当前保留度投影到未来，再取相对比例。
 */
function simulatedRetention(node: MemoryGraphNode, simDays: number): number {
  if (!(simDays > 0) || node.type !== 'memory' || node.kind === 'core') return 1
  const base = node.detailRetention
  if (typeof base !== 'number' || base <= 0) return 1
  return Math.min(1, projectRetention(base, simDays) / base)
}

/** 变换矩阵必须可逆：非有限值或缩放为 0 时任何点都算不到屏幕内 */
function isValidTransform(transform: Transform): boolean {
  return (
    Number.isFinite(transform.x) &&
    Number.isFinite(transform.y) &&
    Number.isFinite(transform.k) &&
    transform.k > 0
  )
}

function clipText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string {
  if (ctx.measureText(text).width <= maxWidth) return text
  let value = text
  while (value.length > 1 && ctx.measureText(`${value}…`).width > maxWidth) {
    value = value.slice(0, -1)
  }
  return `${value}…`
}

function traceNodeShape(
  ctx: CanvasRenderingContext2D,
  node: MemoryGraphNode,
  x: number,
  y: number,
  radius: number
): void {
  ctx.beginPath()
  if (node.type === 'episode') {
    ctx.moveTo(x, y - radius)
    ctx.lineTo(x + radius, y)
    ctx.lineTo(x, y + radius)
    ctx.lineTo(x - radius, y)
    ctx.closePath()
    return
  }
  if (node.type === 'entity') {
    ctx.roundRect(x - radius, y - radius, radius * 2, radius * 2, Math.max(1.5, radius * 0.35))
    return
  }
  ctx.arc(x, y, radius, 0, TAU)
}

function tooltipText(node: MemoryGraphNode): { title: string; body: string; meta: string } {
  const title = `${NODE_TYPE_LABEL[node.type]} · ${node.label}`
  let body = ''
  if (node.type === 'memory') body = node.content ?? node.label
  else if (node.type === 'episode') body = node.content ?? '会话时间线'
  else if (node.type === 'entity') body = node.content ?? node.label
  else body = `${node.count} 条记忆`

  const metaParts: string[] = []
  if (node.type === 'memory') {
    metaParts.push(node.kind === 'core' ? '核心' : '细节')
    if (!node.enabled) metaParts.push('已停用')
    if (node.sensitivity) metaParts.push('敏感')
  }
  if (node.conversationTitle) metaParts.push(node.conversationTitle)
  if (node.personaName) metaParts.push(node.personaName)
  if (node.type === 'entity') metaParts.push(`出现 ${node.count} 次`)
  return { title, body, meta: metaParts.join(' · ') }
}

/**
 * Canvas 记忆图谱渲染器：
 * - 所有节点/连线在单个 Canvas 上批量绘制，配合视口裁剪与标签 LOD 支撑 1000+ 节点
 * - 世界坐标 → 屏幕坐标的仿射变换由 {x, y, k} 描述，滚轮围绕指针缩放、拖拽平移
 * - 拖拽节点只改本地覆盖位置，抬手时通知上层写回，避免拖拽期间频繁 React 重渲染
 */
export const GraphCanvas = forwardRef<GraphCanvasHandle, GraphCanvasProps>(
  function GraphCanvas(props, ref) {
    const {
      nodes,
      edges,
      positions,
      visibleNodeIds,
      visibleEdgeIds,
      matchedIds,
      selectedId,
      pulse,
      simDays,
      dataKey,
      onSelect,
      onNodeMove,
      onBackgroundClick
    } = props

    // 锚点变化时重新计时，联想从第 0 跳开始向外扩散
    const pulseAnchorRef = useRef<string | null>(null)
    const pulseStartedAtRef = useRef(0)
    if (pulseAnchorRef.current !== (pulse?.anchorId ?? null)) {
      pulseAnchorRef.current = pulse?.anchorId ?? null
      pulseStartedAtRef.current = performance.now()
    }

    const containerRef = useRef<HTMLDivElement | null>(null)
    const canvasRef = useRef<HTMLCanvasElement | null>(null)
    const transformRef = useRef<Transform>({ x: 0, y: 0, k: 1 })
    const sizeRef = useRef({ width: 0, height: 0, dpr: 1 })
    /** 容器尺寸的可渲染快照；ResizeObserver 只写 ref 不会触发 React 更新，自动适应需要它作为依赖 */
    const [viewport, setViewport] = useState({ width: 0, height: 0 })
    const frameRef = useRef(0)
    /** draw 自引用（点亮动画逐帧重绘），避免 useCallback 循环推断 */
    const drawRef = useRef<() => void>(() => {})
    const fittedKeyRef = useRef<string | null>(null)
    const animationRef = useRef(0)
    const reducedMotionRef = useRef(false)
    const motionRef = useRef<{
      transform: Transform
      camera: Camera
      kind: 'rotate' | 'pan' | 'zoom'
      vx: number
      vy: number
      lastX: number
      lastY: number
      sampledAt: number
    } | null>(null)
    const fitRef = useRef<((animate?: boolean) => void) | null>(null)
    const recoveryRef = useRef<{ key: string; attempts: number }>({
      key: '',
      attempts: 0
    })
    const overridesRef = useRef<Map<string, GraphPoint>>(new Map())
    const hoverRef = useRef<{ id: string; sx: number; sy: number } | null>(null)
    /** 相机姿态由拖拽背景改变，只写 ref 不触发 React 更新 */
    const cameraRef = useRef<Camera>({ ...DEFAULT_CAMERA })
    const dragRef = useRef<{
      id: string
      startX: number
      startY: number
      /** 起拖时的世界坐标，拖拽增量在此基础上累加 */
      origin: GraphPoint
      /** 起拖时的「屏幕像素 / 世界单位」比例，含透视缩放 */
      screenScale: number
      moved: boolean
    } | null>(null)
    const panRef = useRef<{
      startX: number
      startY: number
      originX: number
      originY: number
      moved: boolean
    } | null>(null)
    const rotateRef = useRef<{
      startX: number
      startY: number
      yaw: number
      pitch: number
      moved: boolean
    } | null>(null)

    /** 光晕离屏层与其缓存签名：场景不变时平移只做一次 lighter 贴图 */
    const glowLayerRef = useRef<GlowLayer | null>(null)
    const glowCacheRef = useRef<GlowLayerCache | null>(null)
    const glowLastInputsRef = useRef<GlowInputs | null>(null)
    /** 本地拖拽覆盖的修改次数，让光晕层知道节点被临时挪过 */
    const overridesVersionRef = useRef(0)

    const nodeById = useMemo(
      () => new Map(nodes.map((node) => [node.id, node])),
      [nodes]
    )

    const stateRef = useRef({
      nodes,
      edges,
      nodeById,
      positions,
      visibleNodeIds,
      visibleEdgeIds,
      matchedIds,
      selectedId,
      pulse,
      simDays,
      dataKey
    })
    stateRef.current = {
      nodes,
      edges,
      nodeById,
      positions,
      visibleNodeIds,
      visibleEdgeIds,
      matchedIds,
      selectedId,
      pulse,
      simDays,
      dataKey
    }

    // 场景包围球：半径取包围盒对角线的一半，旋转时不变，fit 才不会随视角抖动
    const scene = useMemo((): SceneBounds => {
      let minX = Number.POSITIVE_INFINITY
      let minY = Number.POSITIVE_INFINITY
      let minZ = Number.POSITIVE_INFINITY
      let maxX = Number.NEGATIVE_INFINITY
      let maxY = Number.NEGATIVE_INFINITY
      let maxZ = Number.NEGATIVE_INFINITY
      let count = 0
      for (const node of nodes) {
        if (!visibleNodeIds.has(node.id)) continue
        const point = positions.get(node.id)
        // 含非有限坐标的节点会污染包围盒，导致缩放比变成 NaN
        if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) continue
        const z = Number.isFinite(point.z) ? (point.z as number) : 0
        const radius = nodeRadius(node)
        minX = Math.min(minX, point.x - radius)
        maxX = Math.max(maxX, point.x + radius)
        minY = Math.min(minY, point.y - radius)
        maxY = Math.max(maxY, point.y + radius)
        minZ = Math.min(minZ, z - radius)
        maxZ = Math.max(maxZ, z + radius)
        count += 1
      }
      if (count === 0) return { center: { x: 0, y: 0, z: 0 }, radius: 1 }
      return {
        center: {
          x: (minX + maxX) / 2,
          y: (minY + maxY) / 2,
          z: (minZ + maxZ) / 2
        },
        radius: Math.max(
          1,
          Math.hypot((maxX - minX) / 2, (maxY - minY) / 2, (maxZ - minZ) / 2)
        )
      }
    }, [nodes, visibleNodeIds, positions])

    const sceneRef = useRef(scene)
    sceneRef.current = scene

    const draw = useCallback(() => {
      frameRef.current = 0
      const canvas = canvasRef.current
      const ctx = canvas?.getContext('2d')
      if (!canvas || !ctx) return
      const { width, height, dpr } = sizeRef.current
      if (width === 0 || height === 0) return

      const state = stateRef.current
      const moving = motionRef.current !== null || dragRef.current !== null

      // 变换矩阵失效（NaN / 缩放为 0）会让所有节点都落在视口外，表现为整屏空白
      if (!isValidTransform(transformRef.current)) {
        transformRef.current = { x: 0, y: 0, k: 1 }
        fittedKeyRef.current = null
        fitRef.current?.(false)
      }

      const transform = transformRef.current
      const { k } = transform
      const camera = cameraRef.current
      const distance = cameraDistanceOf(sceneRef.current)

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      // 星海底图：离屏一次绘制，这里只做视差 drawImage
      paintBackdrop(
        ctx,
        getBackdropLayer(width, height, dpr),
        width,
        height,
        transform.x * 0.05,
        transform.y * 0.05
      )

      // 每帧一张投影缓存，节点/连线/标签共用同一次透视计算
      const projector = makeProjector(camera, distance)
      const projectedCache = new Map<string, Projected>()
      const posOf = (id: string): Projected | undefined => {
        const cached = projectedCache.get(id)
        if (cached) return cached
        const point = overridesRef.current.get(id) ?? state.positions.get(id)
        if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
          return undefined
        }
        const next = projector(point)
        projectedCache.set(id, next)
        return next
      }

      const viewLeft = -transform.x / k - 80
      const viewTop = -transform.y / k - 80
      const viewRight = (width - transform.x) / k + 80
      const viewBottom = (height - transform.y) / k + 80
      const inView = (point: Projected, radius = 0): boolean =>
        point.x + radius >= viewLeft &&
        point.x - radius <= viewRight &&
        point.y + radius >= viewTop &&
        point.y - radius <= viewBottom

      const hover = hoverRef.current
      const emphasisId = dragRef.current?.id ?? selectedId ?? hover?.id ?? null
      const emphasisNeighbors = new Set<string>()
      if (emphasisId) {
        for (const edge of state.edges) {
          if (edge.source === emphasisId) emphasisNeighbors.add(edge.target)
          else if (edge.target === emphasisId) emphasisNeighbors.add(edge.source)
        }
      }
      const queryActive = state.matchedIds.size > 0
      const pulse = state.pulse
      const now = performance.now()
      const pulseElapsed = pulse ? now - pulseStartedAtRef.current : 0
      const pulsePhase = pulseElapsed / ASSOCIATION_STEP_MS
      const pulseAnimating = pulse !== null && pulseElapsed < PULSE_ANIM_MS
      // 第 h 跳在第 h-1 → h 个时间单位内淡入；0 是锚点，立即可见
      const hopReveal = (hop: number): number =>
        hop <= 0 ? 1 : clamp(pulsePhase - hop + 1, 0, 1)
      // 联想锁定时以逐跳点亮为主，hover/选中的一跳高亮让位
      const emphasisActive = emphasisId !== null && pulse === null

      // 时间流速模拟：先算好每条记忆的保留比例，节点、标签、连线共用
      const simRatioById = new Map<string, number>()
      if (state.simDays > 0) {
        for (const node of state.nodes) {
          if (node.type !== 'memory') continue
          simRatioById.set(node.id, simulatedRetention(node, state.simDays))
        }
      }

      // ---------- 连线（按 类型 × 透明度 分桶批量描边） ----------
      ctx.lineCap = 'round'
      const edgeBatches = new Map<
        string,
        {
          color: string
          width: number
          dash: number[]
          alpha: number
          coords: number[]
        }
      >()
      // 流光按跳数分桶，每桶一次 stroke，避免上千条边逐条描边
      const flowBatches = new Map<number, number[]>()
      const flowAllowed = pulse !== null && pulseAnimating
      for (const edge of state.edges) {
        if (!state.visibleEdgeIds.has(edge.id)) continue
        const hop = pulse ? pulse.edgeHops.get(edge.id) : undefined
        const revealed = hop === undefined ? 0 : hopReveal(hop)
        const lit = pulse !== null && hop !== undefined && revealed > 0.02
        if (!lit && edge.type === 'hierarchy' && k < 0.42) {
          const target = state.nodeById.get(edge.target)
          if (target?.type === 'memory') continue
        }
        const a = posOf(edge.source)
        const b = posOf(edge.target)
        if (!a || !b) continue
        if (!inView(a) && !inView(b)) continue

        let color: string
        let width: number
        let dash: number[]
        let alpha: number
        if (pulse) {
          if (lit) {
            // 被想起的关系：换成星海高亮色，越靠近锚点越亮越粗
            color = STAR_SEA.accent
            width = Math.max(0.9, EDGE_WIDTH[edge.type] + 1.2 - hop! * 0.42)
            dash = []
            alpha = (1 - Math.min(0.7, hop! * 0.22)) * (0.25 + 0.75 * revealed)
          } else {
            color = EDGE_COLOR[edge.type]
            width = EDGE_WIDTH[edge.type]
            dash = EDGE_DASH[edge.type]
            alpha = 0.08
          }
        } else {
          const emphasized =
            emphasisActive &&
            (edge.source === emphasisId || edge.target === emphasisId)
          // 缩得很远时上千条连线会糊成一张网，压暗后让节点光点重新浮出来
          const zoomFade = k < 0.34 ? 0.5 : 1
          alpha = emphasized
            ? 1
            : (emphasisActive ? 0.16 : queryActive ? 0.5 : 1) * zoomFade
          // 远景时衍生/时间线/提及边会织成一团毛线，只留骨架边
          if (!emphasized && k < 0.5 && edge.type !== 'hierarchy') alpha *= 0.45
          color = emphasized ? STAR_SEA.accent : EDGE_COLOR[edge.type]
          width = emphasized ? 1.9 : EDGE_WIDTH[edge.type]
          dash = emphasized ? [] : EDGE_DASH[edge.type]
          // 时间流速模拟：两端都是褪色的细节记忆，连线跟着一起淡下去
          if (state.simDays > 0 && !emphasized) {
            const sourceRatio = simRatioById.get(edge.source) ?? 1
            const targetRatio = simRatioById.get(edge.target) ?? 1
            alpha *= 0.35 + 0.65 * ((sourceRatio + targetRatio) / 2)
          }
        }

        // 透明度与线宽量化后再分桶，否则点亮动画期间每帧都会退化成逐条描边
        const batchAlpha = Math.round(alpha * 20) / 20
        const batchWidth = Math.round(width * 4) / 4
        const key = `${color}|${batchWidth}|${dash.join(',')}|${batchAlpha}`
        let batch = edgeBatches.get(key)
        if (!batch) {
          batch = { color, width: batchWidth, dash, alpha: batchAlpha, coords: [] }
          edgeBatches.set(key, batch)
        }
        const ax = a.x * k + transform.x
        const ay = a.y * k + transform.y
        const bx = b.x * k + transform.x
        const by = b.y * k + transform.y
        batch.coords.push(ax, ay, bx, by)

        if (flowAllowed && lit && hop! <= 2) {
          // 流光只跑最近两跳：大规模联想时更远的边太多，光点会糊成一片
          const bucket = flowBatches.get(hop!)
          if (!bucket) flowBatches.set(hop!, [ax, ay, bx, by])
          else if (bucket.length < PULSE_FLOW_MAX_EDGES * 4)
            bucket.push(ax, ay, bx, by)
        }
      }
      for (const batch of edgeBatches.values()) {
        if (batch.coords.length === 0) continue
        ctx.globalAlpha = batch.alpha
        ctx.strokeStyle = batch.color
        ctx.lineWidth = batch.width
        ctx.setLineDash(batch.dash)
        ctx.beginPath()
        for (let index = 0; index < batch.coords.length; index += 4) {
          ctx.moveTo(batch.coords[index], batch.coords[index + 1])
          ctx.lineTo(batch.coords[index + 2], batch.coords[index + 3])
        }
        ctx.stroke()
      }
      ctx.setLineDash([])
      ctx.globalAlpha = 1

      // ---------- 流光：点亮后的关系上有一小段光在向远处跑 ----------
      if (flowBatches.size > 0) {
        const flowTime = (now % PULSE_FLOW_MS) / PULSE_FLOW_MS
        ctx.save()
        ctx.globalCompositeOperation = 'lighter'
        ctx.lineCap = 'round'
        // 接近白色的光芯，压在青色连线上才看得出「有东西在跑」
        ctx.strokeStyle = 'rgba(255,252,247,0.96)'
        ctx.lineWidth = 2.3
        for (const [hop, coords] of flowBatches) {
          ctx.beginPath()
          for (let index = 0; index < coords.length; index += 4) {
            const x1 = coords[index]
            const y1 = coords[index + 1]
            const x2 = coords[index + 2]
            const y2 = coords[index + 3]
            // 每条边的相位错开，避免所有光点整齐划一地跳
            const head = (flowTime + hop * 0.23 + (index / 4) * 0.017) % 1
            const tail = Math.max(0, head - 0.18)
            ctx.moveTo(x1 + (x2 - x1) * tail, y1 + (y2 - y1) * tail)
            ctx.lineTo(x1 + (x2 - x1) * head, y1 + (y2 - y1) * head)
          }
          ctx.globalAlpha = 0.9 * (1 - hop * 0.16)
          ctx.stroke()
        }
        ctx.restore()
      }

      // ---------- 光晕 ----------
      // 逐节点 lighter 光晕在 1000+ 节点时是合成瓶颈（单帧上千次 drawImage）。
      // 场景不变（仅平移）时把光晕画进离屏层，之后每帧只贴一次；缩放/数据/筛选变化时退回直绘。
      const paintGlows = (
        target: CanvasRenderingContext2D,
        originX: number,
        originY: number,
        worldMargin = 0
      ): void => {
        // 画进带 padding 的光晕层时要把裁剪范围一起放大，否则平移后新露出的区域没有光晕
        const left = viewLeft - worldMargin
        const right = viewRight + worldMargin
        const top = viewTop - worldMargin
        const bottom = viewBottom + worldMargin
        target.save()
        target.globalAlpha = 1
        target.globalCompositeOperation = 'lighter'
        for (const node of state.nodes) {
          if (!state.visibleNodeIds.has(node.id)) continue
          if (moving && node.type !== 'domain' && node.id !== state.selectedId) continue

          const point = posOf(node.id)
          if (!point) continue
          const simRetention = simRatioById.get(node.id) ?? 1
          const radius = nodeRadius(node) * (0.58 + 0.42 * simRetention)
          // 透视下近处节点会被放大，裁剪范围也要按投影缩放放宽
          const worldRadius = radius * point.scale
          if (
            point.x + worldRadius < left ||
            point.x - worldRadius > right ||
            point.y + worldRadius < top ||
            point.y - worldRadius > bottom
          ) {
            continue
          }
          const screenRadius = Math.max(node.type === 'memory' ? 1.8 : 2.2, radius * k * point.scale)
          const isCore = node.type === 'memory' && node.kind === 'core'
          const glowScale =
            node.type === 'domain' ? 3.4 : isCore ? 3.8 : node.type === 'memory' ? 3 : 2.6
          const glowRadius = screenRadius * glowScale
          if (k <= 0.1 || glowRadius < 4) continue

          const dimmedByQuery = queryActive && !state.matchedIds.has(node.id)
          const dimmedByFocus =
            emphasisActive &&
            node.id !== emphasisId &&
            !emphasisNeighbors.has(node.id)
          const hop = pulse ? pulse.hops.get(node.id) : undefined
          const revealed = hop === undefined ? 0 : hopReveal(hop)
          const pulseLit = pulse !== null && hop !== undefined && revealed > 0.02
          const glowing = pulse ? pulseLit : !(dimmedByQuery || dimmedByFocus)
          if (!glowing) continue

          // 光晕沿用节点本身的压暗系数（与逐节点直绘时的 globalAlpha 叠加一致）
          const alpha = pulse
            ? pulseLit
              ? revealed * (1 - Math.min(0.55, hop! * 0.15))
              : 0.12
            : dimmedByQuery
              ? 0.16
              : dimmedByFocus
                ? 0.3
                : 1
          drawGlow(
            target,
            point.x * k + transform.x - originX,
            point.y * k + transform.y - originY,
            glowRadius,
            nodeColor(node),
            alpha *
              (0.4 + 0.6 * simRetention) *
              (node.type === 'domain' ? 0.5 : isCore ? 0.46 : 0.3) *
              (0.35 + 0.65 * simRetention)
          )
        }
        target.restore()
      }

      const glowInputs: GlowInputs = {
        nodes: state.nodes,
        positions: state.positions,
        visibleNodeIds: state.visibleNodeIds,
        matchedIds: state.matchedIds,
        emphasisId,
        pulse,
        pulseAnimating,
        simDays: state.simDays,
        dataKey: state.dataKey,
        overridesVersion: overridesVersionRef.current,
        k,
        yaw: camera.yaw,
        pitch: camera.pitch,
        distance,
        width,
        height,
        dpr
      }
      const previousGlowInputs = glowLastInputsRef.current
      glowLastInputsRef.current = glowInputs
      // 只有与上一帧完全一致时才有必要建层：力导向/缩放期间每帧都在变，直绘反而更省
      const glowStable =
        previousGlowInputs !== null && sameGlowInputs(previousGlowInputs, glowInputs)

      const reuseCache = glowCacheRef.current
      const cacheMatches =
        reuseCache !== null &&
        sameGlowInputs(reuseCache.inputs, glowInputs) &&
        Math.abs(transform.x - reuseCache.tx) <= reuseCache.pad &&
        Math.abs(transform.y - reuseCache.ty) <= reuseCache.pad

      if (cacheMatches) {
        // 平移：光晕层只随 transform 平移，直接 lighter 贴一次（只取视口对应的那块，避免整层重采样）
        const layerScaleX = reuseCache.layer.canvas.width / reuseCache.cssWidth
        const layerScaleY = reuseCache.layer.canvas.height / reuseCache.cssHeight
        const sourceX = (transform.x - (reuseCache.tx - reuseCache.pad)) * layerScaleX
        const sourceY = (transform.y - (reuseCache.ty - reuseCache.pad)) * layerScaleY
        ctx.save()
        ctx.globalAlpha = 1
        ctx.globalCompositeOperation = 'lighter'
        ctx.drawImage(
          reuseCache.layer.canvas,
          sourceX,
          sourceY,
          width * layerScaleX,
          height * layerScaleY,
          0,
          0,
          width,
          height
        )
        ctx.restore()
      } else if (glowStable) {
        const pad = Math.max(24, Math.round(Math.min(width, height) * GLOW_PAD_RATIO))
        const cssWidth = width + pad * 2
        const cssHeight = height + pad * 2
        const layer = ensureGlowLayer(glowLayerRef.current, cssWidth, cssHeight, dpr)
        if (layer) {
          glowLayerRef.current = layer
          const layerCtx = layer.ctx
          // 设备像素与 CSS 像素的换算按实际画布尺寸取，尺寸被上限压低时也不失真
          const scaleX = layer.canvas.width / cssWidth
          const scaleY = layer.canvas.height / cssHeight
          layerCtx.setTransform(1, 0, 0, 1, 0, 0)
          layerCtx.globalAlpha = 1
          layerCtx.globalCompositeOperation = 'source-over'
          layerCtx.clearRect(0, 0, layer.canvas.width, layer.canvas.height)
          layerCtx.setTransform(scaleX, 0, 0, scaleY, 0, 0)
          // 层原点对应屏幕坐标 (tx - pad, ty - pad)，裁剪范围也外扩 pad / k 世界单位
          paintGlows(layerCtx, transform.x - pad, transform.y - pad, pad / k)
          glowCacheRef.current = {
            inputs: glowInputs,
            tx: transform.x,
            ty: transform.y,
            pad,
            cssWidth,
            cssHeight,
            layer
          }
          ctx.save()
          ctx.globalAlpha = 1
          ctx.globalCompositeOperation = 'lighter'
          ctx.drawImage(
            layer.canvas,
            transform.x - pad,
            transform.y - pad,
            cssWidth,
            cssHeight
          )
          ctx.restore()
        }
      } else {
        glowCacheRef.current = null
        paintGlows(ctx, 0, 0)
      }
      ctx.globalAlpha = 1

      // ---------- 节点 ----------
      interface DrawableNode {
        node: MemoryGraphNode
        point: Projected
        radius: number
        retention: number
      }
      const drawables: DrawableNode[] = []
      for (const node of state.nodes) {
        if (!state.visibleNodeIds.has(node.id)) continue

        if ((node.type === 'episode' || node.type === 'entity') && k < 0.17) continue
        const point = posOf(node.id)
        if (!point) continue
        // 时间流速模拟：细节记忆随时间缩水、变暗
        const simRetention = simRatioById.get(node.id) ?? 1
        const radius = nodeRadius(node) * (0.58 + 0.42 * simRetention)
        if (!inView(point, radius * point.scale)) continue
        drawables.push({ node, point, radius, retention: simRetention })
      }
      // 透视下按深度从远到近绘制，近处的节点自然盖住远处的，才有前后层次
      drawables.sort((a, b) => b.point.depth - a.point.depth)
      const drawnNodes = drawables.length
      for (const item of drawables) {
        const { node, point, radius } = item
        const simRetention = item.retention

        const sx = point.x * k + transform.x
        const sy = point.y * k + transform.y
        const screenRadius = Math.max(node.type === 'memory' ? 1.8 : 2.2, radius * k * point.scale)

        const dimmedByQuery = queryActive && !state.matchedIds.has(node.id)
        const dimmedByFocus =
          emphasisActive &&
          node.id !== emphasisId &&
          !emphasisNeighbors.has(node.id)
        // 联想锁定时只留被想起的节点，其余压成微光
        const hop = pulse ? pulse.hops.get(node.id) : undefined
        const revealed = hop === undefined ? 0 : hopReveal(hop)
        const pulseLit = pulse !== null && hop !== undefined && revealed > 0.02
        let alpha: number
        if (pulse) {
          alpha = pulseLit ? revealed * (1 - Math.min(0.55, hop! * 0.15)) : 0.12
        } else {
          alpha = dimmedByQuery ? 0.16 : dimmedByFocus ? 0.3 : 1
        }
        ctx.globalAlpha = alpha * (0.4 + 0.6 * simRetention)

        const color = nodeColor(node)
        const isCore = node.type === 'memory' && node.kind === 'core'

        if (node.type === 'domain') {
          const baseAlpha = ctx.globalAlpha
          ctx.beginPath()
          ctx.arc(sx, sy, screenRadius, 0, TAU)
          ctx.fillStyle = color
          ctx.globalAlpha = baseAlpha * 0.22
          ctx.fill()
          ctx.globalAlpha = baseAlpha
          ctx.strokeStyle = withAlpha(color, 0.95)
          ctx.lineWidth = Math.max(1, 1.6 * k)
          ctx.stroke()
          // 中心亮核
          ctx.beginPath()
          ctx.arc(sx, sy, Math.max(1.6, screenRadius * 0.34), 0, TAU)
          ctx.fillStyle = 'rgba(255,250,241,0.96)'
          ctx.fill()
        } else {
          traceNodeShape(ctx, node, sx, sy, screenRadius)
          if (node.type === 'memory' && !node.enabled) {
            ctx.globalAlpha *= 0.45
            ctx.fillStyle = 'rgba(126,112,94,0.32)'
            ctx.fill()
            ctx.strokeStyle = withAlpha(color, 0.7)
            ctx.lineWidth = 1.2
            ctx.stroke()
          } else {
            ctx.fillStyle = color
            ctx.fill()
            ctx.strokeStyle = 'rgba(255,252,247,0.92)'
            ctx.lineWidth = Math.max(0.8, Math.min(2, 1.1 * Math.sqrt(k)))
            ctx.stroke()
          }
          if (isCore) {
            ctx.beginPath()
            ctx.arc(sx, sy, Math.max(1.4, screenRadius + 1.8), 0, TAU)
            ctx.strokeStyle = withAlpha(STAR_SEA.accent, 0.85)
            ctx.lineWidth = 1.1
            ctx.stroke()
          }
        }

        if (node.type === 'memory' && node.sensitivity && k > 0.5) {
          ctx.beginPath()
          ctx.arc(sx, sy, Math.max(1, screenRadius * 0.35), 0, TAU)
          ctx.fillStyle = 'rgba(255,122,107,0.92)'
          ctx.fill()
        }

        if (selectedId === node.id) {
          ctx.beginPath()
          ctx.arc(sx, sy, screenRadius + 5, 0, TAU)
          ctx.strokeStyle = withAlpha(STAR_SEA.accent, 0.95)
          ctx.lineWidth = 2
          ctx.stroke()
          ctx.beginPath()
          ctx.arc(sx, sy, screenRadius + 9, 0, TAU)
          ctx.strokeStyle = withAlpha(STAR_SEA.accent, 0.3)
          ctx.lineWidth = 1
          ctx.stroke()
        }

        // 被想起的节点围着呼吸光晕，离锚点越远越弱
        if (pulseLit && pulseAnimating && hop! <= 2) {
          const breathe = 0.5 + 0.5 * Math.sin(now / 360 + hop! * 1.1)
          ctx.beginPath()
          ctx.arc(sx, sy, screenRadius + 3 + breathe * 2.6, 0, TAU)
          ctx.strokeStyle = withAlpha(
            STAR_SEA.accent,
            0.5 * breathe * (1 - hop! * 0.22)
          )
          ctx.lineWidth = 1.2
          ctx.stroke()
        }
      }
      ctx.globalAlpha = 1

      // ---------- 标签（LOD + 网格避让 + 深色描边） ----------
      ctx.textBaseline = 'middle'
      ctx.lineJoin = 'round'
      // 小图谱整体 fit 后缩放比很小，沿用大图的阈值会让标签全部消失
      const compact = state.visibleNodeIds.size <= 80
      // 1000+ 节点时只留骨架标签，否则上千条记忆会把画面糊成文字墙
      const heavy = state.visibleNodeIds.size > 500
      const CELL_WIDTH = 30
      const CELL_HEIGHT = 18
      const occupiedCells = new Set<string>()
      // 标签横跨多个网格，逐格占位，避免长标签左右互相压字
      const occupy = (left: number, y: number, w: number): boolean => {
        const row = Math.floor(y / CELL_HEIGHT)
        const firstCell = Math.floor(left / CELL_WIDTH)
        const lastCell = Math.floor((left + w) / CELL_WIDTH)
        for (let cell = firstCell; cell <= lastCell; cell += 1) {
          if (occupiedCells.has(`${cell}:${row}`)) return false
        }
        for (let cell = firstCell; cell <= lastCell; cell += 1) {
          occupiedCells.add(`${cell}:${row}`)
        }
        return true
      }
      let labelCount = 0
      const labelCap = heavy ? 140 : 320

      // 缩到很远时领域节点全挤在圆心，标签改为沿外圈环形排布并拉引线，否则会叠成一团
      let domainSumX = 0
      let domainSumY = 0
      let domainSumCount = 0
      if (heavy && k < 0.5) {
        for (const node of state.nodes) {
          if (node.type !== 'domain' || !state.visibleNodeIds.has(node.id)) continue
          const point = posOf(node.id)
          if (!point) continue
          domainSumX += point.x * k + transform.x
          domainSumY += point.y * k + transform.y
          domainSumCount += 1
        }
      }
      const ringCallout = domainSumCount > 0
      const ringCenterX = ringCallout ? domainSumX / domainSumCount : width / 2
      const ringCenterY = ringCallout ? domainSumY / domainSumCount : height / 2
      const ringRadius = Math.min(width, height) * 0.34

      // 联想态只留锚点的文字，其余节点用光点表示，避免长句在圆心叠成字墙
      // 分两轮：先占位领域/子类标签，再补细节标签，避免大量记忆把骨架标签挤掉
      for (let pass = 0; pass < 2; pass += 1) {
        for (const node of state.nodes) {
          const isAnchor = node.type === 'domain' || node.type === 'subcategory'
          if (pass === 0 ? !isAnchor : isAnchor) continue
          if (!state.visibleNodeIds.has(node.id)) continue
          const isEmphasisNode = emphasisId === node.id
          const hop = pulse ? pulse.hops.get(node.id) : undefined
          const hopVisible = hop !== undefined ? hopReveal(hop) : 0
          const pulseLabel =
            pulse !== null && node.id === pulse.anchorId && hopVisible > 0.3
          if (pulse && !isAnchor && !pulseLabel) continue
          const forced = isEmphasisNode || state.matchedIds.has(node.id) || pulseLabel
          if (heavy && !isAnchor && !forced) continue
          // 缩到远景时球体内部只留领域名，子类标签会挤成一小坨
          if (heavy && k < 0.5 && node.type !== 'domain' && !forced) continue
          if (!isAnchor && !compact && k < 0.6 && !forced) continue
          if (node.type === 'memory' && !compact && k < 0.78 && !forced) continue
          if (
            (node.type === 'episode' || node.type === 'entity') &&
            k < (compact ? 0.28 : 0.62) &&
            !forced
          ) {
            continue
          }
          if (labelCount > labelCap) break

          const point = posOf(node.id)
          if (!point || !inView(point)) continue

          const sx = point.x * k + transform.x
          const sy = point.y * k + transform.y
          const screenRadius = Math.max(1.1, nodeRadius(node) * k * point.scale)
          const offset = node.type === 'domain' ? screenRadius + 8 : screenRadius + 4

          ctx.font =
            node.type === 'domain'
              ? `600 12px ${CANVAS_FONT}`
              : `11px ${CANVAS_FONT}`
          const maxWidth = node.type === 'domain' ? 90 : node.type === 'memory' ? 150 : 120
          const text = clipText(ctx, node.label, maxWidth)
          const textWidth = ctx.measureText(text).width
          const onRing = ringCallout && node.type === 'domain' && !forced

          // 默认标签朝圆外排（左半边右对齐、右半边左对齐），否则整圈领域标签会挤在圆心
          let labelX = sx < width / 2 ? sx - offset : sx + offset
          let labelY = sy
          let align: CanvasTextAlign = sx < width / 2 ? 'right' : 'left'
          let labelLeft = align === 'right' ? labelX - textWidth : labelX
          if (onRing) {
            const angle = Math.atan2(sy - ringCenterY, sx - ringCenterX)
            const cos = Math.cos(angle)
            align = cos < -0.25 ? 'right' : cos > 0.25 ? 'left' : 'center'
            // 环上位置也可能撞在一起，换两个半径再试，尽量让领域名都露出来
            let placed = false
            for (const scale of [1, 0.86, 1.16]) {
              labelX = ringCenterX + cos * ringRadius * scale
              labelY = ringCenterY + Math.sin(angle) * ringRadius * scale
              labelLeft =
                align === 'right'
                  ? labelX - textWidth
                  : align === 'center'
                    ? labelX - textWidth / 2
                    : labelX
              if (occupy(labelLeft, labelY, textWidth)) {
                placed = true
                break
              }
            }
            if (!placed) continue
          } else if (
            !isEmphasisNode &&
            !state.matchedIds.has(node.id) &&
            node.id !== pulse?.anchorId &&
            !occupy(labelLeft, labelY, textWidth)
          ) {
            // 点亮节点不抢占已有标签的位置，否则密集区域会叠出字墙
            continue
          }

          const dimmedByQuery = queryActive && !state.matchedIds.has(node.id)
          const dimmedByFocus =
            emphasisActive &&
            node.id !== emphasisId &&
            !emphasisNeighbors.has(node.id)
          if (pulse) {
            // 骨架标签保留一点存在感，别让领域名彻底消失
            ctx.globalAlpha =
              hop === undefined
                ? node.type === 'domain'
                  ? 0.3
                  : node.type === 'subcategory'
                    ? 0.18
                    : 0.1
                : hopVisible * (hop! <= 2 ? 1 : 0.65)
          } else {
            ctx.globalAlpha = dimmedByQuery ? 0.12 : dimmedByFocus ? 0.2 : 1
          }
          // 时间流速模拟：衰减中的记忆，标签也跟着淡下去
          ctx.globalAlpha *= 0.45 + 0.55 * (simRatioById.get(node.id) ?? 1)

          if (onRing) {
            ctx.strokeStyle = 'rgba(112,91,70,0.22)'
            ctx.lineWidth = 1
            ctx.beginPath()
            ctx.moveTo(sx, sy)
            ctx.lineTo(labelX, labelY)
            ctx.stroke()
          }

          // 领域名压在光晕色块上容易糊，垫一层深色底牌
          if (node.type === 'domain') {
            const plateX =
              align === 'right'
                ? labelX - textWidth - 5
                : align === 'center'
                  ? labelX - textWidth / 2 - 5
                  : labelX - 5
            ctx.fillStyle = 'rgba(250,246,239,0.92)'
            ctx.beginPath()
            ctx.roundRect(plateX, labelY - 9, textWidth + 10, 18, 9)
            ctx.fill()
          }

          ctx.textAlign = align
          ctx.strokeStyle = STAR_SEA.labelHalo
          ctx.lineWidth = 3
          ctx.strokeText(text, labelX, labelY)
          ctx.fillStyle =
            node.type === 'memory' ? STAR_SEA.label : STAR_SEA.labelStrong
          ctx.fillText(text, labelX, labelY)
          labelCount += 1
        }
      }
      ctx.textAlign = 'left'
      ctx.globalAlpha = 1

      // ---------- 人格名（多人格分簇时标在每簇记忆的重心） ----------
      if (k >= 0.16) {
        const clustersByName = new Map<
          string,
          { sumX: number; sumY: number; count: number; name: string }
        >()
        for (const node of state.nodes) {
          if (node.type !== 'memory' || !state.visibleNodeIds.has(node.id)) continue
          const point = posOf(node.id)
          if (!point) continue
          const key = node.personaId ?? 'none'
          const entry = clustersByName.get(key) ?? {
            sumX: 0,
            sumY: 0,
            count: 0,
            name: node.personaName ?? '未绑定人格'
          }
          entry.sumX += point.x * k + transform.x
          entry.sumY += point.y * k + transform.y
          entry.count += 1
          clustersByName.set(key, entry)
        }
        if (clustersByName.size > 1) {
          ctx.save()
          ctx.font = `600 13px ${CANVAS_FONT}`
          ctx.textAlign = 'center'
          ctx.lineWidth = 3
          for (const entry of clustersByName.values()) {
            if (entry.count === 0) continue
            const label = `${entry.name} · ${entry.count}`
            const cx = entry.sumX / entry.count
            const cy = entry.sumY / entry.count
            ctx.globalAlpha = 0.62
            ctx.strokeStyle = STAR_SEA.labelHalo
            ctx.strokeText(label, cx, cy)
            ctx.globalAlpha = 0.72
            ctx.fillStyle = STAR_SEA.labelStrong
            ctx.fillText(label, cx, cy)
          }
          ctx.restore()
        }
      }
      ctx.globalAlpha = 1

      // ---------- 悬停提示 ----------
      if (hover && !dragRef.current) {
        const node = state.nodeById.get(hover.id)
        if (node && state.visibleNodeIds.has(node.id)) {
          drawTooltip(ctx, node, hover.sx, hover.sy, width, height)
        }
      }

      // 有可见节点却一个都画不出来：说明视野跑到了内容之外，按 dataKey 限次自动复位
      if (
        drawnNodes === 0 &&
        state.visibleNodeIds.size > 0 &&
        !dragRef.current &&
        !panRef.current &&
        !rotateRef.current &&
        !animationRef.current
      ) {
        if (recoveryRef.current.key !== state.dataKey) {
          recoveryRef.current = { key: state.dataKey, attempts: 0 }
        }
        if (recoveryRef.current.attempts < 2) {
          recoveryRef.current.attempts += 1
          fittedKeyRef.current = null
          fitRef.current?.(false)
        }
      }

      // 点亮动画期间自驱动重绘（逐跳淡入 + 呼吸光晕 + 流光），播完即停
      if (pulseAnimating && !frameRef.current) {
        frameRef.current = window.requestAnimationFrame(() => drawRef.current())
      }
    }, [])
    drawRef.current = draw

    const scheduleDraw = useCallback(() => {
      if (frameRef.current) return
      frameRef.current = window.requestAnimationFrame(draw)
    }, [draw])

    useEffect(() => {
      return () => {
        // 取消后必须归零，否则 frameRef 残留已取消的 id，scheduleDraw 会一直提前返回
        if (frameRef.current) {
          window.cancelAnimationFrame(frameRef.current)
          frameRef.current = 0
        }
        if (animationRef.current) {
          window.cancelAnimationFrame(animationRef.current)
          animationRef.current = 0
        }
      }
    }, [])

    // 任意输入变化后重绘，绘制本身读 ref，不会产生额外 React 开销
    useEffect(() => {
      scheduleDraw()
    })

    const stopMotion = useCallback(() => {
      if (animationRef.current) window.cancelAnimationFrame(animationRef.current)
      animationRef.current = 0
      motionRef.current = null
    }, [])

    useEffect(() => {
      const preference = window.matchMedia('(prefers-reduced-motion: reduce)')
      const update = (): void => {
        reducedMotionRef.current = preference.matches
        if (preference.matches) stopMotion()
      }
      update()
      preference.addEventListener('change', update)
      return () => preference.removeEventListener('change', update)
    }, [stopMotion])

    // 输入只更新目标；每帧按真实时间追随，松手后用指数阻尼自然停下。
    const runMotion = useCallback(() => {
      if (animationRef.current) return
      let previous = performance.now()
      const step = (now: number): void => {
        const motion = motionRef.current
        if (!motion) { animationRef.current = 0; return }
        const dt = Math.min(40, Math.max(1, now - previous))
        previous = now
        const held = rotateRef.current !== null || panRef.current !== null
        if (!held && motion.kind !== 'zoom') {
          const x = coastStep(motion.vx, dt)
          const y = coastStep(motion.vy, dt)
          motion.vx = x.velocity
          motion.vy = y.velocity
          if (motion.kind === 'rotate') {
            motion.camera.yaw += x.distance * 0.0045
            motion.camera.pitch = clamp(motion.camera.pitch + y.distance * 0.0035, -MAX_PITCH, MAX_PITCH)
          } else {
            motion.transform.x += x.distance
            motion.transform.y += y.distance
          }
        }
        const blend = reducedMotionRef.current ? 1 : motionBlend(dt, motion.kind === 'zoom' ? 65 : 35)
        const from = transformRef.current
        const camera = cameraRef.current
        transformRef.current = {
          x: from.x + (motion.transform.x - from.x) * blend,
          y: from.y + (motion.transform.y - from.y) * blend,
          // 缩放与位移用同一插值，鼠标锚点在过渡中也保持稳定。
          k: from.k + (motion.transform.k - from.k) * blend
        }
        cameraRef.current = {
          yaw: camera.yaw + (motion.camera.yaw - camera.yaw) * blend,
          pitch: camera.pitch + (motion.camera.pitch - camera.pitch) * blend
        }
        const remaining = Math.abs(motion.transform.x - transformRef.current.x) +
          Math.abs(motion.transform.y - transformRef.current.y) +
          Math.abs(Math.log(motion.transform.k / transformRef.current.k)) * 300 +
          (Math.abs(motion.camera.yaw - cameraRef.current.yaw) + Math.abs(motion.camera.pitch - cameraRef.current.pitch)) * 300
        if (remaining > 0.12 || (!held && Math.hypot(motion.vx, motion.vy) > 0.015)) {
          animationRef.current = window.requestAnimationFrame(step)
        } else {
          transformRef.current = { ...motion.transform }
          cameraRef.current = { ...motion.camera }
          animationRef.current = 0
          if (!held) motionRef.current = null
        }
        scheduleDraw()
      }
      animationRef.current = window.requestAnimationFrame(step)
    }, [scheduleDraw])

    const animateTo = useCallback(
      (target: Transform) => {
        stopMotion()
        if (reducedMotionRef.current) {
          transformRef.current = target
          scheduleDraw()
          return
        }
        const current = transformRef.current
        // 起点 k 为 0 / NaN 时插值会得到 NaN，直接跳到目标
        const from = isValidTransform(current) ? { ...current } : { ...target }
        const start = performance.now()
        const duration = 320
        const step = (now: number): void => {
          const progress = Math.min(1, (now - start) / duration)
          const eased = 1 - Math.pow(1 - progress, 3)
          transformRef.current = {
            x: from.x + (target.x - from.x) * eased,
            y: from.y + (target.y - from.y) * eased,
            k: from.k * Math.pow(target.k / from.k, eased)
          }
          scheduleDraw()
          if (progress < 1) {
            animationRef.current = window.requestAnimationFrame(step)
          } else {
            animationRef.current = 0
          }
        }
        animationRef.current = window.requestAnimationFrame(step)
      },
      [scheduleDraw, stopMotion]
    )

    const fit = useCallback(
      (animate = true) => {
        const { width, height } = sizeRef.current
        if (width === 0 || height === 0) return
        const bounds = sceneRef.current
        if (bounds.radius <= 0) return
        const distance = cameraDistanceOf(bounds)
        // 按当前投影适应视图，避免稀疏远点把主体压成中心的一小团。
        const projector = makeProjector(cameraRef.current, distance)
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
        for (const node of stateRef.current.nodes) {
          if (!stateRef.current.visibleNodeIds.has(node.id)) continue
          const point = stateRef.current.positions.get(node.id)
          if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) continue
          const projected = projector(point)
          const padding = nodeRadius(node) * projected.scale
          minX = Math.min(minX, projected.x - padding)
          maxX = Math.max(maxX, projected.x + padding)
          minY = Math.min(minY, projected.y - padding)
          maxY = Math.max(maxY, projected.y + padding)
        }
        if (!Number.isFinite(minX)) return
        const scale = clamp(Math.min(
          (width - 160) / Math.max(1, maxX - minX),
          (height - 160) / Math.max(1, maxY - minY)
        ), MIN_SCALE, 1.4)
        const target: Transform = {
          x: width / 2 - (minX + maxX) * 0.5 * scale,
          y: height / 2 - (minY + maxY) * 0.5 * scale,
          k: scale
        }
        if (!isValidTransform(target)) return
        if (animate) {
          animateTo(target)
          return
        }
        // 同步复位同时取消惯性，避免旧目标在下一次输入时把视图拉回。
        stopMotion()
        transformRef.current = target
        scheduleDraw()
      },
      [animateTo, scheduleDraw, stopMotion]
    )
    fitRef.current = fit

    const zoomAt = useCallback(
      (px: number, py: number, factor: number) => {
        if (!isValidTransform(transformRef.current)) {
          transformRef.current = { x: 0, y: 0, k: 1 }
          fitRef.current?.(false)
          return
        }
        const pending = motionRef.current
        const current = pending?.kind === 'zoom' ? pending.transform : transformRef.current
        const nextScale = clamp(current.k * factor, MIN_SCALE, MAX_SCALE)
        if (nextScale === current.k) return
        const worldX = (px - current.x) / current.k
        const worldY = (py - current.y) / current.k
        const target = { k: nextScale, x: px - worldX * nextScale, y: py - worldY * nextScale }
        if (reducedMotionRef.current) {
          stopMotion()
          transformRef.current = target
          scheduleDraw()
          return
        }
        if (pending?.kind !== 'zoom') stopMotion()
        hoverRef.current = null
        motionRef.current = {
          transform: target, camera: { ...cameraRef.current }, kind: 'zoom',
          vx: 0, vy: 0, lastX: px, lastY: py, sampledAt: performance.now()
        }
        runMotion()
      },
      [scheduleDraw, stopMotion, runMotion]
    )

    const focusNode = useCallback(
      (nodeId: string) => {
        const point = stateRef.current.positions.get(nodeId)
        if (!point) return
        const distance = cameraDistanceOf(sceneRef.current)
        const projected = makeProjector(cameraRef.current, distance)(point)
        const { width, height } = sizeRef.current
        const scale = clamp(Math.max(transformRef.current.k, 1.15), MIN_SCALE, MAX_SCALE)
        animateTo({
          x: width / 2 - projected.x * scale,
          y: height / 2 - projected.y * scale,
          k: scale
        })
      },
      [animateTo]
    )

    useImperativeHandle(
      ref,
      () => ({
        fit,
        zoomIn: () => {
          const { width, height } = sizeRef.current
          zoomAt(width / 2, height / 2, 1.24)
        },
        zoomOut: () => {
          const { width, height } = sizeRef.current
          zoomAt(width / 2, height / 2, 0.8)
        },
        focusNode
      }),
      [fit, focusNode, zoomAt]
    )

    // 尺寸与 DPR：Canvas 像素尺寸跟随容器，绘制坐标保持 CSS 像素
    useEffect(() => {
      const element = containerRef.current
      if (!element) return
      const observer = new ResizeObserver(() => {
        const rect = element.getBoundingClientRect()
        const dpr = window.devicePixelRatio || 1
        sizeRef.current = { width: rect.width, height: rect.height, dpr }
        const canvas = canvasRef.current
        if (canvas) {
          canvas.width = Math.max(1, Math.round(rect.width * dpr))
          canvas.height = Math.max(1, Math.round(rect.height * dpr))
          canvas.style.width = `${rect.width}px`
          canvas.style.height = `${rect.height}px`
        }
        // 尺寸快照进 state，自动适应的 effect 才能在「0 → 有尺寸」时重新触发
        setViewport((prev) =>
          Math.abs(prev.width - rect.width) < 0.5 &&
          Math.abs(prev.height - rect.height) < 0.5
            ? prev
            : { width: rect.width, height: rect.height }
        )
        scheduleDraw()
      })
      observer.observe(element)
      return () => observer.disconnect()
    }, [scheduleDraw])

    // 数据/布局变化、容器拿到尺寸或窗口缩放时自动适应视图
    useEffect(() => {
      if (positions.size === 0) return
      if (viewport.width === 0 || viewport.height === 0) return
      const key = `${dataKey}@${Math.round(viewport.width)}x${Math.round(viewport.height)}`
      if (fittedKeyRef.current === key) return
      fittedKeyRef.current = key
      fit()
    }, [dataKey, positions, viewport, fit])

    // 上层确认新坐标后清掉本地拖拽覆盖，避免与布局结果叠加
    useEffect(() => {
      if (dragRef.current) return
      if (overridesRef.current.size > 0) overridesVersionRef.current += 1
      overridesRef.current.clear()
    }, [positions])

    // 滚轮缩放必须是非被动监听，React 的 onWheel 无法阻止默认滚动
    useEffect(() => {
      const element = containerRef.current
      if (!element) return
      const handler = (event: WheelEvent): void => {
        event.preventDefault()
        if (dragRef.current || rotateRef.current || panRef.current) return
        const rect = element.getBoundingClientRect()
        zoomAt(
          event.clientX - rect.left,
          event.clientY - rect.top,
          Math.exp(-wheelPixels(event.deltaY, event.deltaMode, rect.height) * 0.0015)
        )
      }
      element.addEventListener('wheel', handler, { passive: false })
      return () => element.removeEventListener('wheel', handler)
    }, [zoomAt])

    const hitTest = useCallback((px: number, py: number): MemoryGraphNode | null => {
      const state = stateRef.current
      const transform = transformRef.current
      const distance = cameraDistanceOf(sceneRef.current)
      const projector = makeProjector(cameraRef.current, distance)
      const tolerance = 5
      // 透视下多个节点可能重叠，取离相机最近的那个，与绘制顺序一致
      let best: MemoryGraphNode | null = null
      let bestDepth = Number.POSITIVE_INFINITY
      for (const node of state.nodes) {
        if (!state.visibleNodeIds.has(node.id)) continue
        const point = overridesRef.current.get(node.id) ?? state.positions.get(node.id)
        if (!point) continue
        const projected = projector(point)
        const sx = projected.x * transform.k + transform.x
        const sy = projected.y * transform.k + transform.y
        const radius = nodeRadius(node) * transform.k * projected.scale + tolerance
        const dx = sx - px
        const dy = sy - py
        if (dx * dx + dy * dy > radius * radius) continue
        if (projected.depth < bestDepth) {
          bestDepth = projected.depth
          best = node
        }
      }
      return best
    }, [])

    const handlePointerDown = (event: ReactPointerEvent<HTMLCanvasElement>): void => {
      if (event.button !== 0 && event.button !== 1) return
      event.preventDefault()
      stopMotion()
      const canvas = event.currentTarget
      const rect = canvas.getBoundingClientRect()
      const px = event.clientX - rect.left
      const py = event.clientY - rect.top
      canvas.setPointerCapture(event.pointerId)
      const canDragNode = event.button === 0 && !event.shiftKey
      const node = canDragNode ? hitTest(px, py) : null
      if (node && canDragNode) {
        hoverRef.current = null
        // 点击在松手时选中；起拖就打开详情会改变画布宽度，导致节点滑离指针。
        const point =
          overridesRef.current.get(node.id) ?? stateRef.current.positions.get(node.id)
        if (point) {
          const transform = transformRef.current
          const projected = makeProjector(
            cameraRef.current,
            cameraDistanceOf(sceneRef.current)
          )(point)
          dragRef.current = {
            id: node.id,
            startX: px,
            startY: py,
            origin: { x: point.x, y: point.y, z: point.z ?? 0 },
            screenScale: Math.max(1e-4, transform.k * projected.scale),
            moved: false
          }
        }
        canvas.style.cursor = 'grabbing'
        scheduleDraw()
        return
      }

      if (event.shiftKey || event.button === 1) {
        // Shift + 拖拽平移视图，普通拖拽改为旋转
        panRef.current = {
          startX: px,
          startY: py,
          originX: transformRef.current.x,
          originY: transformRef.current.y,
          moved: false
        }
      } else {
        rotateRef.current = {
          startX: px,
          startY: py,
          yaw: cameraRef.current.yaw,
          pitch: cameraRef.current.pitch,
          moved: false
        }
      }
      motionRef.current = {
        transform: { ...transformRef.current }, camera: { ...cameraRef.current },
        kind: panRef.current ? 'pan' : 'rotate', vx: 0, vy: 0,
        lastX: px, lastY: py, sampledAt: performance.now()
      }
      hoverRef.current = null
      canvas.style.cursor = 'grabbing'
      scheduleDraw()
    }

    const handlePointerMove = (event: ReactPointerEvent<HTMLCanvasElement>): void => {
      const canvas = event.currentTarget
      const rect = canvas.getBoundingClientRect()
      const px = event.clientX - rect.left
      const py = event.clientY - rect.top

      const drag = dragRef.current
      if (drag) {
        if (!drag.moved && Math.hypot(px - drag.startX, py - drag.startY) < 3) return
        drag.moved = true
        // 屏幕增量 → 世界增量：沿相机右/上方向反解，保持节点始终贴着指针
        const yaw = cameraRef.current.yaw
        const pitch = cameraRef.current.pitch
        const cy = Math.cos(yaw)
        const sy = Math.sin(yaw)
        const cp = Math.cos(pitch)
        const sp = Math.sin(pitch)
        const dx1 = (px - drag.startX) / drag.screenScale
        const dy2 = (py - drag.startY) / drag.screenScale
        overridesRef.current.set(drag.id, {
          x: drag.origin.x + dx1 * cy + dy2 * sy * sp,
          y: drag.origin.y + dy2 * cp,
          z: (drag.origin.z ?? 0) + dx1 * sy - dy2 * cy * sp
        })
        overridesVersionRef.current += 1
        scheduleDraw()
        return
      }

      const motion = motionRef.current
      if (motion && (rotateRef.current || panRef.current)) {
        const now = performance.now()
        const elapsed = Math.max(8, now - motion.sampledAt)
        const mix = elapsed > 90 ? 1 : 0.55
        motion.vx = motion.vx * (1 - mix) + clamp((px - motion.lastX) / elapsed, -2.5, 2.5) * mix
        motion.vy = motion.vy * (1 - mix) + clamp((py - motion.lastY) / elapsed, -2.5, 2.5) * mix
        motion.lastX = px
        motion.lastY = py
        motion.sampledAt = now
      }
      const rotate = rotateRef.current
      if (rotate && motion) {
        const dx = px - rotate.startX
        const dy = py - rotate.startY
        if (!rotate.moved && Math.hypot(dx, dy) < 3) return
        rotate.moved = true
        motion.camera = {
          yaw: rotate.yaw + dx * 0.0045,
          pitch: clamp(rotate.pitch + dy * 0.0035, -MAX_PITCH, MAX_PITCH)
        }
        runMotion()
        return
      }

      const pan = panRef.current
      if (pan && motion) {
        const dx = px - pan.startX
        const dy = py - pan.startY
        if (!pan.moved && Math.hypot(dx, dy) < 3) return
        pan.moved = true
        motion.transform = {
          ...transformRef.current,
          x: pan.originX + dx,
          y: pan.originY + dy
        }
        runMotion()
        return
      }

      const node = hitTest(px, py)
      if (node) {
        hoverRef.current = { id: node.id, sx: px, sy: py }
        canvas.style.cursor = 'pointer'
        scheduleDraw()
      } else if (hoverRef.current) {
        hoverRef.current = null
        canvas.style.cursor = 'grab'
        scheduleDraw()
      }
    }

    const endPointer = (event: ReactPointerEvent<HTMLCanvasElement>): void => {
      const canvas = event.currentTarget
      if (canvas.hasPointerCapture(event.pointerId)) {
        canvas.releasePointerCapture(event.pointerId)
      }

      const drag = dragRef.current
      if (drag) {
        dragRef.current = null
        if (drag.moved) {
          const point = overridesRef.current.get(drag.id)
          if (point) onNodeMove(drag.id, point.x, point.y, point.z ?? 0)
        } else if (event.type !== 'pointercancel') {
          onSelect(stateRef.current.nodeById.get(drag.id) ?? null)
        }
      }

      const rotate = rotateRef.current
      if (rotate) {
        rotateRef.current = null
        if (!rotate.moved && event.type !== 'pointercancel') onBackgroundClick()
      }

      const pan = panRef.current
      if (pan) {
        panRef.current = null
        if (!pan.moved && event.type !== 'pointercancel') onBackgroundClick()
      }

      const motion = motionRef.current
      if (motion) {
        if (event.type === 'pointercancel' || reducedMotionRef.current ||
          performance.now() - motion.sampledAt > 90 || (!rotate?.moved && !pan?.moved)) {
          motion.vx = 0
          motion.vy = 0
        }
        runMotion()
      }
      canvas.style.cursor = 'grab'
      scheduleDraw()
    }

    return (
      <div ref={containerRef} className="relative h-full w-full overflow-hidden">
        <canvas
          ref={canvasRef}
          aria-label="记忆图谱画布"
          className="block"
          style={{ touchAction: 'none', cursor: 'grab' }}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={endPointer}
          onPointerCancel={endPointer}
          onPointerLeave={() => {
            if (hoverRef.current) {
              hoverRef.current = null
              scheduleDraw()
            }
          }}
          onDoubleClick={(event) => {
            const rect = event.currentTarget.getBoundingClientRect()
            const node = hitTest(event.clientX - rect.left, event.clientY - rect.top)
            if (node) focusNode(node.id)
          }}
          onContextMenu={(event) => event.preventDefault()}
        />
      </div>
    )
  }
)

function drawTooltip(
  ctx: CanvasRenderingContext2D,
  node: MemoryGraphNode,
  pointerX: number,
  pointerY: number,
  width: number,
  height: number
): void {
  const { title, body, meta } = tooltipText(node)
  const padding = 10
  const maxTextWidth = 250

  ctx.save()
  ctx.font = `600 11px ${CANVAS_FONT}`
  const titleText = clipText(ctx, title, maxTextWidth)
  ctx.font = `11px ${CANVAS_FONT}`
  const bodyText = body ? clipText(ctx, body, maxTextWidth) : ''
  const metaText = meta ? clipText(ctx, meta, maxTextWidth) : ''

  let contentWidth = 0
  ctx.font = `600 11px ${CANVAS_FONT}`
  contentWidth = Math.max(contentWidth, ctx.measureText(titleText).width)
  ctx.font = `11px ${CANVAS_FONT}`
  if (bodyText) contentWidth = Math.max(contentWidth, ctx.measureText(bodyText).width)
  if (metaText) contentWidth = Math.max(contentWidth, ctx.measureText(metaText).width)

  const lines = 1 + (bodyText ? 1 : 0) + (metaText ? 1 : 0)
  const boxWidth = contentWidth + padding * 2
  const boxHeight = lines * 17 + padding * 2 - 3

  let boxX = pointerX + 16
  let boxY = pointerY + 16
  if (boxX + boxWidth > width - 8) boxX = pointerX - boxWidth - 16
  if (boxY + boxHeight > height - 8) boxY = pointerY - boxHeight - 16
  boxX = Math.max(8, boxX)
  boxY = Math.max(8, boxY)

  ctx.fillStyle = 'rgba(250,246,239,0.97)'
  ctx.beginPath()
  ctx.roundRect(boxX, boxY, boxWidth, boxHeight, 8)
  ctx.fill()
  ctx.strokeStyle = 'rgba(112,91,70,0.22)'
  ctx.lineWidth = 1
  ctx.stroke()

  let cursorY = boxY + padding + 3
  ctx.textBaseline = 'middle'
  ctx.font = `600 11px ${CANVAS_FONT}`
  ctx.fillStyle = '#40362c'
  ctx.fillText(titleText, boxX + padding, cursorY)

  ctx.font = `11px ${CANVAS_FONT}`
  if (bodyText) {
    cursorY += 17
    ctx.fillStyle = 'rgba(81,69,56,0.82)'
    ctx.fillText(bodyText, boxX + padding, cursorY)
  }
  if (metaText) {
    cursorY += 17
    ctx.fillStyle = 'rgba(151,83,53,0.9)'
    ctx.fillText(metaText, boxX + padding, cursorY)
  }

  ctx.restore()
}
