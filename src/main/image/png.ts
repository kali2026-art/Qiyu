import { AppError } from '../errors'

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

export function readPngSize(buffer: Buffer): { width: number; height: number } | null {
  if (buffer.length < 24) return null
  if (!buffer.subarray(0, 8).equals(PNG_SIGNATURE)) return null
  if (buffer.toString('ascii', 12, 16) !== 'IHDR') return null

  const width = buffer.readUInt32BE(16)
  const height = buffer.readUInt32BE(20)
  if (width < 1 || height < 1) return null
  return { width, height }
}

export function assertPng(buffer: Buffer): { width: number; height: number } {
  const size = readPngSize(buffer)
  if (!size) throw new AppError('server', '生图服务返回的不是有效 PNG')
  return size
}
