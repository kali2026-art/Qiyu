import type { StickerCaptionInput } from '../../shared/types'
import {
  STICKER_CAPTION_MAX_EMOTIONS,
  STICKER_CAPTION_TEXT_MAX,
  STICKER_CAPTION_TIMEOUT_MS
} from '../../shared/types'
import { AppError, mapFetchError, mapHttpStatus } from '../errors'

export interface StickerCaptionProfile {
  baseUrl: string
  model: string
  apiKey: string
}

export interface CaptionStickerOptions {
  file: string
  profile: StickerCaptionProfile
  encode: (file: string) => Promise<string>
  fetchImpl?: typeof fetch
}

const CAPTION_PROMPT = [
  '你是表情包分析助手。请观察这张表情包图片，用中文给出结构化标签。',
  '要求：',
  '1. description：一句话说明画面内容，以及它在聊天里表达什么意思，不超过 50 字。',
  '2. emotion：图片传达的情绪，1-3 个，每个不超过 6 字（如 开心、无语、震惊、委屈）。',
  '3. scene：最适合在什么聊天场景使用，不超过 24 字（如 对方迟到时、被夸后害羞）。',
  '只输出 JSON，不要代码块，不要解释：',
  '{"description":"...","emotion":["..."],"scene":"..."}'
].join('\n')

const SCENE_MAX = 40
const EMOTION_MAX = 8

function clampText(value: string, limit: number): string {
  const text = value.replace(/\s+/g, ' ').trim()
  return Array.from(text).slice(0, limit).join('')
}

function normalizeEmotion(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const result: string[] = []
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const value = clampText(item.replace(/^[#\s]+/, ''), EMOTION_MAX)
    if (!value || result.includes(value)) continue
    result.push(value)
    if (result.length >= STICKER_CAPTION_MAX_EMOTIONS) break
  }
  return result
}

function extractJson(text: string): Record<string, unknown> | null {
  const unfenced = text
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim()
  const start = unfenced.indexOf('{')
  const end = unfenced.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  try {
    const parsed = JSON.parse(unfenced.slice(start, end + 1)) as unknown
    return parsed && typeof parsed === 'object'
      ? (parsed as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

export function parseCaptionResponse(raw: string): StickerCaptionInput {
  const json = extractJson(raw)
  if (json) {
    const description = clampText(
      typeof json.description === 'string' ? json.description : '',
      STICKER_CAPTION_TEXT_MAX
    )
    const scene = clampText(
      typeof json.scene === 'string' ? json.scene : '',
      SCENE_MAX
    )
    const emotion = normalizeEmotion(json.emotion)
    if (description || emotion.length > 0 || scene) {
      return { description: description || '表情包', emotion, scene }
    }
  }

  const fallback = clampText(
    raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, ''),
    STICKER_CAPTION_TEXT_MAX
  )
  return { description: fallback || '表情包', emotion: [], scene: '' }
}

export async function captionStickerImage(
  options: CaptionStickerOptions
): Promise<StickerCaptionInput> {
  const fetchImpl = options.fetchImpl ?? fetch
  const dataUrl = await options.encode(options.file)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), STICKER_CAPTION_TIMEOUT_MS)

  try {
    const response = await fetchImpl(
      `${options.profile.baseUrl.replace(/\/+$/, '')}/chat/completions`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${options.profile.apiKey}`
        },
        body: JSON.stringify({
          model: options.profile.model,
          stream: false,
          temperature: 0.2,
          max_tokens: 400,
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: CAPTION_PROMPT },
                { type: 'image_url', image_url: { url: dataUrl } }
              ]
            }
          ]
        }),
        signal: controller.signal
      }
    )

    if (!response.ok) {
      throw new AppError(mapHttpStatus(response.status), `HTTP ${response.status}`)
    }

    const json = (await response.json()) as {
      choices?: Array<{ message?: { content?: unknown } }>
    }
    const content = json.choices?.[0]?.message?.content
    if (typeof content !== 'string' || !content.trim()) {
      throw new AppError('server', '视觉模型未返回内容')
    }
    return parseCaptionResponse(content)
  } catch (error) {
    if (controller.signal.aborted) {
      throw new AppError('network', '视觉模型请求超时，请稍后重试')
    }
    throw mapFetchError(error)
  } finally {
    clearTimeout(timer)
  }
}
