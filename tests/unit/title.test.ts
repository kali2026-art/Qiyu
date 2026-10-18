import { describe, expect, it } from 'vitest'
import { deriveTitle } from '../../src/main/chat/title'

describe('deriveTitle', () => {
  it('压缩换行与连续空白', () => {
    expect(
      deriveTitle({ kind: 'text', content: '  你好\n\n世界   呀  ' })
    ).toBe('你好 世界 呀')
  })

  it('只取前 30 个字符', () => {
    const title = deriveTitle({ kind: 'text', content: '字'.repeat(50) })

    expect(title).toHaveLength(30)
    expect(title).toBe('字'.repeat(30))
  })

  it('表情包使用名称作为标题', () => {
    expect(
      deriveTitle({ kind: 'sticker', content: '', stickerName: '微笑' })
    ).toBe('表情包：微笑')
  })

  it('表情包缺少名称时使用占位名', () => {
    expect(deriveTitle({ kind: 'sticker', content: '' })).toBe('表情包：未命名')
  })

  it('空内容回退到默认标题', () => {
    expect(deriveTitle({ kind: 'text', content: ' \n\t ' })).toBe('新对话')
  })
})
