import { AppError, errorMessage, httpError, mapFetchError } from '../errors'
import { assertPng, readPngSize } from './png'
import type {
  AdapterDeps,
  ImageAdapter,
  ImageAdapterGenerateParams
} from './types'

const DEFAULT_MODEL_HINT =
  '请填写火山方舟模型 ID 或推理接入点 ID，例如 doubao-seedream-4-5-251128'

function trimBase(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, '')
}

function headers(apiKey: string): Record<string, string> {
  const result: Record<string, string> = { 'Content-Type': 'application/json' }
  if (apiKey) result.Authorization = `Bearer ${apiKey}`
  return result
}

async function toPng(buffer: Buffer, convert?: AdapterDeps['toPng']): Promise<Buffer> {
  if (readPngSize(buffer)) return buffer

  let png: Buffer
  if (convert) {
    png = await convert(buffer)
  } else {
    const { nativeImage } = await import('electron')
    const image = nativeImage.createFromBuffer(buffer)
    if (image.isEmpty()) {
      throw new AppError('server', '生图服务返回的图片无法识别')
    }
    png = image.toPNG()
  }

  assertPng(png)
  return png
}

async function arkError(response: Response): Promise<AppError> {
  const fallback = httpError(response.status)

  try {
    const text = await response.text()
    const parsed = JSON.parse(text) as { error?: { message?: string } }
    const message = parsed.error?.message?.trim()
    if (message) return new AppError(fallback.code, message)
  } catch {
    // 响应体不是 JSON，沿用状态码对应的通用文案
  }

  return fallback
}

export function createArkAdapter(deps: AdapterDeps = {}): ImageAdapter {
  const fetchImpl = deps.fetchImpl ?? fetch

  return {
    async generate({ profile, prompt, negativePrompt, signal, onProgress }: ImageAdapterGenerateParams) {
      const model = (profile.model ?? '').trim()
      if (!model) throw new AppError('server', DEFAULT_MODEL_HINT)

      const url = `${trimBase(profile.baseUrl)}/images/generations`
      const negative = negativePrompt ?? profile.negativePrompt
      const fullPrompt = negative
        ? `${prompt}\n\n避免出现：${negative}`
        : prompt

      const body: Record<string, unknown> = {
        model,
        prompt: fullPrompt,
        size: `${profile.width}x${profile.height}`,
        response_format: 'b64_json',
        watermark: false,
        sequential_image_generation: 'disabled'
      }

      onProgress?.(5, '准备请求')

      try {
        const response = await fetchImpl(url, {
          method: 'POST',
          headers: headers(profile.apiKey),
          body: JSON.stringify(body),
          signal
        })

        if (!response.ok) throw await arkError(response)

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

        onProgress?.(85, '转换为 PNG')
        const png = await toPng(buffer, deps.toPng)
        const size = assertPng(png)
        onProgress?.(100, '完成')
        return { png, ...size }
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
        if (response.ok) return { ok: true, message: '连接成功' }
        // 方舟部分接入点未开放 /models 列表，404/405 说明域名与路径可达
        if (response.status === 404 || response.status === 405) {
          return { ok: true, message: '接口可达（该服务未提供模型列表）' }
        }
        return { ok: false, message: httpError(response.status).message }
      } catch (error) {
        return { ok: false, message: mapFetchError(error).message }
      }
    },

    async interrupt() {
      // 方舟图片接口没有中断端点
    }
  }
}
