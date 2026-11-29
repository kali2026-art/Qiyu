import { describe, expect, it } from 'vitest'
import {
  cleanVoiceText,
  voiceMediaUrl,
  voiceTextLength
} from '../../src/shared/voice'

describe('cleanVoiceText', () => {
  it('去掉粗体、行内代码与表情包标记', () => {
    expect(cleanVoiceText('**你好**，`code` [sticker:满足]')).toBe('你好，')
  })

  it('去掉代码块、图片与裸链接', () => {
    expect(
      cleanVoiceText('看这里\n```js\nconst a = 1\n```\n![图](a.png) 还有 https://example.com')
    ).toBe('看这里 还有')
  })

  it('保留链接文字', () => {
    expect(cleanVoiceText('[官方文档](https://example.com) 里写了')).toBe(
      '官方文档 里写了'
    )
  })

  it('去掉标题、引用与列表前缀', () => {
    expect(cleanVoiceText('# 标题\n> 引用\n- 第一项\n2. 第二项')).toBe(
      '标题 引用 第一项 第二项'
    )
  })

  it('合并空白并丢弃无文字的行', () => {
    expect(cleanVoiceText('  第一行  \n\n  ***  \n第二行  ')).toBe('第一行 第二行')
  })

  it('空输入返回空串', () => {
    expect(cleanVoiceText('')).toBe('')
    expect(cleanVoiceText('```\nonly code\n```')).toBe('')
  })
})

describe('voiceTextLength', () => {
  it('统计清洗后的非空白字符', () => {
    expect(voiceTextLength('你好，世界')).toBe(5)
    expect(voiceTextLength(' 你 好 \n 世界 ')).toBe(4)
  })

  it('只有标记与代码时长度为 0', () => {
    expect(voiceTextLength('[sticker:满足]')).toBe(0)
  })
})

describe('voiceMediaUrl', () => {
  it('编码文件名', () => {
    expect(voiceMediaUrl('a b.wav')).toBe('media://voice/a%20b.wav')
  })
})
