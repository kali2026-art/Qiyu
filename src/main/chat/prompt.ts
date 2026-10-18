import type { Sticker } from '../../shared/types'
import { STICKER_PROMPT_LIMIT } from '../../shared/types'

export function buildStickerInstruction(stickers: Sticker[]): string {
  const names = Array.from(
    new Set(stickers.map((sticker) => sticker.name.trim()).filter(Boolean))
  ).slice(0, STICKER_PROMPT_LIMIT)

  if (names.length === 0) return ''

  return [
    '你可以用表情包表达情绪。',
    `可用表情包：${names.join('、')}。`,
    '需要时在回复中插入一个 [sticker:名称] 标记，名称必须来自上面的列表，每轮最多一个。'
  ].join('\n')
}
