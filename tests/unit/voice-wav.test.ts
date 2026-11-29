import { describe, expect, it } from 'vitest'
import { wavDuration } from '../../src/main/voice/wav'

function makeWav(byteRate: number, dataSize: number): Buffer {
  const buffer = Buffer.alloc(44 + dataSize)
  buffer.write('RIFF', 0, 'ascii')
  buffer.writeUInt32LE(36 + dataSize, 4)
  buffer.write('WAVE', 8, 'ascii')
  buffer.write('fmt ', 12, 'ascii')
  buffer.writeUInt32LE(16, 16)
  buffer.writeUInt16LE(1, 20)
  buffer.writeUInt16LE(1, 22)
  buffer.writeUInt32LE(24000, 24)
  buffer.writeUInt32LE(byteRate, 28)
  buffer.writeUInt16LE(2, 32)
  buffer.writeUInt16LE(16, 34)
  buffer.write('data', 36, 'ascii')
  buffer.writeUInt32LE(dataSize, 40)
  return buffer
}

describe('wavDuration', () => {
  it('按 wav 头解析时长', () => {
    expect(wavDuration(makeWav(48000, 144000))).toBe(3)
  })

  it('时长保留一位小数', () => {
    expect(wavDuration(makeWav(48000, 60000))).toBe(1.3)
  })

  it('异常头按 48000 字节每秒估算', () => {
    expect(wavDuration(Buffer.alloc(9600))).toBe(0.2)
  })

  it('极短音频取最小值 0.1 秒', () => {
    expect(wavDuration(Buffer.alloc(100))).toBe(0.1)
  })

  it('缺少 fmt 块的 wav 走字节估算', () => {
    const buffer = Buffer.alloc(48) // 48 字节按 48000 B/s 估算 → 0.0 → 0.1
    buffer.write('RIFF', 0, 'ascii')
    buffer.write('WAVE', 8, 'ascii')
    expect(wavDuration(buffer)).toBe(0.1)
  })
})
