import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateSync } from 'node:zlib'

const SIZE = 128
const INK = [70, 55, 40]
const FACE = [255, 211, 107]
const FACE_EDGE = [232, 179, 60]
const PINK = [245, 152, 152]
const WHITE = [255, 255, 255]
const BLUE = [120, 190, 235]
const RED = [226, 92, 92]
const GREEN = [96, 172, 112]
const SAND = [196, 176, 138]

const here = dirname(fileURLToPath(import.meta.url))
const outDir = join(here, '..', 'resources', 'stickers', 'builtin')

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

function blend(canvas, x, y, color, alpha) {
  if (x < 0 || y < 0 || x >= canvas.size || y >= canvas.size) return
  const index = (y * canvas.size + x) * 4
  const sourceAlpha = alpha / 255
  if (sourceAlpha <= 0) return
  const targetAlpha = canvas.data[index + 3] / 255
  const outAlpha = sourceAlpha + targetAlpha * (1 - sourceAlpha)
  if (outAlpha <= 0) return
  for (let channel = 0; channel < 3; channel += 1) {
    const source = color[channel]
    const target = canvas.data[index + channel]
    canvas.data[index + channel] = Math.round(
      (source * sourceAlpha + target * targetAlpha * (1 - sourceAlpha)) / outAlpha
    )
  }
  canvas.data[index + 3] = Math.round(outAlpha * 255)
}

function fillCircle(canvas, cx, cy, radius, color, alpha = 255) {
  const minX = Math.max(0, Math.floor(cx - radius))
  const maxX = Math.min(canvas.size - 1, Math.ceil(cx + radius))
  const minY = Math.max(0, Math.floor(cy - radius))
  const maxY = Math.min(canvas.size - 1, Math.ceil(cy + radius))
  for (let y = minY; y <= maxY; y += 1) {
    for (let x = minX; x <= maxX; x += 1) {
      const dx = x + 0.5 - cx
      const dy = y + 0.5 - cy
      if (dx * dx + dy * dy <= radius * radius) blend(canvas, x, y, color, alpha)
    }
  }
}

function fillEllipse(canvas, cx, cy, rx, ry, color, alpha = 255) {
  const minX = Math.max(0, Math.floor(cx - rx))
  const maxX = Math.min(canvas.size - 1, Math.ceil(cx + rx))
  const minY = Math.max(0, Math.floor(cy - ry))
  const maxY = Math.min(canvas.size - 1, Math.ceil(cy + ry))
  for (let y = minY; y <= maxY; y += 1) {
    for (let x = minX; x <= maxX; x += 1) {
      const dx = (x + 0.5 - cx) / rx
      const dy = (y + 0.5 - cy) / ry
      if (dx * dx + dy * dy <= 1) blend(canvas, x, y, color, alpha)
    }
  }
}

function line(canvas, x0, y0, x1, y1, thickness, color) {
  const distance = Math.hypot(x1 - x0, y1 - y0)
  const steps = Math.max(1, Math.ceil(distance))
  for (let step = 0; step <= steps; step += 1) {
    const ratio = step / steps
    fillCircle(
      canvas,
      x0 + (x1 - x0) * ratio,
      y0 + (y1 - y0) * ratio,
      thickness / 2,
      color
    )
  }
}

function arc(canvas, cx, cy, radius, start, end, thickness, color) {
  const steps = Math.max(12, Math.ceil(Math.abs(end - start) * radius))
  for (let step = 0; step <= steps; step += 1) {
    const angle = start + ((end - start) * step) / steps
    fillCircle(
      canvas,
      cx + Math.cos(angle) * radius,
      cy + Math.sin(angle) * radius,
      thickness / 2,
      color
    )
  }
}

function fillTriangle(canvas, ax, ay, bx, by, cx, cy, color) {
  const minX = Math.max(0, Math.floor(Math.min(ax, bx, cx)))
  const maxX = Math.min(canvas.size - 1, Math.ceil(Math.max(ax, bx, cx)))
  const minY = Math.max(0, Math.floor(Math.min(ay, by, cy)))
  const maxY = Math.min(canvas.size - 1, Math.ceil(Math.max(ay, by, cy)))
  const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
  if (area === 0) return
  for (let y = minY; y <= maxY; y += 1) {
    for (let x = minX; x <= maxX; x += 1) {
      const px = x + 0.5
      const py = y + 0.5
      const w0 = ((bx - px) * (cy - py) - (by - py) * (cx - px)) / area
      const w1 = ((cx - px) * (ay - py) - (cy - py) * (ax - px)) / area
      const w2 = 1 - w0 - w1
      if (w0 >= 0 && w1 >= 0 && w2 >= 0) blend(canvas, x, y, color, 255)
    }
  }
}

function drawFace(canvas) {
  fillCircle(canvas, 64, 64, 62, FACE_EDGE)
  fillCircle(canvas, 64, 64, 58, FACE)
}

