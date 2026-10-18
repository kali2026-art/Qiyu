import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { deflateSync } from 'node:zlib'

export interface FakeImageRequest {
  prompt: string
  negative_prompt?: string
  width: number
  height: number
  steps: number
  sampler_name?: string
}

export interface FakeImageOptions {
  delayMs?: number
  width?: number
  height?: number
}

export interface FakeImage {
  baseUrl: string
  requests: FakeImageRequest[]
  interrupted: () => boolean
  close: () => Promise<void>
}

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

function crc32(buffer: Buffer): number {
  let crc = 0xffffffff

  for (const byte of buffer) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  }

  return (crc ^ 0xffffffff) >>> 0
}

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length, 0)

  const typeBuffer = Buffer.from(type, 'ascii')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0)

  return Buffer.concat([length, typeBuffer, data, crc])
}

export function makePng(width: number, height: number): Buffer {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr.writeUInt8(8, 8)
  ihdr.writeUInt8(6, 9)
  ihdr.writeUInt8(0, 10)
  ihdr.writeUInt8(0, 11)
  ihdr.writeUInt8(0, 12)

  const row = Buffer.alloc(width * 4 + 1)
  for (let x = 0; x < width; x += 1) {
    const offset = 1 + x * 4
    row[offset] = 220
    row[offset + 1] = 200
    row[offset + 2] = 180
    row[offset + 3] = 255
  }

  const raw = Buffer.concat(Array.from({ length: height }, () => row))

  return Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0))
  ])
}

export async function startFakeImage(options: FakeImageOptions = {}): Promise<FakeImage> {
  const delayMs = options.delayMs ?? 200
  const width = options.width ?? 512
  const height = options.height ?? 512
  const requests: FakeImageRequest[] = []

  let interruptedFlag = false
  let startedAt = Date.now()

  const server = createServer((request, response) => {
    if (request.method === 'POST' && request.url?.endsWith('/sdapi/v1/txt2img')) {
      let raw = ''
      request.on('data', (part) => {
        raw += part
      })
      request.on('end', () => {
        let body: FakeImageRequest
        try {
          body = JSON.parse(raw) as FakeImageRequest
        } catch {
          body = { prompt: '', width, height, steps: 20 }
        }
        requests.push(body)
        startedAt = Date.now()

        const timer = setTimeout(() => {
          response.writeHead(200, { 'Content-Type': 'application/json' })
          response.end(
            JSON.stringify({ images: [makePng(width, height).toString('base64')] })
          )
        }, delayMs)

        response.on('close', () => clearTimeout(timer))
      })
      return
    }

    if (request.method === 'GET' && request.url?.endsWith('/sdapi/v1/progress')) {
      const ratio = Math.min(0.99, (Date.now() - startedAt) / delayMs)
      response.writeHead(200, { 'Content-Type': 'application/json' })
      response.end(
        JSON.stringify({
          progress: ratio,
          state: {
            sampling_step: Math.max(1, Math.round(ratio * 20)),
            sampling_steps: 20
          }
        })
      )
      return
    }

    if (request.method === 'POST' && request.url?.endsWith('/sdapi/v1/interrupt')) {
      interruptedFlag = true
      response.writeHead(200, { 'Content-Type': 'application/json' })
      response.end(JSON.stringify({}))
      return
    }

    if (request.method === 'GET' && request.url?.endsWith('/sdapi/v1/options')) {
      response.writeHead(200, { 'Content-Type': 'application/json' })
      response.end(JSON.stringify({ sd_model_checkpoint: 'fake' }))
      return
    }

    response.writeHead(404)
    response.end()
  })

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve)
  })

  const { port } = server.address() as AddressInfo

  return {
    baseUrl: `http://127.0.0.1:${port}`,
    requests,
    interrupted: () => interruptedFlag,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      })
  }
}
