import { describe, expect, it } from 'vitest'
import {
  buildDiaryBlock,
  DIARY_INJECT_ENTRY_CHARS,
  DIARY_INJECT_MAX_ENTRIES
} from '../../src/main/diary/inject'
import type { DiaryEntry } from '../../src/shared/types'

const NOW = new Date(2026, 9, 20, 12, 0).getTime()

function entry(overrides: Partial<DiaryEntry> = {}): DiaryEntry {
  return {
    id: 'd1',
    personaId: null,
    date: '2026-10-20',
    title: '平静的一天',
    content: '今天聊了很多。',
    conversationIds: ['c1'],
    messageCount: 4,
    lastMessageAt: NOW,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides
  }
}

describe('buildDiaryBlock', () => {
  it('没有日记时返回 null', () => {
    expect(buildDiaryBlock([], NOW)).toBeNull()
  })

  it('组装头部与最近一篇日记', () => {
    const block = buildDiaryBlock([entry()], NOW)

    expect(block).toContain('【最近的日记】')
    expect(block).toContain('不要主动复述或提及日记本身')
    expect(block).toContain('2026年10月20日 平静的一天')
    expect(block).toContain('今天聊了很多。')
  })

  it('只注入最近 7 天内的日记', () => {
    const block = buildDiaryBlock(
      [
        entry({ id: 'old', date: '2026-10-13', title: '更早的一天' }),
        entry({ id: 'edge', date: '2026-10-14', title: '边界的一天' })
      ],
      NOW
    )

    expect(block).toContain('边界的一天')
    expect(block).not.toContain('更早的一天')
  })

  it('最多注入两篇，按日期倒序', () => {
    const block = buildDiaryBlock(
      [
        entry({ id: 'a', date: '2026-10-18', title: '第三天' }),
        entry({ id: 'b', date: '2026-10-19', title: '第二天' }),
        entry({ id: 'c', date: '2026-10-20', title: '最新一天' })
      ],
      NOW
    )

    expect(DIARY_INJECT_MAX_ENTRIES).toBe(2)
    expect(block).toContain('最新一天')
    expect(block).toContain('第二天')
    expect(block).not.toContain('第三天')
    expect(block?.indexOf('最新一天')).toBeLessThan(block?.indexOf('第二天') ?? -1)
  })

  it('单篇正文超过上限时截断', () => {
    const block = buildDiaryBlock(
      [entry({ content: '字'.repeat(DIARY_INJECT_ENTRY_CHARS + 100) })],
      NOW
    )
    const [, body] = (block ?? '').split('\n\n')

    expect(Array.from(body ?? '')).toHaveLength(
      Array.from('2026年10月20日 平静的一天').length + 1 + DIARY_INJECT_ENTRY_CHARS
    )
  })

  it('两篇合计超长时只保留最新一篇', () => {
    const block = buildDiaryBlock(
      [
        entry({ id: 'a', date: '2026-10-19', title: '昨天', content: '昨'.repeat(300) }),
        entry({ id: 'b', date: '2026-10-20', title: '今天', content: '今'.repeat(300) })
      ],
      NOW
    )

    expect(block).toContain('今天')
    expect(block).not.toContain('昨天')
  })
})
