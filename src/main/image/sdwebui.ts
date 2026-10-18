import { AppError, errorMessage, httpError, mapFetchError } from '../errors'
import { assertPng } from './png'
import type { AdapterDeps, ImageAdapter } from './types'

const delayDefault = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms))

function trimBase(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, '')
}

export function createSdWebuiAdapter(deps: AdapterDeps = {}): ImageAdapter {
  const fetchImpl = deps.fetchImpl ?? fetch
  const delay = deps.delay ?? delayDefault

  return {
    async generate({ profile, prompt, negativePrompt, signal, onProgress }) {
      const base = trimBase(profile.baseUrl)
      onProgress?.(5, '提交任务')

      try {
        const pending = fetchImpl(`${base}/sdapi/v1/txt2img`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            prompt,
            negative_prompt: negativePrompt ?? profile.negativePrompt ?? '',
            width: profile.width,
            height: profile.height,
            steps: profile.steps,
            sampler_name: profile.sampler || 'Euler a',
            batch_size: 1,
            n_iter: 1
          }),
          signal
        })

        let settled = false
        let finished = false
        void pending.then(
          () => {
            settled = true
          },
          () => {
            settled = true
          }
        )

        const poll = async (): Promise<void> => {
          while (!settled && !signal.aborted) {
            await delay(800)
            if (signal.aborted) return
            try {
              const response = await fetchImpl(`${base}/sdapi/v1/progress`, { signal })
              if (!response.ok) continue
              const data = (await response.json()) as {
                progress?: number
                state?: { sampling_step?: number; sampling_steps?: number }
              }
              const percent = Math.min(90, Math.round((data.progress ?? 0) * 90))
              const step = data.state?.sampling_step
              const total = data.state?.sampling_steps
              if (!finished) {
                onProgress?.(
                  percent,
                  step && total ? `采样 ${step}/${total}` : '生成中'
                )
              }
            } catch {
              // 进度查询失败不影响主请求
            }
          }
        }

        void poll()

        const response = await pending
        if (!response.ok) throw httpError(response.status)

        const json = (await response.json()) as { images?: string[] }
        const raw = json.images?.[0]
        if (!raw) throw new AppError('server', '生图服务没有返回图片')

        const base64 = raw.replace(/^data:image\/[a-z+]+;base64,/, '')
        const buffer = Buffer.from(base64, 'base64')
        const size = assertPng(buffer)
        finished = true
        onProgress?.(100, '完成')
        return { png: buffer, ...size }
      } catch (error) {
        if (signal.aborted) throw new AppError('aborted', errorMessage('aborted'))
        throw mapFetchError(error)
      }
    },

    async testConnection(profile) {
      try {
        const response = await fetchImpl(
          `${trimBase(profile.baseUrl)}/sdapi/v1/options`
        )
        return response.ok
          ? { ok: true, message: '连接成功' }
          : { ok: false, message: httpError(response.status).message }
      } catch (error) {
        return { ok: false, message: mapFetchError(error).message }
      }
    },

    async interrupt(profile) {
      await fetchImpl(`${trimBase(profile.baseUrl)}/sdapi/v1/interrupt`, {
        method: 'POST'
      }).catch(() => undefined)
    }
  }
}
