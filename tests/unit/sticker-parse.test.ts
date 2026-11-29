import { describe, expect, it } from 'vitest'
import { parseStickerTokens } from '../../src/shared/sticker'
import type { Sticker } from '../../src/shared/types'

const sticker = (name: string): Sticker => ({
  id: `id:${name}`,
  name,
  source: 'builtin',
  file: `${name}.png`
})

const stickers = [sticker('微笑'), sticker('Smile')]

describe('parseStickerTokens', () => {
  it('没有标记时返回单个文本片段', () => {
    expect(parseStickerTokens('你好', { stickers })).toEqual([
      { type: 'text', text: '你好' }
    ])
  })

  it('把已知名称解析为表情包片段', () => {
    const result = parseStickerTokens('好的[sticker:微笑]收到', { stickers })

    expect(result).toHaveLength(3)
    expect(result[0]).toEqual({ type: 'text', text: '好的' })
    expect(result[1]).toMatchObject({ type: 'sticker', sticker: { name: '微笑' } })
    expect(result[2]).toEqual({ type: 'text', text: '收到' })
  })

  it('名称大小写不敏感并保留配置中的写法', () => {
    const result = parseStickerTokens('[sticker:smile]', { stickers })

    expect(result).toHaveLength(1)
    expect(result[0]).toMatchObject({ type: 'sticker', sticker: { name: 'Smile' } })
  })

  it('未知名称被剔除', () => {
    expect(parseStickerTokens('前面[sticker:未知]后面', { stickers })).toEqual([
      { type: 'text', text: '前面' },
      { type: 'text', text: '后面' }
    ])
  })

  it('名称漏写编号前缀时按归一化名称匹配', () => {
    const owned = [sticker('01-早呀'), sticker('mmexport1792')]
    const result = parseStickerTokens('早[sticker:早呀]', { stickers: owned })

    expect(result[1]).toMatchObject({
      type: 'sticker',
      sticker: { name: '01-早呀' }
    })
  })

  it('归一化后重名时不猜测', () => {
    const owned = [sticker('01-早呀'), sticker('02-早呀')]

    expect(parseStickerTokens('[sticker:早呀]', { stickers: owned })).toEqual([])
  })

  it('跳过行内代码', () => {
    const text = '用 `[sticker:微笑]` 表示'
    expect(parseStickerTokens(text, { stickers })).toEqual([{ type: 'text', text }])
  })

  it('跳过围栏代码块', () => {
    const text = '```\n[sticker:微笑]\n```'
    expect(parseStickerTokens(text, { stickers })).toEqual([{ type: 'text', text }])
  })

  it('流式时缓冲未闭合的标记', () => {
    expect(parseStickerTokens('好的[sticker:微', { stickers, streaming: true })).toEqual([
      { type: 'text', text: '好的' }
    ])
  })

  it('流式缓冲超过 30 个字符时不再缓冲', () => {
    const text = `好的[sticker:${'微'.repeat(31)}`

    expect(parseStickerTokens(text, { stickers, streaming: true })).toEqual([
      { type: 'text', text }
    ])
  })

  it('流式缓冲遇到换行时不再缓冲', () => {
    const text = '好的[sticker:微\n下一行'

    expect(parseStickerTokens(text, { stickers, streaming: true })).toEqual([
      { type: 'text', text }
    ])
  })

  it('空字符串返回空数组', () => {
    expect(parseStickerTokens('', { stickers })).toEqual([])
  })
})
