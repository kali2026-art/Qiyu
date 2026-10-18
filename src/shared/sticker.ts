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
  const byName = new Map(
    stickers.map((sticker) => [sticker.name.trim().toLowerCase(), sticker])
  )

  const segments: StickerSegment[] = []
  let cursor = 0
  let match: RegExpExecArray | null

  STICKER_PATTERN.lastIndex = 0
  while ((match = STICKER_PATTERN.exec(source)) !== null) {
    const name = match[2]?.trim()
    const sticker = name ? byName.get(name.toLowerCase()) : undefined

    // 围栏代码块、行内代码与未知名称都按普通文本处理
    if (!sticker) continue

    if (match.index > cursor) {
      segments.push({ type: 'text', text: source.slice(cursor, match.index) })
    }
    segments.push({ type: 'sticker', sticker })
    cursor = match.index + match[0].length
  }

  if (cursor < source.length) {
    segments.push({ type: 'text', text: source.slice(cursor) })
  }

  return segments
}
