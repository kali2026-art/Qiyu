import type { Sticker } from './types'

export type StickerSegment =
  | { type: 'text'; text: string }
  | { type: 'sticker'; sticker: Sticker }

export interface ParseStickerOptions {
  stickers: Sticker[]
  streaming?: boolean
}

const STICKER_OPEN = '[sticker:'
const STICKER_PENDING_MAX = 30
const STICKER_PATTERN = /(```[\s\S]*?```|`[^`\n]*`)|\[sticker:([^\]\n]{1,32})\]/gi

/**
 * 归一化名称：去掉编号前缀（如 `01-早呀` 的 `01-`）与标点空白，
 * 用于容错模型漏写编号或改写标点的情况。
 */
export function normalizeStickerName(value: string): string {
  return value
    .toLowerCase()
    .replace(/^\s*\d+\s*[-_.、)）:：]\s*/, '')
    .replace(/[\s\-_—·、,，.。:：;；!！?？"'“”‘’（）()【】[\]]/g, '')
}

export type StickerResolver = (name: string) => Sticker | undefined

/**
 * 名称解析：先精确匹配（大小写不敏感），再按归一化名称匹配。
 * 归一化后多个表情包重名时不猜测，直接放弃，避免发错图。
 */
export function createStickerResolver(stickers: Sticker[]): StickerResolver {
  const exact = new Map<string, Sticker>()
  const loose = new Map<string, Sticker | null>()

  for (const sticker of stickers) {
    const name = sticker.name.trim()
    if (!name) continue
    exact.set(name.toLowerCase(), sticker)

    const key = normalizeStickerName(name)
    if (!key) continue
    const existing = loose.get(key)
    if (existing === undefined) loose.set(key, sticker)
    else if (existing !== sticker) loose.set(key, null)
  }

  return (name) => {
    const token = name.trim()
    if (!token) return undefined
    const hit = exact.get(token.toLowerCase())
    if (hit) return hit
    const key = normalizeStickerName(token)
    if (!key) return undefined
    return loose.get(key) ?? undefined
  }
}

/**
 * 流式输出时，末尾可能只收到 `[sticker:微`。
 * 未闭合且不超过 30 个字符、且没有换行时先隐藏，避免半截标记闪烁。
 */
function stripPendingMarker(text: string): string {
  const index = text.toLowerCase().lastIndexOf(STICKER_OPEN)
  if (index === -1) return text

  const rest = text.slice(index + STICKER_OPEN.length)
  if (rest.includes(']') || rest.includes('\n') || rest.length > STICKER_PENDING_MAX) {
    return text
  }

  return text.slice(0, index)
}

export function parseStickerTokens(
  text: string,
  { stickers, streaming = false }: ParseStickerOptions
): StickerSegment[] {
  if (!text) return []

  const source = streaming ? stripPendingMarker(text) : text
  const resolve = createStickerResolver(stickers)

  const segments: StickerSegment[] = []
  let cursor = 0
  let match: RegExpExecArray | null

  STICKER_PATTERN.lastIndex = 0
  while ((match = STICKER_PATTERN.exec(source)) !== null) {
    // 围栏代码块、行内代码按普通文本处理
    if (match[2] === undefined) continue

    const name = match[2].trim()
    const sticker = resolve(name)

    if (match.index > cursor) {
      segments.push({ type: 'text', text: source.slice(cursor, match.index) })
    }
    // 名称对不上（例如表情包已被删除）时直接剔除标记，避免露出原始文本
    if (sticker) segments.push({ type: 'sticker', sticker })
    cursor = match.index + match[0].length
  }

  if (cursor < source.length) {
    segments.push({ type: 'text', text: source.slice(cursor) })
  }

  return segments
}
