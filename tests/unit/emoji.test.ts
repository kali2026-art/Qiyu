// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import {
  EMOJI_GROUPS,
  RECENT_EMOJI_KEY,
  loadRecentEmoji,
  pushRecentEmoji,
  searchEmoji
} from '../../src/renderer/src/lib/emoji'

beforeEach(() => {
  window.localStorage.clear()
})

describe('EMOJI_GROUPS', () => {
  it('至少 4 个分组且都非空', () => {
    expect(EMOJI_GROUPS.length).toBeGreaterThanOrEqual(4)
    for (const group of EMOJI_GROUPS) {
      expect(group.name.length).toBeGreaterThan(0)
      expect(group.items.length).toBeGreaterThan(0)
    }
  })

  it('emoji 总数不少于 120', () => {
    const total = EMOJI_GROUPS.reduce((sum, group) => sum + group.items.length, 0)
    expect(total).toBeGreaterThanOrEqual(120)
  })

  it('每个 emoji 都有字符与关键词', () => {
    for (const group of EMOJI_GROUPS) {
      for (const item of group.items) {
        expect(item.char.length).toBeGreaterThan(0)
        expect(item.keywords.length).toBeGreaterThan(0)
      }
    }
  })

  it('字符不重复', () => {
    const chars = EMOJI_GROUPS.flatMap((group) => group.items.map((item) => item.char))
    expect(new Set(chars).size).toBe(chars.length)
  })
})

describe('searchEmoji', () => {
  it('关键词检索不区分大小写', () => {
    const result = searchEmoji('SMILE')
    expect(result.some((item) => item.char === '😄')).toBe(true)
  })

  it('空查询返回空数组', () => {
    expect(searchEmoji('   ')).toEqual([])
  })
})

describe('最近使用', () => {
  it('新选的排在最前并去重', () => {
    pushRecentEmoji('😄')
    pushRecentEmoji('🎉')
    pushRecentEmoji('😄')

    expect(loadRecentEmoji()).toEqual(['😄', '🎉'])
  })

  it('最多保留 24 个', () => {
    for (let index = 0; index < 30; index += 1) {
      pushRecentEmoji(String.fromCodePoint(0x1f600 + index))
    }

    expect(loadRecentEmoji()).toHaveLength(24)
  })

  it('损坏数据按空数组处理', () => {
    window.localStorage.setItem(RECENT_EMOJI_KEY, 'not-json')
    expect(loadRecentEmoji()).toEqual([])
  })
})
