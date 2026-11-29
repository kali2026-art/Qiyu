const FALLBACK_BYTES_PER_SECOND = 48_000
const MIN_DURATION = 0.1

interface WavInfo {
  byteRate: number
  dataSize: number
}

function readWavInfo(buffer: Buffer): WavInfo | null {
  if (buffer.length < 44) return null
  if (buffer.toString('ascii', 0, 4) !== 'RIFF') return null
  if (buffer.toString('ascii', 8, 12) !== 'WAVE') return null

  let offset = 12
  let byteRate: number | null = null
  let dataSize: number | null = null

  while (offset + 8 <= buffer.length) {
    const id = buffer.toString('ascii', offset, offset + 4)
    const size = buffer.readUInt32LE(offset + 4)
    const body = offset + 8

    if (id === 'fmt ' && size >= 16 && body + 16 <= buffer.length) {
      byteRate = buffer.readUInt32LE(body + 8)
    } else if (id === 'data') {
      dataSize = Math.max(0, Math.min(size, buffer.length - body))
      break
    }

    offset = body + size + (size % 2)
  }

  if (!byteRate || byteRate <= 0 || dataSize === null) return null
  return { byteRate, dataSize }
}

function roundDuration(seconds: number): number {
  if (!Number.isFinite(seconds) || seconds <= 0) return MIN_DURATION
  return Math.max(MIN_DURATION, Math.round(seconds * 10) / 10)
}

/** 从 wav 头解析时长（秒，一位小数）；异常头按 48000 字节/秒估算 */
export function wavDuration(buffer: Buffer): number {
  const info = readWavInfo(buffer)
  if (info) return roundDuration(info.dataSize / info.byteRate)
  return roundDuration(buffer.length / FALLBACK_BYTES_PER_SECOND)
}
