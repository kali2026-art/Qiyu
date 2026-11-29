/**
 * 记忆图谱 · 暖纸地图视觉基元
 * - 底图离屏缓存：暖色纸面、细网格与轻柔色雾
 * - 光晕用预渲染精灵，避免 1000+ 节点使用 shadowBlur
 */

const TAU = Math.PI * 2

export const STAR_SEA = {
  base: '#f5eee4',
  accent: '#b96d4b',
  label: '#625347',
  labelStrong: '#40362c',
  labelHalo: 'rgba(250,246,239,0.96)'
} as const

export function mulberry32(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** 把 #rgb / #rrggbb 转成带透明度的 rgba，非法输入按白色兜底 */
export function withAlpha(color: string, alpha: number): string {
  const hex = color.replace('#', '')
  const full =
    hex.length === 3
      ? hex
          .split('')
          .map((char) => char + char)
          .join('')
      : hex
  const value = Number.parseInt(full, 16)
  if (!Number.isFinite(value) || full.length !== 6) {
    return `rgba(255,255,255,${alpha})`
  }
  const r = (value >> 16) & 255
  const g = (value >> 8) & 255
  const b = value & 255
  return `rgba(${r},${g},${b},${alpha})`
}

export function createBackdropLayer(
  width: number,
  height: number,
  dpr: number
): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(width * dpr))
  canvas.height = Math.max(1, Math.round(height * dpr))
  const ctx = canvas.getContext('2d')
  if (!ctx) return canvas
  ctx.scale(dpr, dpr)

  // 与应用主界面的暖雾配色统一，中心区域稍亮以衬托图谱。
  const base = ctx.createLinearGradient(0, 0, width, height)
  base.addColorStop(0, '#fbf9f3')
  base.addColorStop(0.52, '#f5f4ec')
  base.addColorStop(1, '#eeeae0')
  ctx.fillStyle = base
  ctx.fillRect(0, 0, width, height)

  const wash = ctx.createRadialGradient(
    width * 0.48, height * 0.42, 0,
    width * 0.48, height * 0.42, Math.max(width, height) * 0.72
  )
  wash.addColorStop(0, 'rgba(255,252,247,0.52)')
  wash.addColorStop(1, 'rgba(125,153,136,0.10)')
  ctx.fillStyle = wash
  ctx.fillRect(0, 0, width, height)

  const sage = ctx.createRadialGradient(width * 0.72, height * 0.45, 0, width * 0.72, height * 0.45, width * 0.5)
  sage.addColorStop(0, 'rgba(150,180,164,0.09)')
  sage.addColorStop(1, 'rgba(150,180,164,0)')
  ctx.fillStyle = sage
  ctx.fillRect(0, 0, width, height)

  // 轻微的点阵让空白区域也有纸面质感，避免喧宾夺主的星点。
  const rand = mulberry32(0x5eed1a7)
  const spacing = 32
  for (let y = spacing; y < height; y += spacing) {
    for (let x = spacing; x < width; x += spacing) {
      const alpha = 0.04 + rand() * 0.025
      ctx.fillStyle = `rgba(119,93,68,${alpha})`
      ctx.beginPath()
      ctx.arc(x + (rand() - 0.5) * 3, y + (rand() - 0.5) * 3, 0.7, 0, TAU)
      ctx.fill()
    }
  }

  return canvas
}

let backdropCache: { key: string; layer: HTMLCanvasElement } | null = null

export function getBackdropLayer(
  width: number,
  height: number,
  dpr: number
): HTMLCanvasElement {
  const key = `${Math.round(width)}x${Math.round(height)}@${dpr}`
  if (backdropCache && backdropCache.key === key) return backdropCache.layer
  backdropCache = { key, layer: createBackdropLayer(width, height, dpr) }
  return backdropCache.layer
}

/** 底图铺满视口，并按相机位移做视差取模包裹 */
export function paintBackdrop(
  ctx: CanvasRenderingContext2D,
  layer: HTMLCanvasElement,
  width: number,
  height: number,
  offsetX: number,
  offsetY: number
): void {
  let ox = offsetX % width
  let oy = offsetY % height
  if (ox < 0) ox += width
  if (oy < 0) oy += height
  ox = Math.round(ox)
  oy = Math.round(oy)

  ctx.save()
  ctx.globalAlpha = 1
  ctx.globalCompositeOperation = 'source-over'
  if (ox === 0 && oy === 0) {
    ctx.drawImage(layer, 0, 0, width, height)
  } else {
    ctx.drawImage(layer, -ox, -oy, width, height)
    ctx.drawImage(layer, width - ox, -oy, width, height)
    ctx.drawImage(layer, -ox, height - oy, width, height)
    ctx.drawImage(layer, width - ox, height - oy, width, height)
  }
  ctx.restore()
}

const glowCache = new Map<string, HTMLCanvasElement>()

function createGlowSprite(radius: number, color: string): HTMLCanvasElement {
  const size = radius * 2
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  if (!ctx) return canvas
  const gradient = ctx.createRadialGradient(radius, radius, 0, radius, radius, radius)
  gradient.addColorStop(0, withAlpha(color, 0.18))
  gradient.addColorStop(0.28, withAlpha(color, 0.12))
  gradient.addColorStop(0.62, withAlpha(color, 0.045))
  gradient.addColorStop(1, withAlpha(color, 0))
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, size, size)
  return canvas
}

/**
 * 以 lighter 混合叠加光晕；调用方负责 globalCompositeOperation。
 * 半径按像素量化以便复用精灵（缓存上限约 13 色 × 118 档）。
 */
export function drawGlow(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  color: string,
  alpha: number
): void {
  if (radius < 2 || alpha <= 0.01) return
  const bucket = Math.max(2, Math.min(118, Math.round(radius)))
  const key = `${color}|${bucket}`
  let sprite = glowCache.get(key)
  if (!sprite) {
    sprite = createGlowSprite(bucket, color)
    glowCache.set(key, sprite)
  }
  const previous = ctx.globalAlpha
  ctx.globalAlpha = previous * alpha
  ctx.drawImage(sprite, x - bucket, y - bucket, bucket * 2, bucket * 2)
  ctx.globalAlpha = previous
}
