import { describe, expect, it } from 'vitest'
import { coastStep, motionBlend, wheelPixels } from '../../src/renderer/src/components/graph/motion'

describe('graph motion', () => {
  it('阻尼位移不随帧率改变，且速度持续衰减', () => {
    const whole = coastStep(1.2, 32)
    const first = coastStep(1.2, 16)
    const second = coastStep(first.velocity, 16)
    expect(first.distance + second.distance).toBeCloseTo(whole.distance, 10)
    expect(second.velocity).toBeCloseTo(whole.velocity, 10)
    expect(coastStep(1.2, 1500).velocity).toBeLessThan(0.001)
    expect(coastStep(-1.2, 32).distance).toBeCloseTo(-whole.distance)
  })

  it('平滑追随不越过目标，高刷和低刷的收敛一致', () => {
    const half = motionBlend(8, 35)
    expect(1 - (1 - half) ** 2).toBeCloseTo(motionBlend(16, 35), 10)
    expect(motionBlend(16, 35)).toBeGreaterThan(0)
    expect(motionBlend(16, 35)).toBeLessThan(1)
    expect(motionBlend(0, 35)).toBe(0)
  })

  it('统一鼠标与触控板滚轮单位，并限制单次跳变', () => {
    expect(wheelPixels(3, 1, 700)).toBe(48)
    expect(wheelPixels(48, 0, 700)).toBe(48)
    expect(wheelPixels(1, 2, 700)).toBe(240)
    expect(wheelPixels(-1000, 0, 700)).toBe(-240)
  })
})
