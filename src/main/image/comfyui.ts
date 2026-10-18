import { randomUUID } from 'node:crypto'
import {
  IMAGE_POLL_IDLE_MS,
  IMAGE_TIMEOUT_MS
} from '../../shared/types'
import { AppError, errorMessage, httpError, mapFetchError } from '../errors'
import { assertPng } from './png'
import { buildTxt2ImgWorkflow } from './comfyWorkflow'
import type { AdapterDeps, ImageAdapter } from './types'

const delayDefault = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms))

function trimBase(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, '')
}

interface ComfyImage {
  filename: string
  subfolder?: string
  type?: string
}

export function createComfyuiAdapter(deps: AdapterDeps = {}): ImageAdapter {
  const fetchImpl = deps.fetchImpl ?? fetch
  const delay = deps.delay ?? delayDefault
  const now = deps.now ?? (() => Date.now())

  return {
    async generate({ profile, prompt, negativePrompt, signal, onProgress }) {
      const base = trimBase(profile.baseUrl)

      try {
        onProgress?.(5, '提交任务')

        const workflow = buildTxt2ImgWorkflow({
          checkpoint: profile.model || 'v1-5-pruned-emaonly.safetensors',
          prompt,
          negativePrompt: negativePrompt ?? profile.negativePrompt ?? '',
          width: profile.width,
          height: profile.height,
          steps: profile.steps,
          sampler: profile.sampler || 'euler',
          seed: Math.floor(Math.random() * 1_000_000_000)
        })

        const submit = await fetchImpl(`${base}/prompt`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ prompt: workflow, client_id: randomUUID() }),
          signal
        })

        if (!submit.ok) throw httpError(submit.status)

        const { prompt_id: promptId } = (await submit.json()) as {
          prompt_id?: string
        }
        if (!promptId) throw new AppError('server', 'ComfyUI 没有返回任务 ID')

        const startedAt = now()
        let lastChangeAt = startedAt
        let lastStatus = ''

        for (;;) {
          await delay(1000)
          if (signal.aborted) throw new AppError('aborted', errorMessage('aborted'))

          const historyResponse = await fetchImpl(
            `${base}/history/${promptId}`,
            { signal }
          )

          if (historyResponse.ok) {
            const history = (await historyResponse.json()) as Record<
              string,
              {
                status?: { status_str?: string; messages?: unknown[] }
                outputs?: Record<string, { images?: ComfyImage[] }>
              }
            >
            const entry = history[promptId]

            if (entry?.status?.status_str === 'error') {
              throw new AppError('server', 'ComfyUI 执行失败，请检查工作流与模型')
            }

            const image = entry?.outputs
              ? Object.values(entry.outputs)
                  .flatMap((output) => output.images ?? [])
                  .find((item) => item.type === 'output' || !item.type)
              : undefined

            if (image) {
              onProgress?.(90, '下载图片')
              const query = new URLSearchParams({
                filename: image.filename,
                subfolder: image.subfolder ?? '',
                type: image.type ?? 'output'
              })
              const download = await fetchImpl(`${base}/view?${query.toString()}`, {
                signal
              })
              if (!download.ok) throw new AppError('server', '图片下载失败')

              const buffer = Buffer.from(await download.arrayBuffer())
              const size = assertPng(buffer)
              onProgress?.(100, '完成')
              return { png: buffer, ...size }
            }

            const statusText = JSON.stringify(entry?.status ?? {})
            if (statusText !== lastStatus) {
              lastStatus = statusText
              lastChangeAt = now()
            }
          }

          const elapsed = now() - startedAt
          if (elapsed > IMAGE_TIMEOUT_MS) {
            throw new AppError('network', '生图超时，请重试')
          }
          if (now() - lastChangeAt > IMAGE_POLL_IDLE_MS) {
            throw new AppError('network', 'ComfyUI 超过 60 秒没有进展')
          }

          onProgress?.(
            Math.min(85, 10 + Math.floor(elapsed / 2000) * 5),
            '生成中'
          )
        }
      } catch (error) {
        if (signal.aborted) throw new AppError('aborted', errorMessage('aborted'))
        throw mapFetchError(error)
      }
    },

    async testConnection(profile) {
      try {
        const response = await fetchImpl(`${trimBase(profile.baseUrl)}/system_stats`)
        return response.ok
          ? { ok: true, message: '连接成功' }
          : { ok: false, message: httpError(response.status).message }
      } catch (error) {
        return { ok: false, message: mapFetchError(error).message }
      }
    },

    async interrupt(profile) {
      await fetchImpl(`${trimBase(profile.baseUrl)}/interrupt`, {
        method: 'POST'
      }).catch(() => undefined)
    },

    async listCheckpoints(profile) {
      const response = await fetchImpl(
        `${trimBase(profile.baseUrl)}/object_info/CheckpointLoaderSimple`
      )
      if (!response.ok) throw httpError(response.status)

      const json = (await response.json()) as Record<string, unknown>
      const node = json.CheckpointLoaderSimple as
        | {
            input?: {
              required?: { ckpt_name?: [unknown, unknown] }
            }
          }
        | undefined
      const names = node?.input?.required?.ckpt_name?.[0]
      return Array.isArray(names)
        ? names.filter((name): name is string => typeof name === 'string')
        : []
    }
  }
}
