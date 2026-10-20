import { describe, expect, it } from 'vitest'
import {
  buildExtractionMessages,
  collectTurns,
  meetsExtractionThreshold,
  parseExtractionOutput,
  renderTurns
} from '../../src/main/memory/extract'
import type {
  ChatMessage,
  ConversationMemory,
  MemoryItem
} from '../../src/shared/types'

function message(overrides: Partial<ChatMessage>): ChatMessage {
  return {
    id: 'u1',
    role: 'user',
    kind: 'text',
    content: '帮我看看这个方案',
    status: 'done',
    createdAt: 1,
    ...overrides
  }
}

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

function memory(items: MemoryItem[] = []): ConversationMemory {
  return {
    conversationId: 'c1',
    personaId: 'builtin:coder',
    lastExtractedMessageId: null,
    items
  }
}

describe('collectTurns', () => {
  it('按人格配对已完成的文本回合', () => {
    const messages = [
      message({ id: 'u1' }),
      message({
        id: 'a1',
        role: 'assistant',
        personaId: 'builtin:coder',
        content: '先看依赖'
      })
    ]

    expect(collectTurns(messages, 'builtin:coder', null)).toEqual([
      {
        userMessageId: 'u1',
        userContent: '帮我看看这个方案',
        assistantMessageId: 'a1',
        assistantContent: '先看依赖'
      }
    ])
  })

  it('从游标之后开始收集并忽略其他人格', () => {
    const messages = [
      message({ id: 'u1' }),
      message({ id: 'a1', role: 'assistant', personaId: 'builtin:coder' }),
      message({ id: 'u2', content: '继续' }),
      message({ id: 'a2', role: 'assistant', personaId: 'builtin:writer' }),
      message({ id: 'u3', content: '再说说' }),
      message({
        id: 'a3',
        role: 'assistant',
        personaId: 'builtin:coder',
        content: '好'
      })
    ]

    const turns = collectTurns(messages, 'builtin:coder', 'a1')
    expect(turns.map((turn) => turn.assistantMessageId)).toEqual(['a3'])
  })

  it('跳过流式、出错与非文本消息', () => {
    const messages = [
      message({ id: 'u1', status: 'streaming' }),
      message({ id: 'a1', role: 'assistant', personaId: 'builtin:coder' }),
      message({ id: 'u2' }),
      message({
        id: 'a2',
        role: 'assistant',
        kind: 'image',
        personaId: 'builtin:coder'
      }),
      message({ id: 'u3' }),
      message({
        id: 'a3',
        role: 'assistant',
        personaId: 'builtin:coder',
        status: 'error'
      })
    ]

    expect(collectTurns(messages, 'builtin:coder', null)).toEqual([])
  })
})

describe('renderTurns', () => {
  it('渲染为用户与助手交替的文本', () => {
    expect(
      renderTurns([
        {
          userMessageId: 'u1',
          userContent: '你好',
          assistantMessageId: 'a1',
          assistantContent: '你好呀'
        }
      ])
    ).toBe('用户：你好\n助手：你好呀')
  })
})

describe('meetsExtractionThreshold', () => {
  it('少于 40 字不发起', () => {
    expect(
      meetsExtractionThreshold([
        {
          userMessageId: 'u1',
          userContent: '你好',
          assistantMessageId: 'a1',
          assistantContent: '你好'
        }
      ])
    ).toBe(false)
  })

  it('达到 40 字发起', () => {
    expect(
      meetsExtractionThreshold([
        {
          userMessageId: 'u1',
          userContent: '我'.repeat(20),
          assistantMessageId: 'a1',
          assistantContent: '好'.repeat(20)
        }
      ])
    ).toBe(true)
  })

  it('没有回合不发起', () => {
    expect(meetsExtractionThreshold([])).toBe(false)
  })
})

describe('buildExtractionMessages', () => {
  const turns = [
    {
      userMessageId: 'u1',
      userContent: '我在杭州做前端',
      assistantMessageId: 'a1',
      assistantContent: '了解了'
    }
  ]

  it('使用固定系统提示并包含新增对话', () => {
    const messages = buildExtractionMessages({ turns, memory: memory() })

    expect(messages.map((message) => message.role)).toEqual([
      'system',
      'user'
    ])
    expect(messages[0].content).toContain('JSON 数组')
    expect(messages[1].content).toContain('用户：我在杭州做前端')
    expect(messages[1].content).toContain('助手：了解了')
  })

  it('已有记忆只包含启用项，细节最多 40 条', () => {
    const details = Array.from({ length: 45 }, (_, index) =>
      item({
        id: `d${index}`,
        content: `细节${String(index).padStart(2, '0')}`,
        updatedAt: index + 1
      })
    )
    const messages = buildExtractionMessages({
      turns,
      memory: memory([
        item({ id: 'c1', kind: 'core', content: '用户是前端工程师' }),
        item({ id: 'off', content: '已停用的记忆', enabled: false }),
        ...details
      ])
    })

    expect(messages[1].content).toContain('用户是前端工程师')
    expect(messages[1].content).not.toContain('已停用的记忆')
    expect(messages[1].content).toContain('细节44')
    expect(messages[1].content).toContain('细节05')
    expect(messages[1].content).not.toContain('细节04')
  })
})

