import type { Sticker } from '../../shared/types'
import { STICKER_PROMPT_LIMIT } from '../../shared/types'

function cardLine(sticker: Sticker): string {
  const parts = [`- ${sticker.name.trim()}`]
  const emotion = (sticker.emotion ?? []).map((item) => item.trim()).filter(Boolean)
  if (emotion.length > 0) parts.push(`情绪：${emotion.join('、')}`)
  const description = (sticker.description ?? '').trim()
  if (description) parts.push(`画面：${description}`)
  const scene = (sticker.scene ?? '').trim()
  if (scene) parts.push(`适用：${scene}`)
  return parts.join('｜')
}

export function buildStickerInstruction(stickers: Sticker[]): string {
  const seen = new Set<string>()
  const unique: Sticker[] = []
  for (const sticker of stickers) {
    const name = sticker.name.trim()
    if (!name || seen.has(name)) continue
    seen.add(name)
    unique.push({ ...sticker, name })
  }

  const ranked = unique
    .map((sticker, index) => ({
      sticker,
      index,
      captioned: Boolean((sticker.description ?? '').trim() || (sticker.emotion ?? []).length > 0),
      own: sticker.source === 'user'
    }))
    .sort((a, b) => {
      if (a.captioned !== b.captioned) return a.captioned ? -1 : 1
      if (a.own !== b.own) return a.own ? -1 : 1
      return a.index - b.index
    })
    .slice(0, STICKER_PROMPT_LIMIT)
    .map((item) => item.sticker)

  if (ranked.length === 0) return ''

  return [
    '你可以用表情包表达情绪。以下是可用表情包，每行说明了它的情绪、画面和适用场景：',
    ...ranked.map(cardLine),
    '用法要求：',
    '1. 只在情绪或语气明显时才配一个表情包，判断暧昧或平淡时不要用，不要每条回复都配。',
    '2. 每轮最多插入一个标记，格式为 [sticker:名称]。名称必须照抄列表里「- 」后面的完整名称（有编号就带上编号，如 01-早呀），不要用情绪词代替名称，也不要自己编名字。',
    '3. 同一个表情包不要连续两轮使用。',
    '4. 标记单独放在句尾，不要添加解释。',
    '5. 列表里没有合适的表情包就不发，不要硬凑。'
  ].join('\n')
}
