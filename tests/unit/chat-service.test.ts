import { describe, expect, it, vi } from 'vitest'
import type { ChatProfileSecret, ChatRequestMessage } from '../../src/shared/types'
import { ChatService } from '../../src/main/chat/service'
import { AppError } from '../../src/main/errors'

const profile: ChatProfileSecret = {
  baseUrl: 'https://api.example.com/v1/',
  model: 'test-model',
  apiKey: 'sk-test',
  temperature: 0.7
}

const messages: ChatRequestMessage[] = [
  { role: 'system', content: '你是助手' },
  { role: 'user', content: '你好' }
]

function sseResponse(chunks: string[], status = 200): Response {
  const encoder = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk))
      controller.close()
    }
  })
  return new Response(stream, {
    status,
    headers: { 'content-type': 'text/event-stream' }
  })
}

function delta(content: string): string {
  return `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`
}

describe('ChatService.stream', () => {
  it('拼接增量内容并按 OpenAI 格式发起请求', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = []
    const fetchImpl = (async (url: string, init: RequestInit) => {
      calls.push({ url, init })
      return sseResponse([delta('你'), delta('好'), 'data: [DONE]\n\n'])
    }) as unknown as typeof fetch

    const service = new ChatService({ fetchImpl })
    const received: string[] = []
    const text = await service.stream({
      profile,
      messages,
      signal: new AbortController().signal,
      onDelta: (chunk) => received.push(chunk)
    })

    expect(text).toBe('你好')
    expect(received).toEqual(['你', '好'])
    expect(calls[0].url).toBe('https://api.example.com/v1/chat/completions')
    expect(calls[0].init.method).toBe('POST')
    expect(calls[0].init.headers).toEqual({
      'Content-Type': 'application/json',
      Authorization: 'Bearer sk-test'
    })
    expect(JSON.parse(String(calls[0].init.body))).toEqual({
      model: 'test-model',
      messages,
      stream: true,
      temperature: 0.7
    })
  })

  it('请求体在配置了 maxTokens 时带上 max_tokens', async () => {
    let body: Record<string, unknown> = {}
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      body = JSON.parse(String(init.body))
      return sseResponse(['data: [DONE]\n\n'])
    }) as unknown as typeof fetch

    const service = new ChatService({ fetchImpl })
    await service.stream({
      profile: { ...profile, maxTokens: 256 },
      messages,
      signal: new AbortController().signal,
      onDelta: () => undefined
    })

    expect(body.max_tokens).toBe(256)
  })

  it('本地服务未配置密钥时不发送 Authorization 头', async () => {
    let headers: Record<string, string> = {}
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      headers = init.headers as Record<string, string>
      return sseResponse([delta('ok'), 'data: [DONE]\n\n'])
    }) as unknown as typeof fetch

    const service = new ChatService({ fetchImpl })
    await service.stream({
      profile: {
        ...profile,
        baseUrl: 'http://127.0.0.1:11434/v1',
        apiKey: ''
      },
      messages,
      signal: new AbortController().signal,
      onDelta: () => undefined
    })

    expect(headers).toEqual({ 'Content-Type': 'application/json' })
  })

  it('HTTP 401 抛出 auth 错误', async () => {
    const fetchImpl = (async () =>
      new Response('unauthorized', { status: 401 })) as unknown as typeof fetch

    const service = new ChatService({ fetchImpl })

    await expect(
      service.stream({
        profile,
        messages,
        signal: new AbortController().signal,
        onDelta: () => undefined
      })
    ).rejects.toMatchObject({ code: 'auth' })
  })

  it('用户中止时抛出 aborted 错误', async () => {
    const fetchImpl = ((_url: string, init: RequestInit) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => {
          const error = new Error('aborted')
          error.name = 'AbortError'
          reject(error)
        })
      })) as unknown as typeof fetch

    const service = new ChatService({ fetchImpl })
    const controller = new AbortController()
    const pending = service.stream({
      profile,
      messages,
      signal: controller.signal,
      onDelta: () => undefined
    })

    controller.abort()

    await expect(pending).rejects.toMatchObject({ code: 'aborted' })
  })

  it('流在没有 [DONE] 的情况下结束视为网络中断', async () => {
    const fetchImpl = (async () =>
      sseResponse([delta('半句话')])) as unknown as typeof fetch

    const service = new ChatService({ fetchImpl })

    await expect(
      service.stream({
        profile,
        messages,
        signal: new AbortController().signal,
        onDelta: () => undefined
      })
    ).rejects.toMatchObject({ code: 'network' })
  })

  it('忽略无法解析的增量数据', async () => {
    const fetchImpl = (async () =>
      sseResponse(['data: not-json\n\n', delta('好'), 'data: [DONE]\n\n'])) as unknown as typeof fetch

    const service = new ChatService({ fetchImpl })
    const text = await service.stream({
      profile,
      messages,
      signal: new AbortController().signal,
      onDelta: () => undefined
    })

    expect(text).toBe('好')
  })
})

describe('ChatService.complete', () => {
  it('解析非流式响应并允许覆盖温度与 max_tokens', async () => {
    const fetchImpl = vi.fn(async (_url: string, init: RequestInit) => {
      expect(JSON.parse(String(init.body))).toMatchObject({
        stream: false,
        temperature: 0.2,
        max_tokens: 600
      })
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: '[{"kind":"detail","content":"喜欢喝美式"}]' } }]
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    }) as unknown as typeof fetch

    const service = new ChatService({ fetchImpl })
    const text = await service.complete({
      profile,
      messages,
      temperature: 0.2,
      maxTokens: 600
    })

    expect(text).toBe('[{"kind":"detail","content":"喜欢喝美式"}]')
  })

  it('非流式响应缺少内容时抛出 server 错误', async () => {
    const fetchImpl = (async () =>
      new Response(JSON.stringify({ choices: [] }), { status: 200 })) as unknown as typeof fetch

    const service = new ChatService({ fetchImpl })

    await expect(
      service.complete({ profile, messages })
    ).rejects.toBeInstanceOf(AppError)
  })
})


describe('ChatService lifecycle regressions', () => {
  it('收到 DONE 后结束并取消仍开放的流，忽略结束后的内容', async () => {
    const cancel = vi.fn()
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(
          delta('完成') + 'data: [DONE]\n\n' + delta('不应出现')
        ))
      },
      cancel
    })
    const service = new ChatService({ fetchImpl: vi.fn(async () => new Response(body)) })
    const onDelta = vi.fn()
    await expect(service.stream({ profile, messages, signal: new AbortController().signal, onDelta }))
      .resolves.toBe('完成')
    expect(onDelta).toHaveBeenCalledTimes(1)
    expect(cancel).toHaveBeenCalledOnce()
  })

  it('非流式请求超时释放等待，并保留用户取消的错误类型', async () => {
    vi.useFakeTimers()
    try {
      const fetchImpl = vi.fn((_url: unknown, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
        }))
      const service = new ChatService({ fetchImpl })
      const timed = expect(service.complete({ profile, messages })).rejects.toMatchObject({ code: 'network' })
      await vi.advanceTimersByTimeAsync(120_000)
      await timed
      const controller = new AbortController()
      const cancelled = expect(service.complete({ profile, messages, signal: controller.signal }))
        .rejects.toMatchObject({ code: 'aborted' })
      controller.abort()
      await cancelled
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })
})