function drawEyes(canvas, type) {
  const left = 45
  const right = 83
  const y = 56

  switch (type) {
    case 'dot':
      for (const x of [left, right]) {
        fillCircle(canvas, x, y, 6, INK)
        fillCircle(canvas, x - 2, y - 2, 2, WHITE)
      }
      break
    case 'happy':
      for (const x of [left, right]) {
        arc(canvas, x, y + 5, 10, Math.PI * 1.12, Math.PI * 1.88, 5, INK)
      }
      break
    case 'closed':
      for (const x of [left, right]) line(canvas, x - 9, y, x + 9, y, 5, INK)
      break
    case 'wink':
      arc(canvas, left, y + 5, 10, Math.PI * 1.12, Math.PI * 1.88, 5, INK)
      line(canvas, right - 9, y, right + 9, y, 5, INK)
      break
    case 'surprised':
      for (const x of [left, right]) {
        fillCircle(canvas, x, y, 10, WHITE)
        fillCircle(canvas, x, y + 1, 5, INK)
      }
      break
    case 'sad':
      for (const x of [left, right]) fillCircle(canvas, x, y + 2, 5, INK)
      line(canvas, left - 10, y - 8, left + 8, y - 14, 4, INK)
      line(canvas, right + 10, y - 8, right - 8, y - 14, 4, INK)
      break
    case 'angry':
      for (const x of [left, right]) fillCircle(canvas, x, y + 2, 5, INK)
      line(canvas, left - 10, y - 14, left + 8, y - 8, 4, INK)
      line(canvas, right + 10, y - 14, right - 8, y - 8, 4, INK)
      break
    case 'cool':
      fillEllipse(canvas, left, y, 14, 10, INK)
      fillEllipse(canvas, right, y, 14, 10, INK)
      line(canvas, left + 12, y - 1, right - 12, y - 1, 4, INK)
      line(canvas, left - 14, y - 2, left - 22, y - 6, 3, INK)
      line(canvas, right + 14, y - 2, right + 22, y - 6, 3, INK)
      fillCircle(canvas, left - 5, y - 3, 2, WHITE)
      fillCircle(canvas, right - 5, y - 3, 2, WHITE)
      break
    case 'star':
      for (const x of [left, right]) {
        line(canvas, x - 9, y, x + 9, y, 4, INK)
        line(canvas, x, y - 9, x, y + 9, 4, INK)
        line(canvas, x - 5, y - 5, x + 5, y + 5, 3, INK)
        line(canvas, x + 5, y - 5, x - 5, y + 5, 3, INK)
      }
      break
    case 'half':
      for (const x of [left, right]) {
        fillCircle(canvas, x, y + 1, 6, INK)
        line(canvas, x - 9, y - 4, x + 9, y - 4, 5, INK)
      }
      break
    default:
      break
  }
}

function drawMouth(canvas, type) {
  switch (type) {
    case 'smile':
      arc(canvas, 64, 76, 20, Math.PI * 0.18, Math.PI * 0.82, 5, INK)
      break
    case 'grin':
      fillEllipse(canvas, 64, 86, 24, 16, INK)
      fillEllipse(canvas, 64, 78, 26, 12, FACE)
      fillEllipse(canvas, 64, 96, 10, 5, PINK)
      break
    case 'open':
      fillEllipse(canvas, 64, 88, 10, 13, INK)
      fillEllipse(canvas, 64, 96, 6, 4, PINK)
      break
    case 'frown':
      arc(canvas, 64, 100, 18, Math.PI * 1.18, Math.PI * 1.82, 5, INK)
      break
    case 'flat':
      line(canvas, 52, 90, 76, 90, 5, INK)
      break
    case 'small':
      fillCircle(canvas, 64, 90, 5, INK)
      break
    case 'smirk':
      arc(canvas, 58, 82, 18, Math.PI * 0.1, Math.PI * 0.55, 5, INK)
      line(canvas, 74, 88, 80, 85, 4, INK)
      break
    case 'wavy':
      arc(canvas, 54, 88, 9, Math.PI * 0.15, Math.PI * 0.85, 4, INK)
      arc(canvas, 72, 88, 9, Math.PI * 1.15, Math.PI * 1.85, 4, INK)
      break
    default:
      break
  }
}

function drawBlush(canvas) {
  fillEllipse(canvas, 32, 76, 10, 6, PINK, 140)
  fillEllipse(canvas, 96, 76, 10, 6, PINK, 140)
}

function drawSparkle(canvas) {
  for (const [x, y, size] of [
    [20, 24, 7],
    [108, 30, 5]
  ]) {
    line(canvas, x - size, y, x + size, y, 3, WHITE)
    line(canvas, x, y - size, x, y + size, 3, WHITE)
    line(canvas, x - size * 0.6, y - size * 0.6, x + size * 0.6, y + size * 0.6, 2, WHITE)
    line(canvas, x + size * 0.6, y - size * 0.6, x - size * 0.6, y + size * 0.6, 2, WHITE)
  }
}

