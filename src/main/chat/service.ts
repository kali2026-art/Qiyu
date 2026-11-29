import type { ChatProfileSecret, ChatRequestMessage } from '../../shared/types'
import { AppError, errorMessage, mapFetchError, mapHttpStatus } from '../errors'
import { SseParser } from './sse'

export interface ChatServiceDeps {
  fetchImpl?: typeof fetch
}

const CONNECT_TIMEOUT_MS = 30_000
const IDLE_TIMEOUT_MS = 60_000
const COMPLETE_TIMEOUT_MS = 120_000

function chatUrl(baseUrl: string): string {
  return `${baseUrl.replace(/\/+$/, '')}/chat/completions`
}

function headers(profile: ChatProfileSecret): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    // 本地推理服务（Ollama 等）不需要鉴权，空密钥时不带 Authorization
    ...(profile.apiKey ? { Authorization: `Bearer ${profile.apiKey}` } : {})
  }
}

function parseDelta(raw: string): string {
  try {
    const json = JSON.parse(raw) as {
      choices?: Array<{ delta?: { content?: unknown } }>
    }
    const content = json.choices?.[0]?.delta?.content
    return typeof content === 'string' ? content : ''
  } catch {
    return ''
  }
}

export class ChatService {
  private readonly fetchImpl: typeof fetch

  constructor(deps: ChatServiceDeps = {}) {
    this.fetchImpl = deps.fetchImpl ?? fetch
  }

  async stream(params: {
    profile: ChatProfileSecret
    messages: ChatRequestMessage[]
    signal: AbortSignal
    onDelta: (delta: string) => void
  }): Promise<string> {
    const { profile, messages, signal, onDelta } = params
    const controller = new AbortController()
    const onAbort = (): void => controller.abort()
    if (signal.aborted) controller.abort()
    signal.addEventListener('abort', onAbort, { once: true })

    let connectTimer: ReturnType<typeof setTimeout> | undefined = setTimeout(
      () => controller.abort(),
      CONNECT_TIMEOUT_MS
    )
    let idleTimer: ReturnType<typeof setTimeout> | undefined

    const resetIdle = (): void => {
      if (idleTimer) clearTimeout(idleTimer)
      idleTimer = setTimeout(() => controller.abort(), IDLE_TIMEOUT_MS)
    }

    try {
      const response = await this.fetchImpl(chatUrl(profile.baseUrl), {
        method: 'POST',
        headers: headers(profile),
        body: JSON.stringify({
          model: profile.model,
          messages,
          stream: true,
          temperature: profile.temperature,
          ...(profile.maxTokens ? { max_tokens: profile.maxTokens } : {})
        }),
        signal: controller.signal
      })

      if (connectTimer) {
        clearTimeout(connectTimer)
        connectTimer = undefined
      }
      if (!response.ok) {
        throw new AppError(
          mapHttpStatus(response.status),
          `HTTP ${response.status}`
        )
      }
      if (!response.body) {
        throw new AppError('network', errorMessage('network'))
      }

      resetIdle()
      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let content = ''
      let finished = false

      const parser = new SseParser((data) => {
        if (finished) return
        if (data === '[DONE]') {
          finished = true
          return
        }
        const piece = parseDelta(data)
        if (!piece) return
        content += piece
        onDelta(piece)
      })

      try {
        while (!finished) {
          const { done, value } = await reader.read()
          if (done) break
          resetIdle()
          parser.push(decoder.decode(value, { stream: true }))
        }
        parser.push(decoder.decode())
        parser.end()
      } finally {
        // DONE 已表示响应完整，不再等待服务端关闭连接。
        void reader.cancel().catch(() => undefined)
        reader.releaseLock()
      }

      if (!finished) {
        throw new AppError('network', '连接中断，回答可能不完整')
      }
      return content
    } catch (error) {
      if (signal.aborted) {
        throw new AppError('aborted', errorMessage('aborted'))
      }
      if (controller.signal.aborted) {
        throw new AppError('network', '连接超时，请检查网络或接口地址')
      }
      throw mapFetchError(error)
    } finally {
      if (connectTimer) clearTimeout(connectTimer)
      if (idleTimer) clearTimeout(idleTimer)
      signal.removeEventListener('abort', onAbort)
    }
  }

  async complete(params: {
    profile: ChatProfileSecret
    messages: ChatRequestMessage[]
    signal?: AbortSignal
    temperature?: number
    maxTokens?: number
  }): Promise<string> {
    const { profile, messages, signal, temperature, maxTokens } = params
    const controller = new AbortController()
    const onAbort = (): void => controller.abort()
    if (signal?.aborted) controller.abort()
    signal?.addEventListener('abort', onAbort, { once: true })
    const timer = setTimeout(() => controller.abort(), COMPLETE_TIMEOUT_MS)

    try {
      const response = await this.fetchImpl(chatUrl(profile.baseUrl), {
        method: 'POST',
        headers: headers(profile),
        body: JSON.stringify({
          model: profile.model,
          messages,
          stream: false,
          temperature: temperature ?? profile.temperature,
          ...(maxTokens ? { max_tokens: maxTokens } : {})
        }),
        signal: controller.signal
      })

      if (!response.ok) {
        throw new AppError(
          mapHttpStatus(response.status),
          `HTTP ${response.status}`
        )
      }

      const json = (await response.json()) as {
        choices?: Array<{ message?: { content?: unknown } }>
      }
      const content = json.choices?.[0]?.message?.content
      if (typeof content !== 'string') {
        throw new AppError('server', '模型未返回内容')
      }
      return content
    } catch (error) {
      if (signal?.aborted) {
        throw new AppError('aborted', errorMessage('aborted'))
      }
      if (controller.signal.aborted) {
        throw new AppError('network', '连接超时，请检查网络或接口地址')
      }
      throw mapFetchError(error)
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }
  }
}
