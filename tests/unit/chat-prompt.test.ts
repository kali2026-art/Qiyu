import { describe, expect, it } from 'vitest'
import { buildStickerInstruction } from '../../src/main/chat/prompt'
import type { Sticker } from '../../src/shared/types'

function sticker(index: number): Sticker {
  return {
    id: `s${index}`,
    name: `表情${index}`,
    source: 'builtin',
    file: `${index}.png`
  }
}

describe('buildStickerInstruction', () => {
  it('没有表情包时返回空字符串', () => {
    expect(buildStickerInstruction([])).toBe('')
  })

  it('说明标记格式并列出名称', () => {
    const result = buildStickerInstruction([sticker(1), sticker(2)])

    expect(result).toContain('[sticker:名称]')
    expect(result).toContain('表情1')
    expect(result).toContain('表情2')
  })

  it('名称最多 40 个且去重', () => {
    const many: Sticker[] = []
    for (let index = 0; index < 45; index += 1) many.push(sticker(index))
    many.push(sticker(1))

    const result = buildStickerInstruction(many)

    expect(result).toContain('表情39')
    expect(result).not.toContain('表情40')
    expect(result.match(/表情1、/g)).toHaveLength(1)
  })
})
