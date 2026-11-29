import { describe, expect, it } from 'vitest'
import type { ChatMessage } from '../../src/shared/types'
import { buildContextMessages } from '../../src/main/chat/context'

function message(
  id: string,
  role: ChatMessage['role'],
  content: string,
  overrides: Partial<ChatMessage> = {}
): ChatMessage {
  return {
    id,
    role,
    kind: 'text',
    content,
    status: 'done',
    createdAt: 1,
    ...overrides
  }
}

describe('buildContextMessages', () => {
  it('没有任何 system 内容时只返回历史', () => {
    const result = buildContextMessages({
      messages: [message('1', 'user', '你好'), message('2', 'assistant', '在的')]
    })

    expect(result).toEqual([
      { role: 'user', content: '你好' },
      { role: 'assistant', content: '在的' }
    ])
  })

  it('人格、表情包指令与记忆段合并为同一条 system 消息', () => {
    const result = buildContextMessages({
      personaPrompt: '你是一位严谨的编辑。',
      stickerInstruction: '可用表情包：微笑、点头',
      memoryBlock:
        '以下为本会话已积累的记忆，仅供理解上下文，不要主动复述或逐条确认\n- 用户喜欢美式',
      messages: [message('1', 'user', '早')]
    })

    expect(result[0]).toEqual({
      role: 'system',
      content:
        '你是一位严谨的编辑。\n\n可用表情包：微笑、点头\n\n以下为本会话已积累的记忆，仅供理解上下文，不要主动复述或逐条确认\n- 用户喜欢美式'
    })
    expect(result).toHaveLength(2)
  })

  it('记忆段不占用 12,000 历史预算', () => {
    const long = '字'.repeat(2500)
    const messages = [
      message('1', 'user', long),
      message('2', 'user', long),
      message('3', 'user', long)
    ]
    const persona = '字'.repeat(4000)
    const memoryBlock = '字'.repeat(2000)

    const withoutMemory = buildContextMessages({
      personaPrompt: persona,
      messages
    })
    const withMemory = buildContextMessages({
      personaPrompt: persona,
      memoryBlock,
      messages
    })

    expect(withoutMemory.filter((item) => item.role !== 'system')).toHaveLength(3)
    expect(withMemory.filter((item) => item.role !== 'system')).toHaveLength(3)
  })

  it('过滤 error、streaming、图片与空内容消息', () => {
    const result = buildContextMessages({
      messages: [
        message('1', 'user', '保留'),
        message('2', 'assistant', '失败的', { status: 'error' }),
        message('3', 'assistant', '生成中', { status: 'streaming' }),
        message('4', 'user', '', { kind: 'image' }),
        message('5', 'assistant', '   ')
      ]
    })

    expect(result).toEqual([{ role: 'user', content: '保留' }])
  })

  it('表情包消息还原为标记文本', () => {
    const result = buildContextMessages({
      messages: [
        message('1', 'user', '', {
          kind: 'sticker',
          sticker: { id: 's1', name: '微笑', source: 'builtin', file: 's1.png' }
        })
      ]
    })

    expect(result).toEqual([{ role: 'user', content: '[sticker:微笑]' }])
  })

  it('历史表情标记按当前名单改写，旧名称被剔除', () => {
    const result = buildContextMessages({
      stickers: [{ id: 's1', name: '01-早呀', source: 'user', file: 'a.png' }],
      messages: [
        message('1', 'user', '你好'),
        message('2', 'assistant', '早[sticker:早呀]呀'),
        message('3', 'user', '嗯'),
        message('4', 'assistant', '好[sticker:害羞]')
      ]
    })

    expect(result).toEqual([
      { role: 'user', content: '你好' },
      { role: 'assistant', content: '早[sticker:01-早呀]呀' },
      { role: 'user', content: '嗯' },
      { role: 'assistant', content: '好' }
    ])
  })

  it('引用已删除表情包的表情消息会被跳过', () => {
    const result = buildContextMessages({
      stickers: [{ id: 's1', name: '01-早呀', source: 'user', file: 'a.png' }],
      messages: [
        message('1', 'user', '嗨'),
        message('2', 'user', '', {
          kind: 'sticker',
          sticker: { id: 'old', name: '微笑', source: 'builtin', file: 'x.png' }
        }),
        message('3', 'assistant', '在的')
      ]
    })

    expect(result).toEqual([
      { role: 'user', content: '嗨' },
      { role: 'assistant', content: '在的' }
    ])
  })

  it('开启图片输入时把附件拼成 image_url 分段', () => {
    const result = buildContextMessages({
      messages: [
        message('1', 'user', '看看这张图', {
          images: [{ id: 'i1', file: 'a.png', width: 1, height: 1, source: 'upload' }]
        })
      ],
      imageData: new Map([['1', ['data:image/png;base64,AAA']]])
    })

    expect(result).toEqual([
      {
        role: 'user',
        content: [
          { type: 'text', text: '看看这张图' },
          { type: 'image_url', image_url: { url: 'data:image/png;base64,AAA' } }
        ]
      }
    ])
  })

  it('没有文字只有图片时仍然保留该消息', () => {
    const result = buildContextMessages({
      messages: [message('1', 'user', '')],
      imageData: new Map([['1', ['data:image/jpeg;base64,BBB']]])
    })

    expect(result).toEqual([
      {
        role: 'user',
        content: [{ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,BBB' } }]
      }
    ])
  })

  it('未提供图片数据时带附件消息按纯文本处理', () => {
    const result = buildContextMessages({
      messages: [
        message('1', 'user', '早', {
          images: [{ id: 'i1', file: 'a.png', width: 1, height: 1, source: 'upload' }]
        })
      ]
    })

    expect(result).toEqual([{ role: 'user', content: '早' }])
  })

  it('最新消息超预算时仍完整保留', () => {
    const result = buildContextMessages({
      budget: 100,
      messages: [message('1', 'user', '字'.repeat(3000))]
    })

    expect(result).toHaveLength(1)
    expect(result[0].content).toHaveLength(3000)
  })

  it('历史不会以 assistant 消息开头', () => {
    const result = buildContextMessages({
      budget: 100,
      messages: [
        message('1', 'user', '字'.repeat(100)),
        message('2', 'assistant', '字'.repeat(1500)),
        message('3', 'user', '字'.repeat(500))
      ]
    })

    expect(result.map((item) => item.role)).toEqual(['user'])
    expect(result[0].content).toHaveLength(500)
  })
})
