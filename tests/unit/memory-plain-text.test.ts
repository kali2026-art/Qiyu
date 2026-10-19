import { describe, expect, it } from 'vitest'
import { messagePlainText } from '../../src/renderer/src/lib/plainText'

describe('messagePlainText', () => {
  it('去掉标题标记', () => {
    expect(messagePlainText('## 小节标题')).toBe('小节标题')
  })

  it('去掉强调与行内代码标记', () => {
    expect(messagePlainText('用 **TypeScript** 和 `vitest` 写测试')).toBe(
      '用 TypeScript 和 vitest 写测试'
    )
  })

  it('代码围栏保留代码正文', () => {
    expect(messagePlainText('示例：\n```ts\nconst a = 1\n```')).toBe('示例： const a = 1')
  })

  it('链接保留文字、图片整体丢弃', () => {
    expect(messagePlainText('见 [文档](https://example.test) ![图](a.png)')).toBe('见 文档')
  })

  it('去掉列表与引用标记', () => {
    expect(messagePlainText('- 甲\n- 乙\n> 丙')).toBe('甲 乙 丙')
  })

  it('去掉表情包标记', () => {
    expect(messagePlainText('好呀[sticker:开心]')).toBe('好呀')
  })

  it('压缩空白并返回空串', () => {
    expect(messagePlainText('  第一行\n\n第二行   ')).toBe('第一行 第二行')
    expect(messagePlainText(' \n\t ')).toBe('')
  })
})
