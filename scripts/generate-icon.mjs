import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateSync } from 'node:zlib'

const SIZES = [16, 24, 32, 48, 64, 128, 256]
const INK = [61, 55, 46]
const PAPER = [251, 249, 244]
const ACCENT = [164, 85, 58]

const here = dirname(fileURLToPath(import.meta.url))
const outDir = join(here, '..', 'build')

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let index = 0; index < 256; index += 1) {
    let value = index
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
    }
    table[index] = value >>> 0
  }
  return table
})()

function crc32(buffer) {
  let value = 0xffffffff
  for (const byte of buffer) {
    value = CRC_TABLE[(value ^ byte) & 0xff] ^ (value >>> 8)
  }
  return (value ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const typeBuffer = Buffer.from(type, 'latin1')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])))
  return Buffer.concat([length, typeBuffer, data, crc])
}

function encodePng(width, height, rgba) {
  const stride = width * 4
  const raw = Buffer.alloc((stride + 1) * height)
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride)
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = 6
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ])
}

function createCanvas(size) {
  return { size, data: Buffer.alloc(size * size * 4) }
}

function blend(canvas, x, y, color) {
  if (x < 0 || y < 0 || x >= canvas.size || y >= canvas.size) return
  const index = (y * canvas.size + x) * 4
  canvas.data[index] = color[0]
  canvas.data[index + 1] = color[1]
  canvas.data[index + 2] = color[2]
  canvas.data[index + 3] = 255
}

function fillRoundedRect(canvas, x0, y0, x1, y1, radius, color) {
  for (let y = Math.max(0, Math.floor(y0)); y < Math.min(canvas.size, Math.ceil(y1)); y += 1) {
    for (let x = Math.max(0, Math.floor(x0)); x < Math.min(canvas.size, Math.ceil(x1)); x += 1) {
      const px = x + 0.5
      const py = y + 0.5
      const dx = Math.max(x0 + radius - px, 0, px - (x1 - radius))
      const dy = Math.max(y0 + radius - py, 0, py - (y1 - radius))
      if (dx * dx + dy * dy <= radius * radius) blend(canvas, x, y, color)
    }
  }
}

function fillCircle(canvas, cx, cy, radius, color) {
  const minX = Math.max(0, Math.floor(cx - radius))
  const maxX = Math.min(canvas.size - 1, Math.ceil(cx + radius))
  const minY = Math.max(0, Math.floor(cy - radius))
  const maxY = Math.min(canvas.size - 1, Math.ceil(cy + radius))
  for (let y = minY; y <= maxY; y += 1) {
    for (let x = minX; x <= maxX; x += 1) {
      const dx = x + 0.5 - cx
      const dy = y + 0.5 - cy
      if (dx * dx + dy * dy <= radius * radius) blend(canvas, x, y, color)
    }
  }
}

function fillTriangle(canvas, ax, ay, bx, by, cx, cy, color) {
  const minX = Math.max(0, Math.floor(Math.min(ax, bx, cx)))
  const maxX = Math.min(canvas.size - 1, Math.ceil(Math.max(ax, bx, cx)))
  const minY = Math.max(0, Math.floor(Math.min(ay, by, cy)))
  const maxY = Math.min(canvas.size - 1, Math.ceil(Math.max(ay, by, cy)))

  for (let y = minY; y <= maxY; y += 1) {
    for (let x = minX; x <= maxX; x += 1) {
      const px = x + 0.5
      const py = y + 0.5
      const d1 = (px - bx) * (ay - by) - (ax - bx) * (py - by)
      const d2 = (px - cx) * (by - cy) - (bx - cx) * (py - cy)
      const d3 = (px - ax) * (cy - ay) - (cx - ax) * (py - ay)
      const hasNegative = d1 < 0 || d2 < 0 || d3 < 0
      const hasPositive = d1 > 0 || d2 > 0 || d3 > 0
      if (!(hasNegative && hasPositive)) blend(canvas, x, y, color)
    }
  }
}

function drawIcon(size) {
  const canvas = createCanvas(size)
  const scale = size / 256

  fillRoundedRect(canvas, 0, 0, size, size, 56 * scale, INK)
  fillRoundedRect(canvas, 40 * scale, 62 * scale, 216 * scale, 178 * scale, 28 * scale, PAPER)
  fillTriangle(
    canvas,
    74 * scale,
    170 * scale,
    74 * scale,
    214 * scale,
    124 * scale,
    176 * scale,
    PAPER
  )

  const dotRadius = Math.max(1, 12 * scale)
  fillCircle(canvas, 94 * scale, 120 * scale, dotRadius, ACCENT)
  fillCircle(canvas, 128 * scale, 120 * scale, dotRadius, ACCENT)
  fillCircle(canvas, 162 * scale, 120 * scale, dotRadius, ACCENT)

  return encodePng(size, size, canvas.data)
}

function encodeIco(images) {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(images.length, 4)

  const directory = Buffer.alloc(16 * images.length)
  let offset = header.length + directory.length

  images.forEach(({ size, png }, index) => {
    const entry = index * 16
    directory[entry] = size >= 256 ? 0 : size
    directory[entry + 1] = size >= 256 ? 0 : size
    directory[entry + 2] = 0
    directory[entry + 3] = 0
    directory.writeUInt16LE(1, entry + 4)
    directory.writeUInt16LE(32, entry + 6)
    directory.writeUInt32LE(png.length, entry + 8)
    directory.writeUInt32LE(offset, entry + 12)
    offset += png.length
  })

  return Buffer.concat([header, directory, ...images.map((image) => image.png)])
}

mkdirSync(outDir, { recursive: true })

const images = SIZES.map((size) => ({ size, png: drawIcon(size) }))
const target = join(outDir, 'icon.ico')
writeFileSync(target, encodeIco(images))

console.log(`已生成 ${target}（${SIZES.join(' / ')}）`)
