import { describe, expect, it } from 'vitest'
import { buildContextMessages } from '../../src/main/chat/context'
import {
  buildMemoryBlock,
  pickMemoryContents,
  renderMemorySection
} from '../../src/main/memory/inject'
import type { ChatMessage, MemoryItem } from '../../src/shared/types'

const HEADER =
  '以下为本会话已积累的记忆，仅供理解上下文，不要主动复述或逐条确认'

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

function message(overrides: Partial<ChatMessage>): ChatMessage {
  return {
    id: 'm1',
    role: 'user',
    kind: 'text',
    content: '',
    status: 'done',
    createdAt: 1,
    ...overrides
  } as ChatMessage
}

describe('记忆注入块', () => {
  it('只注入启用条目，核心在前且按更新时间倒序', () => {
    const block = buildMemoryBlock([
      item({ id: 'a', kind: 'detail', content: '最近在学 Rust', updatedAt: 2 }),
      item({ id: 'b', kind: 'core', content: '用户是后端工程师', updatedAt: 1 }),
      item({ id: 'c', kind: 'detail', content: '用户住在杭州', updatedAt: 3 }),
      item({ id: 'd', kind: 'detail', content: '已停用', enabled: false, updatedAt: 9 })
    ])

    expect(block).toBe(
      [
        HEADER,
        '【核心】\n- 用户是后端工程师',
        '【细节】\n- 用户住在杭州\n- 最近在学 Rust'
      ].join('\n\n')
    )
  })

  it('没有可注入条目时返回 null', () => {
    expect(buildMemoryBlock([])).toBeNull()
    expect(buildMemoryBlock([item({ enabled: false })])).toBeNull()
  })

  it('置信度低于阈值的条目不注入', () => {
    const now = Date.now()
    expect(
      buildMemoryBlock([item({ confidence: 0.4, updatedAt: now })], { now })
    ).toBeNull()
  })

  it('退役条目不注入，仍在活跃期的条目保留', () => {
    const now = Date.now()
    const items = [
      item({
        id: 'fresh',
        content: '用户最近在准备答辩',
        domain: 'temporal',
        subcategory: 'now',
        updatedAt: now - 86_400_000
      }),
      item({
        id: 'retired',
        content: '用户上周在搬家',
        domain: 'temporal',
        subcategory: 'now',
        updatedAt: now - 10 * 86_400_000
      })
    ]

    expect(pickMemoryContents(items, 'detail', { now })).toEqual([
      '用户最近在准备答辩'
    ])
  })

  it('触发词命中的条目优先注入', () => {
    const now = Date.now()
    const items = [
      item({
        id: 'recent',
        content: '用户今天买了新键盘',
        updatedAt: now - 3_600_000
      }),
      item({
        id: 'coffee',
        content: '用户喜欢手冲咖啡',
        triggers: ['咖啡'],
        updatedAt: now - 10 * 86_400_000
      })
    ]

    expect(
      pickMemoryContents(items, 'detail', { query: '下午想喝咖啡', now })[0]
    ).toBe('用户喜欢手冲咖啡')
  })

  it('renderMemorySection 生成标签与列表', () => {
    expect(renderMemorySection('core', ['A', 'B'])).toBe('【核心】\n- A\n- B')
  })

  it('超预算时裁剪最旧条目并至少保留最新 1 条', () => {
    const items = Array.from({ length: 400 }, (_, index) =>
      item({
        id: `m${index}`,
        content: `${'字'.repeat(40)}${index}`,
        updatedAt: index
      })
    )
    const picked = pickMemoryContents(items, 'detail')
    expect(picked.length).toBeGreaterThan(0)
    expect(picked.length).toBeLessThan(400)
    expect(picked[0]).toContain('399')

    const single = pickMemoryContents(
      [item({ id: 'only', content: '字'.repeat(2000), updatedAt: 1 })],
      'detail'
    )
    expect(single).toHaveLength(1)
  })

  it('记忆段拼在 system 末尾且不挤占历史预算', () => {
    const messages: ChatMessage[] = [
      message({ id: 'u1', role: 'user', content: '你好', createdAt: 1 }),
      message({
        id: 'a1',
        role: 'assistant',
        content: '你好呀',
        personaId: null,
        createdAt: 2
      })
    ]
    const longMemory = `【细节】\n- ${'记忆'.repeat(300)}`
    const built = buildContextMessages({
      personaPrompt: '你是助手',
      memoryBlock: longMemory,
      messages,
      budget: 300
    })

    expect(built[0]).toEqual({
      role: 'system',
      content: `你是助手\n\n${longMemory}`
    })
    expect(built.slice(1).map((entry) => entry.content)).toEqual([
      '你好',
      '你好呀'
    ])
  })

  it('情节摘要按时间倒序注入在细节之后', () => {
    const block = buildMemoryBlock(
      [item({ id: 'a', kind: 'core', content: '用户是后端工程师', updatedAt: 1 })],
      {
        episodes: [
          {
            id: 'e1',
            summary: '第一段情节',
            emotionalIntensity: 0.3,
            startTurn: 1,
            endTurn: 6,
            createdAt: 1
          },
          {
            id: 'e2',
            summary: '第二段情节',
            emotionalIntensity: 0.5,
            startTurn: 7,
            endTurn: 12,
            createdAt: 2
          }
        ]
      }
    )

    expect(block).toContain('【核心】\n- 用户是后端工程师')
    expect(block).toContain('【情节】\n- 第二段情节\n- 第一段情节')
  })

  it('关系图谱只注入与当前话题相关的三元组', () => {
    const block = buildMemoryBlock([], {
      query: '下周妈妈生日送什么好',
      triples: [
        {
          id: 't1',
          subject: '妈妈',
          relation: '生日是',
          object: '10月16日',
          weight: 2,
          createdAt: 1,
          updatedAt: 1
        },
        {
          id: 't2',
          subject: '同事',
          relation: '项目是',
          object: '商城改版',
          weight: 1,
          createdAt: 1,
          updatedAt: 1
        }
      ]
    })

    expect(block).toContain('【关系图谱】\n- 妈妈 · 生日是 · 10月16日')
    expect(block).not.toContain('商城改版')
  })

  it('主动回忆提示块拼在 system 末尾', () => {
    const built = buildContextMessages({
      personaPrompt: '你是助手',
      activeRecallBlock: '【主动回忆】\n- 用户养过一只猫',
      messages: [
        message({ id: 'u1', role: 'user', content: '你好', createdAt: 1 })
      ]
    })

    expect(built[0]).toEqual({
      role: 'system',
      content: '你是助手\n\n【主动回忆】\n- 用户养过一只猫'
    })
  })
})
