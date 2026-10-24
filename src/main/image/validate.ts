import type {
  ImageProfileInput,
  ImageProvider
} from '../../shared/types'
import {
  IMAGE_SIZE_MAX,
  IMAGE_SIZE_MIN,
  IMAGE_SIZE_STEP
} from '../../shared/types'

const PROVIDERS: ImageProvider[] = ['openai', 'ark', 'sdwebui', 'comfyui']

/** 火山方舟 Seedream 要求总像素不低于该值（约等于 1024×900） */
const ARK_MIN_PIXELS = 921600

export interface CleanImageProfileInput {
  id?: string
  name: string
  provider: ImageProvider
  baseUrl: string
  model?: string
  width: number
  height: number
  steps: number
  sampler?: string
  negativePrompt?: string
}

function assertSize(value: number): number {
  const size = Math.floor(value)
  if (
    !Number.isFinite(size) ||
    size < IMAGE_SIZE_MIN ||
    size > IMAGE_SIZE_MAX ||
    size % IMAGE_SIZE_STEP !== 0
  ) {
    throw new Error('尺寸需为 64 的倍数，且在 256–2048 之间')
  }
  return size
}

export function validateImageProfileInput(
  input: ImageProfileInput
): CleanImageProfileInput {
  const name = input.name.trim()
  const baseUrl = input.baseUrl.trim().replace(/\/+$/, '')
  const provider = input.provider

  if (name.length < 1 || name.length > 30) {
    throw new Error('配置名称需为 1–30 个字符')
  }
  if (!PROVIDERS.includes(provider)) {
    throw new Error('不支持的生图服务')
  }
  if (!baseUrl) {
    throw new Error('请填写 Base URL')
  }

  const width = assertSize(input.width)
  const height = assertSize(input.height)
  if (provider === 'ark' && width * height < ARK_MIN_PIXELS) {
    throw new Error('火山方舟要求总像素不少于 921600，例如 1024×1024')
  }
  const steps = Math.floor(input.steps)
  if (!Number.isFinite(steps) || steps < 1 || steps > 150) {
    throw new Error('采样步数需在 1–150 之间')
  }

  const negativePrompt = (input.negativePrompt ?? '').trim()
  if (negativePrompt.length > 2000) {
    throw new Error('负面提示词不能超过 2000 个字符')
  }

  return {
    id: input.id,
    name,
    provider,
    baseUrl,
    model: (input.model ?? '').trim() || undefined,
    width,
    height,
    steps,
    sampler: (input.sampler ?? '').trim() || undefined,
    negativePrompt: negativePrompt || undefined
  }
}
