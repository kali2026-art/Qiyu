import type { Sticker } from '@shared/types'

export function stickerUrl(sticker: Sticker): string {
  const scope = sticker.source === 'builtin' ? 'builtin' : 'user'
  return `media://stickers/${scope}/${encodeURIComponent(sticker.file)}`
}
