import { describe, expect, it } from 'vitest'
import {
  buildDiaryDigest,
  collectDayMessages,
  DIARY_DIGEST_MAX_CHARS,
  DIARY_MESSAGE_MAX_CHARS,
  localDateKey,
  meetsDiaryThreshold,
  type DiarySourceConversation
} from '../../src/main/diary/digest'
import type { ChatMessage } from '../../src/shared/types'

function at(
  year: number,
  month: number,
  day: number,
  hour = 9,
  minute = 0
): number {
  return new Date(year, month - 1, day, hour, minute).getTime()
}

function message(overrides: Partial<ChatMessage> = {}): ChatMessage {
  return {
    id: 'm1',
    role: 'user',
    kind: 'text',
    content: '今天有点累',
    status: 'done',
    createdAt: at(2026, 10, 20, 9, 5),
    ...overrides
  }
}

function conversation(
  id: string,
  personaId: string | null,
  messages: ChatMessage[]
): DiarySourceConversation {
  return { id, personaId, messages }
}

const DAY = '2026-10-20'

describe('collectDayMessages', () => {
  it('跨会话汇总当天消息并按时间升序', () => {
    const conversations = [
      conversation('c2', null, [
        message({ id: 'b', content: '晚上再说', createdAt: at(2026, 10, 20, 20, 0) })
      ]),
      conversation('c1', null, [
        message({ id: 'a', content: '早上好', createdAt: at(2026, 10, 20, 8, 0) })
      ])
    ]

    const result = collectDayMessages(conversations, null, DAY)

    expect(result.map((item) => item.content)).toEqual(['早上好', '晚上再说'])
    expect(result[0]).toMatchObject({ role: 'user', conversationId: 'c1' })
  })

  it('同一时间的消息按会话 ID 稳定排序', () => {
    const same = at(2026, 10, 20, 9, 0)
    const result = collectDayMessages(
      [
        conversation('c2', null, [message({ id: 'b', createdAt: same })]),
        conversation('c1', null, [message({ id: 'a', createdAt: same })])
      ],
      null,
      DAY
    )

    expect(result.map((item) => item.conversationId)).toEqual(['c1', 'c2'])
  })

  it('过滤其他人格、非文本、未完成与其他日期的消息', () => {
    const result = collectDayMessages(
      [
        conversation('c1', null, [
          message({ id: 'ok', content: '保留' }),
          message({ id: 'sticker', content: '贴纸', kind: 'sticker' }),
          message({ id: 'error', content: '失败', status: 'error' }),
          message({ id: 'streaming', content: '生成中', status: 'streaming' }),
          message({ id: 'blank', content: '   ' }),
          message({ id: 'yesterday', content: '昨天', createdAt: at(2026, 10, 19, 23, 59) })
        ]),
        conversation('c2', 'builtin:coder', [message({ id: 'other' })])
      ],
      null,
      DAY
    )

    expect(result.map((item) => item.content)).toEqual(['保留'])
  })

  it('按本地时区判断日期归属', () => {
    const result = collectDayMessages(
      [
        conversation('c1', null, [
          message({ id: 'early', createdAt: at(2026, 10, 20, 0, 1) }),
          message({ id: 'late', createdAt: at(2026, 10, 20, 23, 59) })
        ])
      ],
      null,
      DAY
    )

    expect(result).toHaveLength(2)
    expect(localDateKey(at(2026, 10, 20, 0, 1))).toBe(DAY)
  })
})

describe('buildDiaryDigest', () => {
  it('按 HH:mm 与说话人拼接摘要', () => {
    const text = buildDiaryDigest([
      {
        role: 'user',
        content: '今天有点累',
        createdAt: at(2026, 10, 20, 9, 5),
        conversationId: 'c1'
      },
      {
        role: 'assistant',
        content: '那就早点休息',
        createdAt: at(2026, 10, 20, 9, 6),
        conversationId: 'c1'
      }
    ])

    expect(text).toBe('09:05 用户：今天有点累\n09:06 人格：那就早点休息')
  })

  it('单条消息超长时截断为上限字数', () => {
    const text = buildDiaryDigest([
      {
        role: 'user',
        content: '字'.repeat(DIARY_MESSAGE_MAX_CHARS + 1),
        createdAt: at(2026, 10, 20, 9, 5),
        conversationId: 'c1'
      }
    ])

    const content = text.split('：').slice(1).join('：')
    expect(Array.from(content)).toHaveLength(DIARY_MESSAGE_MAX_CHARS)
    expect(content.endsWith('…')).toBe(true)
  })

  it('整体超长时采样压缩并保留首尾', () => {
    const messages = Array.from({ length: 40 }, (_, index) => ({
      role: 'user' as const,
      content: `${index}-${'字'.repeat(DIARY_MESSAGE_MAX_CHARS - 5)}`,
      createdAt: at(2026, 10, 20, 9, index),
      conversationId: 'c1'
    }))

    const text = buildDiaryDigest(messages)

    expect(Array.from(text).length).toBeLessThanOrEqual(DIARY_DIGEST_MAX_CHARS + 10)
    expect(text).toContain('0-')
    expect(text).toContain('39-')
    expect(text.split('\n').length).toBeLessThan(messages.length)
  })

  it('只有两条时不再采样，直接返回原文', () => {
    const messages = Array.from({ length: 2 }, (_, index) => ({
      role: 'user' as const,
      content: '字'.repeat(DIARY_MESSAGE_MAX_CHARS),
      createdAt: at(2026, 10, 20, 9, index),
      conversationId: 'c1'
    }))

    const text = buildDiaryDigest(messages)
    expect(text.split('\n')).toHaveLength(2)
  })
})

describe('meetsDiaryThreshold', () => {
  const base = {
    createdAt: 1,
    conversationId: 'c1'
  }

  it('至少两条且包含用户发言才成立', () => {
    expect(
      meetsDiaryThreshold([{ role: 'assistant', content: '你好', ...base }])
    ).toBe(false)
    expect(
      meetsDiaryThreshold([
        { role: 'assistant', content: '你好', ...base },
        { role: 'assistant', content: '在吗', ...base }
      ])
    ).toBe(false)
    expect(
      meetsDiaryThreshold([
        { role: 'user', content: '你好', ...base },
        { role: 'assistant', content: '在的', ...base }
      ])
    ).toBe(true)
  })
})