function drawTear(canvas) {
  fillEllipse(canvas, 88, 74, 4, 7, BLUE)
  fillEllipse(canvas, 88, 67, 2.5, 3, BLUE)
}

function drawSweat(canvas) {
  fillEllipse(canvas, 100, 42, 5, 8, BLUE)
  fillTriangle(canvas, 95, 38, 105, 38, 100, 28, BLUE)
}

function drawZzz(canvas) {
  for (const [x, y, size] of [
    [92, 30, 10],
    [104, 18, 7],
    [112, 9, 5]
  ]) {
    line(canvas, x, y, x + size, y, 3, INK)
    line(canvas, x + size, y, x, y + size, 3, INK)
    line(canvas, x, y + size, x + size, y + size, 3, INK)
  }
}

function drawAnger(canvas) {
  line(canvas, 14, 14, 30, 30, 4, RED)
  line(canvas, 30, 14, 14, 30, 4, RED)
}

function drawQuestion(canvas) {
  arc(canvas, 100, 34, 9, Math.PI * 1.05, Math.PI * 2.35, 4, INK)
  line(canvas, 105, 42, 105, 48, 4, INK)
  fillCircle(canvas, 105, 55, 2.5, INK)
}

function drawCheck(canvas) {
  line(canvas, 96, 30, 103, 38, 5, GREEN)
  line(canvas, 103, 38, 117, 17, 5, GREEN)
}

function drawHeart(canvas) {
  fillCircle(canvas, 99, 26, 6, RED)
  fillCircle(canvas, 110, 26, 6, RED)
  fillTriangle(canvas, 93, 28, 116, 28, 104, 43, RED)
}

function drawDots(canvas) {
  fillCircle(canvas, 94, 26, 4, SAND)
  fillCircle(canvas, 104, 20, 3.5, SAND)
  fillCircle(canvas, 112, 14, 3, SAND)
}

function drawConfetti(canvas) {
  const colors = [RED, BLUE, GREEN, [240, 170, 90]]
  const dots = [
    [18, 20],
    [28, 34],
    [104, 20],
    [114, 34],
    [16, 44],
    [112, 48]
  ]
  dots.forEach(([x, y], index) => {
    fillCircle(canvas, x, y, 3, colors[index % colors.length])
  })
}

const MARKS = {
  sparkle: drawSparkle,
  tear: drawTear,
  sweat: drawSweat,
  zzz: drawZzz,
  anger: drawAnger,
  question: drawQuestion,
  check: drawCheck,
  heart: drawHeart,
  dots: drawDots,
  confetti: drawConfetti
}

const STICKERS = [
  { file: 'smile.png', eyes: 'dot', mouth: 'smile' },
  { file: 'laugh.png', eyes: 'happy', mouth: 'grin', blush: true },
  { file: 'wink.png', eyes: 'wink', mouth: 'smile' },
  { file: 'question.png', eyes: 'dot', mouth: 'flat', mark: 'question' },
  { file: 'speechless.png', eyes: 'closed', mouth: 'flat', mark: 'sweat' },
  { file: 'cheer.png', eyes: 'happy', mouth: 'grin', mark: 'sparkle' },
  { file: 'night.png', eyes: 'closed', mouth: 'small', mark: 'zzz' },
  { file: 'angry.png', eyes: 'angry', mouth: 'frown', mark: 'anger' },
  { file: 'cry.png', eyes: 'sad', mouth: 'frown', mark: 'tear' },
  { file: 'shy.png', eyes: 'happy', mouth: 'small', blush: true },
  { file: 'cool.png', eyes: 'cool', mouth: 'smirk' },
  { file: 'think.png', eyes: 'dot', mouth: 'flat', mark: 'dots' },
  { file: 'yes.png', eyes: 'happy', mouth: 'smile', mark: 'check' },
  { file: 'love.png', eyes: 'happy', mouth: 'smile', mark: 'heart' },
  { file: 'surprised.png', eyes: 'surprised', mouth: 'open' },
  { file: 'sad.png', eyes: 'sad', mouth: 'wavy' },
  { file: 'smirk.png', eyes: 'dot', mouth: 'smirk' },
  { file: 'excited.png', eyes: 'star', mouth: 'grin', mark: 'sparkle' },
  { file: 'sleepy.png', eyes: 'half', mouth: 'small' },
  { file: 'celebrate.png', eyes: 'happy', mouth: 'grin', mark: 'confetti' }
]

mkdirSync(outDir, { recursive: true })

for (const spec of STICKERS) {
  const canvas = createCanvas(SIZE)
  drawFace(canvas)
  drawEyes(canvas, spec.eyes)
  drawMouth(canvas, spec.mouth)
  if (spec.blush) drawBlush(canvas)
  if (spec.mark) MARKS[spec.mark](canvas)
  writeFileSync(join(outDir, spec.file), encodePng(SIZE, SIZE, canvas.data))
}

console.log(`generated ${STICKERS.length} stickers in ${outDir}`)
