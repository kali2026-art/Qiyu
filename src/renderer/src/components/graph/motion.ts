/** 时间无关的阻尼：60 Hz 与高刷新率屏幕保持相同的手感。 */
export function motionBlend(deltaMs: number, responseMs: number): number {
  return 1 - Math.exp(-Math.max(0, deltaMs) / responseMs)
}

export function coastStep(velocity: number, deltaMs: number): { velocity: number; distance: number } {
  const dampingMs = 145
  const decay = Math.exp(-Math.max(0, deltaMs) / dampingMs)
  return { velocity: velocity * decay, distance: velocity * dampingMs * (1 - decay) }
}

export function wheelPixels(delta: number, mode: number, pageHeight: number): number {
  const pixels = delta * (mode === 1 ? 16 : mode === 2 ? pageHeight : 1)
  return Math.max(-240, Math.min(240, pixels))
}