describe('parseExtractionOutput', () => {
  it('解析合法数组', () => {
    expect(
      parseExtractionOutput(
        '[{"kind":"core","content":"用户是前端工程师"},{"kind":"detail","content":"项目使用 Electron"}]'
      )
    ).toEqual([
      { kind: 'core', content: '用户是前端工程师' },
      { kind: 'detail', content: '项目使用 Electron' }
    ])
  })

  it('保留合法分类并丢弃不匹配的分类', () => {
    expect(
      parseExtractionOutput(
        '[{"kind":"core","content":"用户叫小林","domain":"identity","subcategory":"basic_profile"},{"kind":"detail","content":"用户喜欢咖啡","domain":"identity","subcategory":"routines"},{"kind":"detail","content":"用户最近在学吉他","domain":"unknown","subcategory":"unknown"}]'
      )
    ).toEqual([
      {
        kind: 'core',
        content: '用户叫小林',
        domain: 'identity',
        subcategory: 'basic_profile'
      },
      { kind: 'detail', content: '用户喜欢咖啡' },
      { kind: 'detail', content: '用户最近在学吉他' }
    ])
  })

  it('容忍代码块包裹', () => {
    expect(
      parseExtractionOutput(
        '```json\n[{"kind":"detail","content":"用户喜欢手冲咖啡"}]\n```'
      )
    ).toEqual([{ kind: 'detail', content: '用户喜欢手冲咖啡' }])
  })

  it('空数组视为成功', () => {
    expect(parseExtractionOutput('[]')).toEqual([])
  })

  it('非法 JSON 或非数组返回 null', () => {
    expect(parseExtractionOutput('not json')).toBeNull()
    expect(parseExtractionOutput('{"kind":"core"}')).toBeNull()
    expect(parseExtractionOutput('')).toBeNull()
  })

  it('逐条丢弃非法项，全部非法时返回 null', () => {
    expect(
      parseExtractionOutput(
        '[{"kind":"other","content":"x"},{"kind":"core","content":"   "},{"kind":"detail","content":123}]'
      )
    ).toBeNull()

    expect(
      parseExtractionOutput(
        '[{"kind":"core","content":"用户是前端工程师"},{"kind":"other","content":"x"}]'
      )
    ).toEqual([{ kind: 'core', content: '用户是前端工程师' }])

    expect(
      parseExtractionOutput(`[{"kind":"detail","content":"${'字'.repeat(201)}"}]`)
    ).toBeNull()
  })

  it('最多 8 条且 core 最多 3 条', () => {
    const entries = [
      ...Array.from({ length: 5 }, (_, index) => ({
        kind: 'core',
        content: `核心${index}`
      })),
      ...Array.from({ length: 6 }, (_, index) => ({
        kind: 'detail',
        content: `细节${index}`
      }))
    ]

    const parsed = parseExtractionOutput(JSON.stringify(entries))
    expect(parsed).toHaveLength(8)
    expect(parsed?.filter((entry) => entry.kind === 'core')).toHaveLength(3)
  })

  it('同一批内按内容去重且忽略大小写', () => {
    expect(
      parseExtractionOutput(
        '[{"kind":"detail","content":"Use TypeScript"},{"kind":"core","content":"use typescript"}]'
      )
    ).toEqual([{ kind: 'detail', content: 'Use TypeScript' }])
  })

  it('解析情绪强度与触发词并做清洗', () => {
    expect(
      parseExtractionOutput(
        '[{"kind":"detail","content":"用户喜欢手冲咖啡","emotion":1.4,"triggers":[" 咖啡 ","咖啡",""]}]'
      )
    ).toEqual([
      {
        kind: 'detail',
        content: '用户喜欢手冲咖啡',
        emotion: 1,
        triggers: ['咖啡']
      }
    ])
  })

  it('非法情绪值与空触发词不会写入候选', () => {
    expect(
      parseExtractionOutput(
        '[{"kind":"detail","content":"用户喜欢手冲咖啡","emotion":"high","triggers":[]}]'
      )
    ).toEqual([{ kind: 'detail', content: '用户喜欢手冲咖啡' }])
  })
})
