import {
  forceCenter,
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type SimulationNodeDatum
} from 'd3-force'
import type {
  MemoryGraphEdge,
  MemoryGraphEdgeType,
  MemoryGraphNode
} from '@shared/memory-graph'
import {
  domainGraphNodeId,
  subcategoryGraphNodeId
} from '@shared/memory-graph'
import { nodeCollideRadius } from './style'

export interface GraphPoint {
  x: number
  y: number
  /** 3D 布局的高度/厚度分量；2D 布局可省略，按 0 处理 */
  z?: number
}

export type GraphPositions = Map<string, GraphPoint>

export type GraphLayoutMode = 'cluster' | 'force'

const TAU = Math.PI * 2

function polar(radius: number, angle: number, z = 0): GraphPoint {
  return {
    x: Math.cos(angle) * radius,
    y: Math.sin(angle) * radius,
    z
  }
}

/** 稳定哈希：保证同一份数据每次布局完全一致，方便复现与截图对比 */
function hashOf(value: string): number {
  let hash = 2166136261
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

function jitterOf(value: string): number {
  return (hashOf(value) % 1000) / 1000 - 0.5
}

function familyOf(node: MemoryGraphNode): string {
  if (node.type !== 'memory') return node.id
  return node.subcategory
    ? subcategoryGraphNodeId(node.personaId, node.domain, node.subcategory)
    : domainGraphNodeId(node.personaId, node.domain)
}

function personaKeyOf(node: MemoryGraphNode): string {
  return node.personaId ?? 'none'
}

/** 单个簇内部：领域在中心、子类在中环、记忆在外层，扇区顺序保持确定性 */
function placeCluster(
  nodes: MemoryGraphNode[],
  center: GraphPoint,
  spread: number,
  positions: GraphPositions
): number {
  const groups = new Map<string, MemoryGraphNode[]>()
  const nodeById = new Map(nodes.map((node) => [node.id, node]))

  for (const node of nodes) {
    if (node.type !== 'memory') continue
    const family = familyOf(node)
    const list = groups.get(family)
    if (list) list.push(node)
    else groups.set(family, [node])
  }
  for (const node of nodes) {
    if (node.type === 'domain' || node.type === 'subcategory') {
      if (!groups.has(node.id)) groups.set(node.id, [])
    }
  }

  const domainNodes = nodes.filter((node) => node.type === 'domain')
  const subcategoryNodes = nodes.filter((node) => node.type === 'subcategory')

  // 先领域、后其子类，保证扇区顺序稳定且同一领域聚在一起
  const ordered: { id: string; node: MemoryGraphNode; count: number }[] = []
  const used = new Set<string>()
  for (const domain of domainNodes) {
    const domainGroup = groups.get(domain.id) ?? []
    ordered.push({ id: domain.id, node: domain, count: domainGroup.length })
    used.add(domain.id)
    for (const subcategory of subcategoryNodes) {
      if (subcategory.domain !== domain.domain) continue
      ordered.push({
        id: subcategory.id,
        node: subcategory,
        count: groups.get(subcategory.id)?.length ?? 0
      })
      used.add(subcategory.id)
    }
  }
  for (const [id, list] of groups) {
    if (used.has(id)) continue
    const node = nodeById.get(id)
    if (node) ordered.push({ id, node, count: list.length })
  }

  const totalWeight = ordered.reduce((sum, item) => sum + item.count + 1, 0)
  let cursor = -Math.PI / 2
  const domainAngles = new Map<string, number[]>()
  let maxMemoryRadius = 0

  const offset = (point: GraphPoint): GraphPoint => ({
    x: center.x + point.x,
    y: center.y + point.y,
    z: (center.z ?? 0) + (point.z ?? 0)
  })

  for (const item of ordered) {
    const weight = item.count + 1
    const span = (TAU * weight) / Math.max(1, totalWeight)
    const start = cursor
    const centerAngle = start + span / 2
    cursor += span

    if (item.node.type === 'subcategory') {
      positions.set(item.id, offset(polar(355 * spread, centerAngle)))
    } else if (item.node.type === 'domain') {
      const list = domainAngles.get(item.id)
      if (list) list.push(centerAngle)
      else domainAngles.set(item.id, [centerAngle])
    }

    const memories = groups.get(item.id) ?? []
    if (memories.length === 0) continue

    const lanes = Math.min(12, memories.length)
    const rings = Math.ceil(memories.length / lanes)
    memories.forEach((memory, index) => {
      const lane = index % lanes
      const ring = Math.floor(index / lanes)
      const angle =
        start + span * ((lane + 0.5) / lanes) + jitterOf(memory.id) * span * 0.06
      const radius = (455 + ring * 58 + jitterOf(`${memory.id}:r`) * 18) * spread
      maxMemoryRadius = Math.max(maxMemoryRadius, radius)
      // z 轴厚度让整簇在旋转时有体积感，同一份数据每次抖动一致
      const depth = jitterOf(`${memory.id}:z`) * 170 * spread
      positions.set(memory.id, offset(polar(radius, angle, depth)))
    })
    void rings
  }

  for (const [domainId, angles] of domainAngles) {
    const average =
      angles.reduce((sum, angle) => sum + angle, 0) / Math.max(1, angles.length)
    positions.set(domainId, offset(polar(160 * spread, average)))
  }

  const episodes = nodes.filter((node) => node.type === 'episode')
  const episodeRadius = Math.max(maxMemoryRadius, 420 * spread) + 140 * spread
  episodes.forEach((node, index) => {
    const angle =
      -Math.PI / 2 + (index / Math.max(1, episodes.length)) * TAU +
      jitterOf(node.id) * 0.05
    const depth = jitterOf(`${node.id}:z`) * 200 * spread
    positions.set(
      node.id,
      offset(
        polar(
          episodeRadius + jitterOf(`${node.id}:r`) * 60 * spread,
          angle,
          depth
        )
      )
    )
  })

  return episodeRadius + 90 * spread
}

/* ---------- 棱体外壳几何 ---------- */

interface Vec3 {
  x: number
  y: number
  z: number
}

interface PolyFace {
  /** 单位法线，指向棱体外侧 */
  normal: Vec3
  /** 平面到原点的距离（单位棱体） */
  plane: number
}

const GOLDEN_RATIO = (1 + Math.sqrt(5)) / 2

/** 棱体外壳半径（世界坐标）。节点半径 6~24，保持相近量级才能 fit 后仍有细节 */
const SHELL_RADIUS = 800
/** 实体放在棱体内部的核心球，作为人格之间的桥，不占用人格外壳 */
const ENTITY_SHELL_RATIO = 0.46

function vec3(x: number, y: number, z: number): Vec3 {
  return { x, y, z }
}

function normalize3(vector: Vec3): Vec3 {
  const length = Math.sqrt(vector.x ** 2 + vector.y ** 2 + vector.z ** 2) || 1
  return { x: vector.x / length, y: vector.y / length, z: vector.z / length }
}

function dot3(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z
}

function cross3(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x
  }
}

