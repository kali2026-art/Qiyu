import { describe, expect, it } from 'vitest'
import {
  countOfKind,
  findEvictionIndex,
  fullLayerMessage,
  isValidConversationId,
  memoryContentError,
  memoryContentLength,
  normalizeMemoryContent,
  projectRetention,
  truncateMemoryContent
} from '../../src/shared/memory'
import type { MemoryItem } from '../../src/shared/types'

function item(overrides: Partial<MemoryItem> = {}): MemoryItem {
  return {
    id: 'm1',
    kind: 'detail',
    content: '用户喜欢喝咖啡',
    source: 'auto',
    enabled: true,
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  }
}

describe('记忆内容规则', () => {
  it('规范化换行与连续空白', () => {
    expect(normalizeMemoryContent('  喜欢\r\n喝\t咖啡  ')).toBe('喜欢 喝 咖啡')
    expect(normalizeMemoryContent('a\n\nb')).toBe('a b')
  })

  it('按码点计长度', () => {
    expect(memoryContentLength('咖啡')).toBe(2)
    expect(memoryContentLength('😀')).toBe(1)
  })

  it('校验空内容与分层长度上限', () => {
    expect(memoryContentError('detail', '   ')).toBe('记忆内容不能为空')
    expect(memoryContentError('core', '字'.repeat(121))).toBe('核心记忆最多 120 字')
    expect(memoryContentError('detail', '字'.repeat(201))).toBe('细节记忆最多 200 字')
    expect(memoryContentError('core', '字'.repeat(120))).toBeNull()
  })

  it('超长内容按码点截断', () => {
    expect(memoryContentLength(truncateMemoryContent('字'.repeat(250), 'detail'))).toBe(200)
    expect(truncateMemoryContent('短内容', 'core')).toBe('短内容')
  })

  it('统计某一层条目数', () => {
    const items = [
      item({ id: 'a', kind: 'core' }),
      item({ id: 'b', kind: 'detail' }),
      item({ id: 'c', kind: 'detail' })
    ]
    expect(countOfKind(items, 'core')).toBe(1)
    expect(countOfKind(items, 'detail')).toBe(2)
  })

  it('只把启用且自动的条目视为可淘汰', () => {
    const items = [
      item({ id: 'manual', source: 'manual', updatedAt: 1 }),
      item({ id: 'disabled', enabled: false, updatedAt: 2 }),
      item({ id: 'core', kind: 'core', updatedAt: 3 }),
      item({ id: 'old-auto', updatedAt: 4 }),
      item({ id: 'new-auto', updatedAt: 9 })
    ]
    expect(findEvictionIndex(items, 'detail')).toBe(3)
    expect(findEvictionIndex([items[0], items[1]], 'detail')).toBe(-1)
  })

  it('生成满层提示与校验会话 ID', () => {
    expect(fullLayerMessage('core')).toBe('核心记忆已满 60 条，请先删除或停用部分记忆')
    expect(fullLayerMessage('detail')).toBe('细节记忆已满 300 条，请先删除或停用部分记忆')
    expect(isValidConversationId('c1_a-2')).toBe(true)
    expect(isValidConversationId('../etc')).toBe(false)
    expect(isValidConversationId('中文')).toBe(false)
    expect(isValidConversationId('')).toBe(false)
  })
})

describe('时间流速投影', () => {
  it('0 天内保持原值', () => {
    expect(projectRetention(80, 0)).toBe(80)
    expect(projectRetention(80, -10)).toBe(80)
  })

  it('一个半衰期折半', () => {
    expect(projectRetention(80, 180)).toBe(40)
  })

  it('衰减到底也不低于下限', () => {
    expect(projectRetention(60, 720)).toBe(30)
    expect(projectRetention(30, 3600)).toBe(30)
  })

  it('越界与非法输入兜底', () => {
    expect(projectRetention(140, 0)).toBe(100)
    expect(projectRetention(Number.NaN, 180)).toBe(50)
  })
})
