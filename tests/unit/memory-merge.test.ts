import { describe, expect, it } from 'vitest'
import { mergeExtractedItems } from '../../src/main/memory/merge'
import { MEMORY_LIMITS, type MemoryItem } from '../../src/shared/types'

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

function merge(
  items: MemoryItem[],
  candidates: Array<{ kind: 'core' | 'detail'; content: string }>
) {
  let seq = 0
  return mergeExtractedItems({
    items,
    candidates,
    now: 9_000,
    createId: () => `new-${++seq}`
  })
}

describe('mergeExtractedItems', () => {
  it('新增自动记忆', () => {
    const result = merge([], [
      { kind: 'core', content: '用户是前端工程师' },
      { kind: 'detail', content: '项目使用 Electron' }
    ])

    expect(result.added).toBe(2)
    expect(result.skipped).toBe(0)
    expect(result.evicted).toBe(0)
    expect(result.items.map((entry) => entry.source)).toEqual([
      'auto',
      'auto'
    ])
    expect(result.items[0]).toMatchObject({
      kind: 'core',
      createdAt: 9_000,
      updatedAt: 9_000,
      enabled: true
    })
  })

  it('按内容去重且忽略大小写', () => {
    const result = merge([item({ content: 'Use TypeScript' })], [
      { kind: 'detail', content: ' use   typescript ' }
    ])

    expect(result.added).toBe(0)
    expect(result.skipped).toBe(1)
    expect(result.items).toHaveLength(1)
  })

  it('core 遇到 detail 升级，detail 遇到 core 跳过', () => {
    const upgraded = merge([item({ id: 'keep', kind: 'detail' })], [
      { kind: 'core', content: '用户喜欢喝咖啡' }
    ])
    expect(upgraded.items).toHaveLength(1)
    expect(upgraded.items[0]).toMatchObject({
      id: 'keep',
      kind: 'core',
      updatedAt: 9_000
    })
    expect(upgraded.added).toBe(0)

    const skipped = merge([item({ kind: 'core' })], [
      { kind: 'detail', content: '用户喜欢喝咖啡' }
    ])
    expect(skipped.skipped).toBe(1)
    expect(skipped.items[0].kind).toBe('core')
  })

  it('满层时淘汰最旧的启用自动记忆', () => {
    const items = Array.from({ length: MEMORY_LIMITS.detail }, (_, index) =>
      item({
        id: `auto-${index}`,
        content: `旧细节${index}`,
        updatedAt: index + 1
      })
    )

    const result = merge(items, [{ kind: 'detail', content: '新细节' }])
    expect(result.evicted).toBe(1)
    expect(result.items).toHaveLength(MEMORY_LIMITS.detail)
    expect(result.items.some((entry) => entry.id === 'auto-0')).toBe(false)
    expect(result.items.some((entry) => entry.content === '新细节')).toBe(true)
  })

  it('满层且全部为手动记忆时跳过该条', () => {
    const items = Array.from({ length: MEMORY_LIMITS.core }, (_, index) =>
      item({
        id: `manual-${index}`,
        kind: 'core',
        content: `手动核心${index}`,
        source: 'manual'
      })
    )

    const result = merge(items, [{ kind: 'core', content: '新核心' }])
    expect(result.added).toBe(0)
    expect(result.skipped).toBe(1)
    expect(result.items).toHaveLength(MEMORY_LIMITS.core)
  })

  it('同批次重复内容只保留第一条', () => {
    const result = merge([], [
      { kind: 'detail', content: '用户喜欢喝咖啡' },
      { kind: 'detail', content: '用户喜欢喝咖啡' }
    ])

    expect(result.added).toBe(1)
    expect(result.skipped).toBe(1)
  })

  it('升级目标层已满且无可淘汰条目时保持原样', () => {
    const manualCore = Array.from({ length: MEMORY_LIMITS.core }, (_, index) =>
      item({
        id: `c${index}`,
        kind: 'core',
        content: `手动核心${index}`,
        source: 'manual'
      })
    )

    const result = merge(
      [...manualCore, item({ id: 'd1' })],
      [{ kind: 'core', content: '用户喜欢喝咖啡' }]
    )

    expect(result.skipped).toBe(1)
    expect(result.items.find((entry) => entry.id === 'd1')?.kind).toBe('detail')
  })
})
