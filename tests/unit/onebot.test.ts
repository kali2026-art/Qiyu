import { describe, expect, it } from 'vitest'
import { parseQqMessage, splitQqText } from '../../src/main/qq/onebot'

describe('parseQqMessage', () => {
  it('解析 CQ 码字符串并识别 @ 自己', () => {
    const parsed = parseQqMessage(
      '[CQ:reply,id=-1][CQ:at,qq=10001] 你好，[CQ:image,file=a.png]',
      '10001'
    )

    expect(parsed.mentionsSelf).toBe(true)
    expect(parsed.text).toBe('你好，[图片]')
  })

  it('非自己的 @ 保留为文本，@全体成员 转为提示', () => {
    const parsed = parseQqMessage(
      '[CQ:at,qq=20002] [CQ:at,qq=all] 在吗',
      '10001'
    )

    expect(parsed.mentionsSelf).toBe(false)
    expect(parsed.text).toBe('@20002 @全体成员 在吗')
  })

  it('解析消息段数组', () => {
    const parsed = parseQqMessage(
      [
        { type: 'at', data: { qq: '10001' } },
        { type: 'text', data: { text: ' 来个表情' } },
        { type: 'face', data: { id: '1' } },
        { type: 'record', data: {} }
      ],
      '10001'
    )

    expect(parsed.mentionsSelf).toBe(true)
    expect(parsed.text).toBe('来个表情[表情][语音]')
  })

  it('解码 CQ 转义并压缩空白', () => {
    const parsed = parseQqMessage('a&#91;b&#93;&#44;c&amp;d   e', '1')

    expect(parsed.text).toBe('a[b],c&d e')
  })

  it('非字符串或数组时返回空文本', () => {
    expect(parseQqMessage(undefined, '1')).toEqual({
      text: '',
      mentionsSelf: false
    })
  })
})

describe('splitQqText', () => {
  it('短文本不切分', () => {
    expect(splitQqText('你好')).toEqual(['你好'])
  })

  it('空文本返回空数组', () => {
    expect(splitQqText('   ')).toEqual([])
  })

  it('优先在换行处切分且每段不超过上限', () => {
    const text = `${'甲'.repeat(10)}\n${'乙'.repeat(10)}\n${'丙'.repeat(5)}`
    const chunks = splitQqText(text, 12)

    expect(chunks).toEqual(['甲'.repeat(10), '乙'.repeat(10), '丙'.repeat(5)])
    expect(chunks.every((chunk) => chunk.length <= 12)).toBe(true)
  })

  it('找不到断点时按上限硬切', () => {
    const chunks = splitQqText('字'.repeat(25), 10)

    expect(chunks.map((chunk) => chunk.length)).toEqual([10, 10, 5])
  })
})
