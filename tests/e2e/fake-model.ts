import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

export interface FakeModelOptions {
  chunks?: string[]
  delayMs?: number
}

export interface FakeChatRequest {
  messages: { role: string; content: string }[]
}

export interface FakeModel {
  baseUrl: string
  requests: FakeChatRequest[]
  close: () => Promise<void>
}

const DEFAULT_CHUNKS = ['你好', '，我是', '假模型。']

export async function startFakeModel(options: FakeModelOptions = {}): Promise<FakeModel> {
  const chunks = options.chunks ?? DEFAULT_CHUNKS
  const delayMs = options.delayMs ?? 20
  const requests: FakeChatRequest[] = []

  const server = createServer((request, response) => {
    if (request.method === 'GET' && request.url?.endsWith('/models')) {
      response.writeHead(200, { 'Content-Type': 'application/json' })
      response.end(JSON.stringify({ data: [{ id: 'fake-model' }] }))
      return
    }

    if (request.method === 'POST' && request.url?.endsWith('/chat/completions')) {
      let raw = ''
      request.on('data', (chunk) => {
        raw += chunk
      })
      request.on('end', () => {
        try {
          requests.push(JSON.parse(raw) as FakeChatRequest)
        } catch {
          requests.push({ messages: [] })
        }

        response.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive'
        })

        let index = 0
        const timer = setInterval(() => {
          if (index >= chunks.length) {
            clearInterval(timer)
            response.write('data: [DONE]\n\n')
            response.end()
            return
          }

          const payload = JSON.stringify({
            choices: [{ delta: { content: chunks[index] } }]
          })
          response.write(`data: ${payload}\n\n`)
          index += 1
        }, delayMs)

        response.on('close', () => clearInterval(timer))
      })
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
    baseUrl: `http://127.0.0.1:${port}/v1`,
    requests,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      })
  }
}
