import { describe, expect, it, vi } from 'vitest'
import { MemoryExtractor } from '../../src/main/memory/extractor'
import type { ApplyExtractionInput } from '../../src/main/memory/store'
import type {
  ChatMessage,
  ChatProfileSecret,
  ChatRequestMessage,
  Conversation,
  ConversationMemory
} from '../../src/shared/types'

const LONG =
  '这是一段足够长的文本内容用来触发记忆抽取流程需要至少四十个字符'

const profile: ChatProfileSecret = {
  baseUrl: 'http://127.0.0.1:9',
  model: 'fake',
  apiKey: 'k',
  temperature: 0.7
}

interface CompleteParams {
  profile: ChatProfileSecret
  messages: ChatRequestMessage[]
  signal?: AbortSignal
  temperature?: number
  maxTokens?: number
}

function message(overrides: Partial<ChatMessage>): ChatMessage {
  return {
    id: 'u1',
    role: 'user',
    kind: 'text',
    content: LONG,
    status: 'done',
    createdAt: 1,
    ...overrides
  }
}

function conversation(id: string, messages: ChatMessage[]): Conversation {
  return {
    id,
    title: '测试会话',
    createdAt: 1,
    updatedAt: 1,
    profileId: 'p1',
    personaId: 'builtin:coder',
    messages
  }
}

const turns: ChatMessage[] = [
  message({ id: 'u1', personaId: 'builtin:coder' }),
  message({
    id: 'a1',
    role: 'assistant',
    personaId: 'builtin:coder',
    content: LONG
  })
]

function createHarness(
  options: {
    messages?: ChatMessage[]
    completion?: string
    hasProfile?: boolean
  } = {}
) {
  const memories = new Map<string, ConversationMemory>()
  const keyOf = (conversationId: string, personaId: string | null): string =>
    `${conversationId}::${personaId ?? ''}`

  const store = {
    read: vi.fn(async (conversationId: string, personaId: string | null) => {
      const existing = memories.get(keyOf(conversationId, personaId))
      const memory: ConversationMemory = existing
        ? { ...existing, items: [...existing.items] }
        : {
            conversationId,
            personaId,
            lastExtractedMessageId: null,
            items: []
          }
      return { memory, corrupted: false, exists: true }
    }),
    applyExtraction: vi.fn(async (input: ApplyExtractionInput) => {
      const key = keyOf(input.conversationId, input.personaId)
      const existing = memories.get(key) ?? {
        conversationId: input.conversationId,
        personaId: input.personaId,
        lastExtractedMessageId: null,
        items: []
      }
      const memory: ConversationMemory = {
        ...existing,
        lastExtractedMessageId: input.lastExtractedMessageId,
        items: [
          ...existing.items,
          ...input.candidates.map((candidate, index) => ({
            id: `auto-${index}`,
            kind: candidate.kind,
            content: candidate.content,
            source: 'auto' as const,
            enabled: true,
            createdAt: 1,
            updatedAt: 1
          }))
        ]
      }
      memories.set(key, memory)
      return { ok: true, memory }
    })
  }

  const onUpdated = vi.fn()
  const complete = vi.fn(async (_params: CompleteParams) =>
    options.completion === undefined ? '[]' : options.completion
  )

  const extractor = new MemoryExtractor({
    store,
    repo: {
      get: vi.fn(async (id: string) =>
        conversation(id, options.messages ?? turns)
      )
    },
    configStore: {
      getProfileSecret: vi.fn(() =>
        options.hasProfile === false ? null : profile
      )
    },
    chatService: { complete },
    onUpdated
  })

  return { extractor, store, complete, onUpdated }
}

describe('MemoryExtractor', () => {
  it('抽取成功后合并记忆并推进游标', async () => {
    const harness = createHarness({
      completion: '[{"kind":"core","content":"用户是前端工程师"}]'
    })

    harness.extractor.schedule('c1', 'builtin:coder')
    await harness.extractor.drainForTest()

    expect(harness.complete).toHaveBeenCalledTimes(1)
    const params = harness.complete.mock.calls[0][0]
    expect(params.temperature).toBe(0.2)
    expect(params.maxTokens).toBe(600)
    expect(params.messages[0].role).toBe('system')
    expect(harness.store.applyExtraction).toHaveBeenCalledWith({
      conversationId: 'c1',
      personaId: 'builtin:coder',
      candidates: [{ kind: 'core', content: '用户是前端工程师' }],
      lastExtractedMessageId: 'a1'
    })
    expect(harness.onUpdated).toHaveBeenCalledWith('c1', 'builtin:coder')
  })

  it('新增内容不足 40 字时不发起请求', async () => {
    const harness = createHarness({
      messages: [
        message({ id: 'u1', content: '短' }),
        message({
          id: 'a1',
          role: 'assistant',
          personaId: 'builtin:coder',
          content: '短'
        })
      ]
    })

    harness.extractor.schedule('c1', 'builtin:coder')
    await harness.extractor.drainForTest()

    expect(harness.complete).not.toHaveBeenCalled()
    expect(harness.store.applyExtraction).not.toHaveBeenCalled()
  })

  it('解析失败时不合并且不推进游标', async () => {
    const harness = createHarness({ completion: 'not json' })

    harness.extractor.schedule('c1', 'builtin:coder')
    await harness.extractor.drainForTest()

    expect(harness.complete).toHaveBeenCalledTimes(1)
    expect(harness.store.applyExtraction).not.toHaveBeenCalled()
    expect(harness.onUpdated).not.toHaveBeenCalled()
  })

  it('会话没有可用模型配置时跳过', async () => {
    const harness = createHarness({ hasProfile: false })

    harness.extractor.schedule('c1', 'builtin:coder')
    await harness.extractor.drainForTest()

    expect(harness.complete).not.toHaveBeenCalled()
  })

  it('aborted 回合也参与抽取，空数组推进游标', async () => {
    const harness = createHarness({
      messages: [
        message({ id: 'u1', personaId: 'builtin:coder' }),
        message({
          id: 'a1',
          role: 'assistant',
          personaId: 'builtin:coder',
          status: 'aborted',
          content: LONG
        })
      ],
      completion: '[]'
    })

    harness.extractor.schedule('c1', 'builtin:coder')
    await harness.extractor.drainForTest()

    expect(harness.complete).toHaveBeenCalledTimes(1)
    expect(harness.store.applyExtraction).toHaveBeenCalledWith({
      conversationId: 'c1',
      personaId: 'builtin:coder',
      candidates: [],
      lastExtractedMessageId: 'a1'
    })
    expect(harness.onUpdated).toHaveBeenCalledWith('c1', 'builtin:coder')
  })

  it('同一会话重复触发时只抽取一次', async () => {
    const harness = createHarness()

    harness.extractor.schedule('c1', 'builtin:coder')
    harness.extractor.schedule('c1', 'builtin:coder')
    await harness.extractor.drainForTest()

    expect(harness.complete).toHaveBeenCalledTimes(1)
  })

  it('不同会话全局串行执行', async () => {
    let active = 0
    let peak = 0
    const harness = createHarness()

    harness.complete.mockImplementation(async () => {
      active += 1
      peak = Math.max(peak, active)
      await new Promise((resolve) => setTimeout(resolve, 5))
      active -= 1
      return '[]'
    })

    harness.extractor.schedule('c1', 'builtin:coder')
    harness.extractor.schedule('c2', 'builtin:coder')
    await harness.extractor.drainForTest()

    expect(harness.complete).toHaveBeenCalledTimes(2)
    expect(peak).toBe(1)
  })
})
