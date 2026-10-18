import { AppError, errorMessage, httpError, mapFetchError } from '../errors'
import { assertPng } from './png'
import type {
  AdapterDeps,
  ImageAdapter,
  ImageAdapterGenerateParams
} from './types'

function trimBase(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, '')
}

function headers(apiKey: string): Record<string, string> {
  const result: Record<string, string> = { 'Content-Type': 'application/json' }
  if (apiKey) result.Authorization = `Bearer ${apiKey}`
  return result
}

export function createOpenAIAdapter(deps: AdapterDeps = {}): ImageAdapter {
  const fetchImpl = deps.fetchImpl ?? fetch

  return {
    async generate({ profile, prompt, negativePrompt, signal, onProgress }: ImageAdapterGenerateParams) {
      const base = trimBase(profile.baseUrl)
      const url = `${base}/images/generations`
      const negative = negativePrompt ?? profile.negativePrompt
      const fullPrompt = negative
        ? `${prompt}\n\n避免出现：${negative}`
        : prompt

      const body: Record<string, unknown> = {
        model: profile.model || 'dall-e-3',
        prompt: fullPrompt,
        n: 1,
        size: `${profile.width}x${profile.height}`,
        response_format: 'b64_json'
      }

      onProgress?.(5, '准备请求')

      try {
        let response = await fetchImpl(url, {
          method: 'POST',
          headers: headers(profile.apiKey),
          body: JSON.stringify(body),
          signal
        })

        if (response.status === 400 || response.status === 422) {
          const detail = await response.text()
          if (!detail.includes('response_format')) {
            throw httpError(response.status)
          }
          delete body.response_format
          onProgress?.(10, '兼容模式重试')
          response = await fetchImpl(url, {
            method: 'POST',
            headers: headers(profile.apiKey),
            body: JSON.stringify(body),
            signal
          })
        }

        if (!response.ok) throw httpError(response.status)

        const json = (await response.json()) as {
          data?: Array<{ b64_json?: string; url?: string }>
        }
        const item = json.data?.[0]
        if (!item) throw new AppError('server', '生图服务没有返回图片')

        onProgress?.(70, '下载图片')

        let buffer: Buffer
        if (item.b64_json) {
          buffer = Buffer.from(item.b64_json, 'base64')
        } else if (item.url) {
          const download = await fetchImpl(item.url, { signal })
          if (!download.ok) throw new AppError('server', '图片下载失败')
          buffer = Buffer.from(await download.arrayBuffer())
        } else {
          throw new AppError('server', '生图服务没有返回图片')
        }

        const size = assertPng(buffer)
        onProgress?.(100, '完成')
        return { png: buffer, ...size }
      } catch (error) {
        if (signal.aborted) throw new AppError('aborted', errorMessage('aborted'))
        throw mapFetchError(error)
      }
    },

    async testConnection(profile) {
      try {
        const response = await fetchImpl(`${trimBase(profile.baseUrl)}/models`, {
          headers: headers(profile.apiKey)
        })
        return response.ok
          ? { ok: true, message: '连接成功' }
          : { ok: false, message: httpError(response.status).message }
      } catch (error) {
        return { ok: false, message: mapFetchError(error).message }
      }
    },

    async interrupt() {
      // OpenAI 图片接口没有中断端点
    }
  }
}
