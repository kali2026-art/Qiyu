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

  it('说明标记格式并逐个列出名称', () => {
    const result = buildStickerInstruction([sticker(1), sticker(2)])

    expect(result).toContain('[sticker:名称]')
    expect(result).toContain('- 表情1')
    expect(result).toContain('- 表情2')
  })

  it('名称最多 40 个且去重', () => {
    const many: Sticker[] = []
    for (let index = 0; index < 45; index += 1) many.push(sticker(index))
    many.push(sticker(1))

    const result = buildStickerInstruction(many)

    expect(result).toContain('表情39')
    expect(result).not.toContain('表情40')
    expect(result.match(/^- 表情1$/gm)).toHaveLength(1)
  })

  it('带语义卡的表情包排在前面并展开标签', () => {
    const plain = sticker(1)
    const captioned: Sticker = {
      ...sticker(2),
      description: '小猫竖起大拇指',
      emotion: ['开心', '赞同'],
      scene: '对方说得对时'
    }

    const lines = buildStickerInstruction([plain, captioned]).split('\n')
    const plainIndex = lines.indexOf('- 表情1')
    const captionedIndex = lines.findIndex((line) => line.startsWith('- 表情2'))

    expect(captionedIndex).toBeGreaterThan(-1)
    expect(captionedIndex).toBeLessThan(plainIndex)
    expect(lines[captionedIndex]).toBe(
      '- 表情2｜情绪：开心、赞同｜画面：小猫竖起大拇指｜适用：对方说得对时'
    )
  })

  it('同样已标注时优先推荐用户导入的表情包', () => {
    const builtin: Sticker = {
      ...sticker(1),
      description: '微笑',
      emotion: ['友好'],
      scene: ''
    }
    const own: Sticker = {
      ...sticker(2),
      source: 'user',
      description: '坏笑',
      emotion: ['狡黠'],
      scene: ''
    }

    const lines = buildStickerInstruction([builtin, own]).split('\n')
    const ownIndex = lines.findIndex((line) => line.startsWith('- 表情2'))
    const builtinIndex = lines.findIndex((line) => line.startsWith('- 表情1'))

    expect(ownIndex).toBeLessThan(builtinIndex)
  })
})
