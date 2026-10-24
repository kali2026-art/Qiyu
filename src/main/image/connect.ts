import type { ImageProfileInput, ImageProfileSecret } from '../../shared/types'
import { mapFetchError } from '../errors'
import { createAdapter } from './index'
import type { AdapterDeps } from './types'

function trimBase(value: string): string {
  return value.trim().replace(/\/+$/, '')
}

export function resolveImageInput(
  input: ImageProfileInput,
  stored: ImageProfileSecret | null
): ImageProfileSecret {
  return {
    provider: input.provider,
    baseUrl: trimBase(input.baseUrl),
    model: (input.model ?? '').trim() || undefined,
    apiKey: (input.apiKey ?? '').trim() || stored?.apiKey || '',
    width: input.width,
    height: input.height,
    steps: input.steps,
    sampler: (input.sampler ?? '').trim() || undefined,
    negativePrompt: (input.negativePrompt ?? '').trim() || undefined
  }
}

export async function testImageConnection(
  profile: ImageProfileSecret,
  deps: AdapterDeps = {}
): Promise<{ ok: boolean; message: string }> {
  if ((profile.provider === 'openai' || profile.provider === 'ark') && !profile.apiKey) {
    return { ok: false, message: '请填写 API Key' }
  }

  return createAdapter(profile.provider, deps).testConnection(profile)
}

export async function listComfyCheckpoints(
  profile: ImageProfileSecret,
  deps: AdapterDeps = {}
): Promise<{ ok: boolean; checkpoints: string[]; message?: string }> {
  if (profile.provider !== 'comfyui') {
    return { ok: false, checkpoints: [], message: '仅 ComfyUI 支持拉取模型列表' }
  }

  const adapter = createAdapter('comfyui', deps)
  if (!adapter.listCheckpoints) {
    return { ok: false, checkpoints: [], message: '当前适配器不支持拉取模型列表' }
  }

  try {
    const checkpoints = await adapter.listCheckpoints(profile)
    return checkpoints.length > 0
      ? { ok: true, checkpoints }
      : {
          ok: false,
          checkpoints: [],
          message: '没有读到 checkpoint，请确认 ComfyUI 已加载模型'
        }
  } catch (error) {
    return { ok: false, checkpoints: [], message: mapFetchError(error).message }
  }
}