function distance3(a: Vec3, b: Vec3): number {
  return Math.sqrt((a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2)
}

/** 单位二十面体的 12 个顶点 */
const POLY_VERTICES: Vec3[] = (
  [
    [0, 1, GOLDEN_RATIO],
    [0, -1, GOLDEN_RATIO],
    [0, 1, -GOLDEN_RATIO],
    [0, -1, -GOLDEN_RATIO],
    [1, GOLDEN_RATIO, 0],
    [-1, GOLDEN_RATIO, 0],
    [1, -GOLDEN_RATIO, 0],
    [-1, -GOLDEN_RATIO, 0],
    [GOLDEN_RATIO, 0, 1],
    [-GOLDEN_RATIO, 0, 1],
    [GOLDEN_RATIO, 0, -1],
    [-GOLDEN_RATIO, 0, -1]
  ] as const
).map(([x, y, z]) => normalize3(vec3(x, y, z)))

/** 由「两两最短边」找出 20 个三角面，并保证法线朝外 */
function buildPolyFaces(): PolyFace[] {
  let edge = Number.POSITIVE_INFINITY
  for (let i = 0; i < POLY_VERTICES.length; i += 1) {
    for (let j = i + 1; j < POLY_VERTICES.length; j += 1) {
      edge = Math.min(edge, distance3(POLY_VERTICES[i], POLY_VERTICES[j]))
    }
  }
  const limit = edge * 1.02
  const faces: PolyFace[] = []
  for (let i = 0; i < POLY_VERTICES.length; i += 1) {
    for (let j = i + 1; j < POLY_VERTICES.length; j += 1) {
      if (distance3(POLY_VERTICES[i], POLY_VERTICES[j]) > limit) continue
      for (let k = j + 1; k < POLY_VERTICES.length; k += 1) {
        if (
          distance3(POLY_VERTICES[i], POLY_VERTICES[k]) > limit ||
          distance3(POLY_VERTICES[j], POLY_VERTICES[k]) > limit
        ) {
          continue
        }
        const a = POLY_VERTICES[i]
        const b = POLY_VERTICES[j]
        const c = POLY_VERTICES[k]
        let normal = normalize3(
          cross3(
            vec3(b.x - a.x, b.y - a.y, b.z - a.z),
            vec3(c.x - a.x, c.y - a.y, c.z - a.z)
          )
        )
        let plane = dot3(normal, a)
        if (plane < 0) {
          normal = vec3(-normal.x, -normal.y, -normal.z)
          plane = -plane
        }
        faces.push({ normal, plane })
      }
    }
  }
  return faces
}

const POLY_FACES: PolyFace[] = buildPolyFaces()

/** 把任意方向吸附到棱体表面：取与该方向射线相交最近的那个面 */
function surfacePointOf(direction: Vec3, radius: number): Vec3 {
  const dir = normalize3(direction)
  let nearest = Number.POSITIVE_INFINITY
  for (const face of POLY_FACES) {
    const denominator = dot3(face.normal, dir)
    if (denominator <= 1e-6) continue
    const hit = face.plane / denominator
    if (hit < nearest) nearest = hit
  }
  const length = Number.isFinite(nearest) ? nearest * radius : radius
  return vec3(dir.x * length, dir.y * length, dir.z * length)
}

/** 朝向镜头（+Z）的那个棱面法线，用作单人/首个人格的球冠中心 */
function frontFaceDirection(): Vec3 {
  const front = vec3(0, 0, 1)
  let best = POLY_FACES[0].normal
  for (const face of POLY_FACES) {
    if (dot3(face.normal, front) > dot3(best, front)) best = face.normal
  }
  return best
}

/**
 * 人格方向：把棱体表面按人格数均分。
 * - 1 人：正对镜头的一个棱面；
 * - 2 人：前后对置；
 * - 3 人：同一大圆三等分并绕 X 轴倾斜，三个球冠恰好互不相交；
 * - 更多：在棱体顶点与面法线里贪心挑最分散的方向。
 */
function personaDirections(count: number): Vec3[] {
  if (count <= 0) return []
  if (count === 1) return [frontFaceDirection()]
  if (count === 2) return [vec3(0, 0, 1), vec3(0, 0, -1)]
  if (count === 3) {
    const tilt = 0.5
    return [0, 1, 2].map((index) => {
      const angle = (index / 3) * TAU
      return normalize3(
        vec3(
          Math.sin(angle),
          -Math.cos(angle) * Math.sin(tilt),
          Math.cos(angle) * Math.cos(tilt)
        )
      )
    })
  }

  const candidates = [
    ...POLY_VERTICES,
    ...POLY_FACES.map((face) => face.normal)
  ]
  const front = vec3(0, 0, 1)
  let first = 0
  for (let i = 1; i < candidates.length; i += 1) {
    if (dot3(candidates[i], front) > dot3(candidates[first], front)) first = i
  }
  const picked = [candidates[first]]
  while (picked.length < count && picked.length < candidates.length) {
    let bestIndex = -1
    let bestScore = Number.NEGATIVE_INFINITY
    for (let i = 0; i < candidates.length; i += 1) {
      const candidate = candidates[i]
      if (picked.includes(candidate)) continue
      let separation = Number.POSITIVE_INFINITY
      for (const chosen of picked) {
        const cosine = Math.max(-1, Math.min(1, dot3(candidate, chosen)))
        separation = Math.min(separation, Math.acos(cosine))
      }
      if (separation > bestScore + 1e-9) {
        bestScore = separation
        bestIndex = i
      }
    }
    if (bestIndex < 0) break
    picked.push(candidates[bestIndex])
  }
  return picked
}

/** 球冠张角取相邻人格最小夹角的一半略小，保证各人格的棱面区域不互相咬到 */
function capAngleOf(directions: Vec3[]): number {
  if (directions.length <= 1) return 1.2
  let minSeparation = Math.PI
  for (let i = 0; i < directions.length; i += 1) {
    for (let j = i + 1; j < directions.length; j += 1) {
      const cosine = Math.max(
        -1,
        Math.min(1, dot3(directions[i], directions[j]))
      )
      minSeparation = Math.min(minSeparation, Math.acos(cosine))
    }
  }
  return Math.min(1.05, Math.max(0.32, minSeparation * 0.48))
}

/** 以某方向为中心建立切平面基，把本地极坐标映射成球冠上的方向 */
function tangentBasis(direction: Vec3): { u: Vec3; v: Vec3 } {
  const up = Math.abs(direction.y) > 0.92 ? vec3(1, 0, 0) : vec3(0, 1, 0)
  const u = normalize3(cross3(up, direction))
  const v = normalize3(cross3(direction, u))
  return { u, v }
}

function capDirection(
  center: Vec3,
  u: Vec3,
  v: Vec3,
  theta: number,
  phi: number
): Vec3 {
  const cosTheta = Math.cos(theta)
  const sinTheta = Math.sin(theta)
  const cosPhi = Math.cos(phi)
  const sinPhi = Math.sin(phi)
  return normalize3(
    vec3(
      center.x * cosTheta + (u.x * cosPhi + v.x * sinPhi) * sinTheta,
      center.y * cosTheta + (u.y * cosPhi + v.y * sinPhi) * sinTheta,
      center.z * cosTheta + (u.z * cosPhi + v.z * sinPhi) * sinTheta
    )
  )
}

/**
 * 人格棱体布局：
 * - 每个人格占据棱体（二十面体）上的一个球冠方向，簇内仍是「领域 → 子类 → 记忆」的确定性扇区，
 *   半径映射成张角后吸附到棱面，整张图成为一个可旋转的多面体而不是平面圆盘；
 * - 人格之间的方向由面法线贪心取最分散的几个，互相不重叠；
 * - 实体落在棱体内部的核心球上，作为人格之间的桥。
 */
export function personaClusterLayout(nodes: MemoryGraphNode[]): GraphPositions {
  const positions: GraphPositions = new Map()
  if (nodes.length === 0) return positions

  // 小数据集的记忆稀疏，沿用大半径会让 fit 后缩放比过低、标签被 LOD 全部隐藏
  const memoryCount = nodes.reduce(
    (sum, node) => (node.type === 'memory' ? sum + 1 : sum),
    0
  )
  const spread = memoryCount <= 40 ? 0.55 : memoryCount <= 120 ? 0.75 : 1

  const clusters = new Map<string, MemoryGraphNode[]>()
  for (const node of nodes) {
    // 实体没有归属人格，单独放到核心球
    if (node.type === 'entity') continue
    const key = personaKeyOf(node)
    const list = clusters.get(key)
    if (list) list.push(node)
    else clusters.set(key, [node])
  }

  const keys = [...clusters.keys()].sort()
  const directions = personaDirections(keys.length)
  // 球冠张角由相邻人格的实际最小夹角决定，保证各人格区域互不交叠
  const capAngle = capAngleOf(directions)

  keys.forEach((key, index) => {
    // 先在本地平面排好扇区，再把本地半径映射成球冠张角
    const localPositions: GraphPositions = new Map()
    placeCluster(
      clusters.get(key) ?? [],
      { x: 0, y: 0, z: 0 },
      spread,
      localPositions
    )

    let localMax = 1
    for (const point of localPositions.values()) {
      localMax = Math.max(localMax, Math.hypot(point.x, point.y))
    }

    const center = directions[index] ?? vec3(0, 0, 1)
    const { u, v } = tangentBasis(center)

    for (const [id, point] of localPositions) {
      const radius = Math.hypot(point.x, point.y)
      const direction =
        radius < 1e-6
          ? center
          : capDirection(
              center,
              u,
              v,
              capAngle * Math.min(1, radius / localMax),
              Math.atan2(point.y, point.x)
            )
      const surface = surfacePointOf(direction, SHELL_RADIUS)
      // 本地 z 抖动改写成沿法线的小起伏：棱面之间有厚度，但不会退回一张平面
      const lift = (point.z ?? 0) * 0.32
      positions.set(id, {
        x: surface.x + direction.x * lift,
        y: surface.y + direction.y * lift,
        z: surface.z + direction.z * lift
      })
    }
  })

  // 实体用斐波那契分布铺在棱体内部的核心球上，转动时提供纵深层次
  const entities = nodes.filter((node) => node.type === 'entity')
  if (entities.length > 0) {
    const count = entities.length
    const golden = Math.PI * (3 - Math.sqrt(5))
    entities.forEach((node, index) => {
      const ratio = count === 1 ? 0 : 1 - (index / (count - 1)) * 2
      const ring = Math.sqrt(Math.max(0, 1 - ratio * ratio))
      const theta = golden * index
      const direction = normalize3(
        vec3(Math.cos(theta) * ring, ratio, Math.sin(theta) * ring)
      )
      positions.set(
        node.id,
        surfacePointOf(direction, SHELL_RADIUS * ENTITY_SHELL_RATIO)
      )
    })
  }

  return positions
}

interface SimNode extends SimulationNodeDatum {
  id: string
  node: MemoryGraphNode
  z: number
}

interface SimLink {
  source: string | SimNode
  target: string | SimNode
  type: MemoryGraphEdgeType
}

const LINK_DISTANCE: Record<MemoryGraphEdgeType, number> = {
  hierarchy: 58,
  derived: 120,
  timeline: 110,
  relation: 140,
  mention: 92
}

const LINK_STRENGTH: Record<MemoryGraphEdgeType, number> = {
  hierarchy: 0.75,
  derived: 0.3,
  timeline: 0.12,
  relation: 0.55,
  mention: 0.18
}

export interface ForceLayoutOptions {
  nodes: MemoryGraphNode[]
  edges: MemoryGraphEdge[]
  initial?: GraphPositions
  onTick: (positions: GraphPositions) => void
  onDone?: () => void
  /** 默认 200 tick，分帧执行，避免一次性阻塞主线程 */
  maxTicks?: number
}

/**
 * 力导向布局：使用 d3-force 计算，但按帧分片 tick，
 * 把布局计算切开逐帧执行，1000+ 节点时不会一次性卡住交互线程。
 * d3-force 只解算二维，z 沿用初始值，视觉上是一张可旋转的厚盘。
 * 返回取消函数，组件卸载或数据集变化时必须调用。
 */
export function startForceLayout(options: ForceLayoutOptions): () => void {
  const { nodes, edges, initial, onTick, onDone } = options
  if (nodes.length === 0) {
    onDone?.()
    return () => undefined
  }

  const simNodes: SimNode[] = nodes.map((node, index) => {
    const point = initial?.get(node.id)
    const fallbackAngle = (index / nodes.length) * TAU
    return {
      id: node.id,
      node,
      x: point?.x ?? Math.cos(fallbackAngle) * 480,
      y: point?.y ?? Math.sin(fallbackAngle) * 480,
      z: point?.z ?? 0
    }
  })
  const byId = new Map(simNodes.map((node) => [node.id, node]))

  const links: SimLink[] = []
  for (const edge of edges) {
    if (!byId.has(edge.source) || !byId.has(edge.target)) continue
    links.push({ source: edge.source, target: edge.target, type: edge.type })
  }

  // 1000+ 节点沿用默认间距会把整张图摊成一张稀网，fit 后核心只剩一小团；
  // 按规模收紧间距与斥力，力导向也能保持紧凑的神经网络形态
  const compact = simNodes.length > 800 ? 0.5 : simNodes.length > 300 ? 0.7 : 1

  const simulation = forceSimulation<SimNode>(simNodes)
    .force(
      'link',
      forceLink<SimNode, SimLink>(links)
        .id((node) => node.id)
        .distance((link) => LINK_DISTANCE[link.type] * compact)
        .strength((link) => LINK_STRENGTH[link.type])
    )
    .force(
      'charge',
      forceManyBody<SimNode>()
        .strength((node) =>
          (node.node.type === 'domain'
            ? -320
            : node.node.type === 'subcategory'
              ? -190
              : -78) * compact
        )
        .distanceMax(520 * compact)
        .theta(0.9)
    )
    .force(
      'collide',
      forceCollide<SimNode>((node) => nodeCollideRadius(node.node)).iterations(1)
    )
    .force('center', forceCenter(0, 0))
    .force('x', forceX<SimNode>(0).strength(0.018 / compact))
    .force('y', forceY<SimNode>(0).strength(0.018 / compact))
    .alpha(1)
    .alphaDecay(0.022)
    .stop()

  const maxTicks = options.maxTicks ?? 200
  let ticks = 0
  let cancelled = false
  let frame = 0

  const step = (): void => {
    if (cancelled) return
    // 单 tick 的代价随节点数线性上升：1000+ 节点时一帧塞 3~6 tick 会让单帧涨到几十毫秒，
    // 反而卡住拖拽/缩放，这里按规模退到 1 tick/帧，用更长的总时长换更顺的交互
    const chunk = simNodes.length > 800 ? 1 : ticks < 48 ? 3 : 6
    simulation.tick(chunk)
    ticks += chunk

    const next: GraphPositions = new Map()
    for (const node of simNodes) {
      next.set(node.id, { x: node.x ?? 0, y: node.y ?? 0, z: node.z })
    }
    onTick(next)

    if (ticks >= maxTicks || simulation.alpha() < 0.015) {
      onDone?.()
      return
    }
    frame = window.requestAnimationFrame(step)
  }

  frame = window.requestAnimationFrame(step)

  return () => {
    cancelled = true
    window.cancelAnimationFrame(frame)
    simulation.stop()
  }
}

export function translateLayout(
  positions: GraphPositions,
  dx: number,
  dy: number
): GraphPositions {
  const next: GraphPositions = new Map()
  for (const [id, point] of positions) {
    next.set(id, { x: point.x + dx, y: point.y + dy, z: point.z })
  }
  return next
}
