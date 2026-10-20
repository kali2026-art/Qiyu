import { describe, expect, it } from 'vitest'
import {
  detectHabits,
  HABIT_CONTENT_PREFIX,
  shouldDetectHabits
} from '../../src/main/memory/habits'
import type { ChatMessage } from '../../src/shared/types'

let seq = 0

function message(overrides: Partial<ChatMessage> = {}): ChatMessage {
  return {
    id: `m-${++seq}`,
    role: 'user',
    kind: 'text',
    content: '在吗',
    status: 'done',
    createdAt: new Date(2026, 9, 5, 9, 0).getTime(),
    ...overrides
  }
}

/** 2026-10-05 是周一，便于按星期构造样本 */
function at(day: number, hour: number): number {
  return new Date(2026, 9, day, hour, 0).getTime()
}

describe('shouldDetectHabits', () => {
  it('每 30 轮检测一次', () => {
    expect(shouldDetectHabits(0)).toBe(false)
    expect(shouldDetectHabits(29)).toBe(false)
    expect(shouldDetectHabits(30)).toBe(true)
    expect(shouldDetectHabits(60)).toBe(true)
  })
})

describe('detectHabits', () => {
  it('样本不足 12 条时不给出结论', () => {
    const messages = Array.from({ length: 11 }, (_, index) =>
      message({ createdAt: at(5 + index, 23) })
    )

    expect(detectHabits(messages)).toEqual([])
  })

  it('某个时段占比达到六成时生成时段习惯', () => {
    const messages = [
      ...Array.from({ length: 10 }, (_, index) =>
        message({ createdAt: at(5 + index, 23) })
      ),
      message({ createdAt: at(15, 9) }),
      message({ createdAt: at(16, 9) })
    ]

    const habits = detectHabits(messages)

    expect(habits).toHaveLength(1)
    expect(habits[0].startsWith(HABIT_CONTENT_PREFIX)).toBe(true)
    expect(habits[0]).toContain('晚上 18–23')
    expect(habits[0]).toContain('10/12')
  })

  it('某个星期占比达到五成且不少于 6 次时生成星期习惯', () => {
    const fridayHours = [9, 10, 13, 14, 19, 20, 21, 22]
    const messages = [
      ...fridayHours.map((hour) => message({ createdAt: at(9, hour) })),
      ...Array.from({ length: 4 }, (_, index) =>
        message({ createdAt: at(5 + index, 9) })
      )
    ]

    const habits = detectHabits(messages)

    expect(habits).toHaveLength(1)
    expect(habits[0]).toContain('周五')
    expect(habits[0]).toContain('8/12')
  })

  it('样本分布平均时不生成习惯', () => {
    const hours = [3, 3, 3, 9, 9, 9, 14, 14, 14, 20, 20, 20]
    const messages = hours.map((hour, index) =>
      message({ createdAt: at(5 + index, hour) })
    )

    expect(detectHabits(messages)).toEqual([])
  })

  it('只统计用户发出的文本消息', () => {
    const messages = [
      ...Array.from({ length: 11 }, (_, index) =>
        message({ createdAt: at(5 + index, 23) })
      ),
      message({ role: 'assistant', createdAt: at(16, 23) }),
      message({ kind: 'image', createdAt: at(17, 23) }),
      message({ createdAt: 0 })
    ]

    expect(detectHabits(messages)).toEqual([])
  })
})
