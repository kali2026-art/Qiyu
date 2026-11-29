import { describe, expect, it, vi } from 'vitest'
import { MemoryExtractor } from '../../src/main/memory/extractor'
import type {
  ApplyConsolidationInput,
  ApplyContradictionsInput,
  ApplyEpisodeInput,
  ApplyExtractionInput,
  ApplyHabitsInput,
  ApplyTriplesInput
} from '../../src/main/memory/store'
import type {
  ChatMessage,
  ChatProfileSecret,
  ChatRequestMessage,
  Conversation,
  ConversationMemory,
  MemoryItem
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

/** 抽取提示词始终是纯文本；content 支持图文分段后取文本部分 */
function promptText(message: ChatRequestMessage): string {
  if (typeof message.content === 'string') return message.content
  return message.content
    .map((part) => (part.type === 'text' ? part.text : ''))
    .join('\n')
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

function seedItem(overrides: Partial<MemoryItem> = {}): MemoryItem {
  return {
    id: 's1',
    kind: 'detail',
    content: '用户喜欢喝咖啡',
    source: 'auto',
    enabled: true,
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  }
}

function turnsOf(count: number): ChatMessage[] {
  const messages: ChatMessage[] = []
  for (let index = 1; index <= count; index += 1) {
    messages.push(message({ id: `u${index}`, personaId: 'builtin:coder' }))
    messages.push(
      message({
        id: `a${index}`,
        role: 'assistant',
        personaId: 'builtin:coder',
        content: LONG
      })
    )
  }
  return messages
}

function createHarness(
  options: {
    messages?: ChatMessage[]
    completion?: string
    hasProfile?: boolean
    onArchive?: () => void | Promise<unknown>
    seedItems?: MemoryItem[]
  } = {}
) {
  const memories = new Map<string, ConversationMemory>()
  const keyOf = (conversationId: string, personaId: string | null): string =>
    `${conversationId}::${personaId ?? ''}`

  const emptyMemory = (
    conversationId: string,
    personaId: string | null
  ): ConversationMemory => ({
    conversationId,
    personaId,
    lastExtractedMessageId: null,
    items: (options.seedItems ?? []).map((item) => ({ ...item }))
  })

  const store = {
    read: vi.fn(async (conversationId: string, personaId: string | null) => {
      const existing = memories.get(keyOf(conversationId, personaId))
      const memory: ConversationMemory = existing
        ? { ...existing, items: [...existing.items] }
        : emptyMemory(conversationId, personaId)
      return { memory, corrupted: false, exists: true }
    }),
    applyExtraction: vi.fn(async (input: ApplyExtractionInput) => {
      const key = keyOf(input.conversationId, input.personaId)
      const existing =
        memories.get(key) ?? emptyMemory(input.conversationId, input.personaId)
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
            ...(input.turnIndex !== undefined
              ? { sourceTurnIndex: input.turnIndex }
              : {}),
            createdAt: 1,
            updatedAt: 1
          }))
        ]
      }
      memories.set(key, memory)
      return { ok: true, memory }
    }),
    applyConsolidation: vi.fn(async (input: ApplyConsolidationInput) => {
      const key = keyOf(input.conversationId, input.personaId)
      const existing =
        memories.get(key) ?? emptyMemory(input.conversationId, input.personaId)
      const memory: ConversationMemory = {
        ...existing,
        lastConsolidatedTurn: input.turn,
        items: [
          ...existing.items,
          ...input.insights.map((insight, index) => ({
            id: `insight-${index}`,
            kind: 'core' as const,
            content: insight.content,
            source: 'auto' as const,
            enabled: true,
            factLayer: 'consolidated' as const,
            createdAt: 1,
            updatedAt: 1
          }))
        ]
      }
      memories.set(key, memory)
      return { ok: true }
    }),
    applyContradictions: vi.fn(async (input: ApplyContradictionsInput) => {
      const key = keyOf(input.conversationId, input.personaId)
      const existing = memories.get(key)
      if (existing) {
        const retired = new Set(input.retiredIds)
        existing.items = existing.items.map((item) =>
          retired.has(item.id) ? { ...item, status: 'retired' as const } : item
        )
      }
      return { ok: true }
    }),
    applyEpisode: vi.fn(async (input: ApplyEpisodeInput) => {
      const key = keyOf(input.conversationId, input.personaId)
      const existing =
        memories.get(key) ?? emptyMemory(input.conversationId, input.personaId)
      const memory: ConversationMemory = {
        ...existing,
        lastEpisodeTurn: input.endTurn,
        ...(input.episode
          ? {
              episodes: [
                ...(existing.episodes ?? []),
                {
                  id: `ep-${(existing.episodes ?? []).length}`,
                  summary: input.episode.summary,
                  emotionalIntensity: input.episode.emotionalIntensity,
                  startTurn: input.startTurn,
                  endTurn: input.endTurn,
                  createdAt: 1
                }
              ]
            }
          : {})
      }
      memories.set(key, memory)
      return { ok: true }
    }),
    applyTriples: vi.fn(async (input: ApplyTriplesInput) => {
      const key = keyOf(input.conversationId, input.personaId)
      const existing =
        memories.get(key) ?? emptyMemory(input.conversationId, input.personaId)
      const memory: ConversationMemory = {
        ...existing,
        triples: [
          ...(existing.triples ?? []),
          ...input.triples.map((triple, index) => ({
            id: `kg-${index}`,
            subject: triple.subject,
            relation: triple.relation,
            object: triple.object,
            weight: triple.weight ?? 1,
            createdAt: 1,
            updatedAt: 1
          }))
        ]
      }
      memories.set(key, memory)
      return { ok: true }
    }),
    applyHabits: vi.fn(async (input: ApplyHabitsInput) => {
      const key = keyOf(input.conversationId, input.personaId)
      const existing = memories.get(key)
      if (!existing) return { ok: true, changed: false }

      const kept = existing.items.filter(
        (item) => !item.content.startsWith('习惯观察：')
      )
      const added = input.habits
        .filter((habit) => !kept.some((item) => item.content === habit))
        .map((habit, index) => ({
          id: `habit-${index}`,
          kind: 'detail' as const,
          content: habit,
          source: 'auto' as const,
          enabled: true,
          createdAt: 1,
          updatedAt: 1
        }))
      const changed = kept.length !== existing.items.length || added.length > 0
      if (changed) {
        memories.set(key, { ...existing, items: [...kept, ...added] })
      }
      return { ok: true, changed }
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
    onUpdated,
    onArchive: options.onArchive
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
      lastExtractedMessageId: 'a1',
      turnIndex: 1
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
      lastExtractedMessageId: 'a1',
      turnIndex: 1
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

  it('每完成 10 轮对话后导出一次记忆档案', async () => {
    const onArchive = vi.fn(async () => undefined)
    const messages: ChatMessage[] = []
    for (let index = 1; index <= 9; index += 1) {
      messages.push(message({ id: `u${index}`, personaId: 'builtin:coder' }))
      messages.push(
        message({
          id: `a${index}`,
          role: 'assistant',
          personaId: 'builtin:coder',
          content: LONG
        })
      )
    }

    const nine = createHarness({ messages, onArchive })
    nine.extractor.schedule('c1', 'builtin:coder')
    await nine.extractor.drainForTest()
    expect(nine.store.applyExtraction).toHaveBeenCalledTimes(1)
    expect(onArchive).not.toHaveBeenCalled()

    messages.push(message({ id: 'u10', personaId: 'builtin:coder' }))
    messages.push(
      message({
        id: 'a10',
        role: 'assistant',
        personaId: 'builtin:coder',
        content: LONG
      })
    )

    const ten = createHarness({ messages, onArchive })
    ten.extractor.schedule('c1', 'builtin:coder')
    await ten.extractor.drainForTest()

    expect(ten.store.applyExtraction).toHaveBeenCalledTimes(1)
    expect(onArchive).toHaveBeenCalledTimes(1)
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

  it('每 30 轮整合一次洞察并记录来源', async () => {
    const harness = createHarness({
      messages: turnsOf(30),
      seedItems: Array.from({ length: 6 }, (_, index) =>
        seedItem({ id: `s${index}`, content: `第${index}条完全不同的事实${index}` })
      )
    })
    harness.complete.mockImplementation(async (params: CompleteParams) =>
      promptText(params.messages[0]).includes('记忆整合')
        ? '[{"content":"用户整体偏好简洁高效的工具","triggers":["偏好"]}]'
        : '[]'
    )

    harness.extractor.schedule('c1', 'builtin:coder')
    await harness.extractor.drainForTest()

    expect(harness.store.applyConsolidation).toHaveBeenCalledTimes(1)
    const input = harness.store.applyConsolidation.mock.calls[0][0]
    expect(input.turn).toBe(30)
    expect(input.insights).toEqual([
      { content: '用户整体偏好简洁高效的工具', triggers: ['偏好'] }
    ])
    expect(input.derivedFrom).toHaveLength(6)
    expect(harness.store.applyContradictions).not.toHaveBeenCalled()
  })

  it('活跃记忆不足 6 条时不发起整合', async () => {
    const harness = createHarness({
      messages: turnsOf(30),
      seedItems: [seedItem({ id: 's1' })]
    })

    harness.extractor.schedule('c1', 'builtin:coder')
    await harness.extractor.drainForTest()

    const consolidationCalls = harness.complete.mock.calls.filter((call) =>
      promptText(call[0].messages[0]).includes('记忆整合')
    )
    expect(consolidationCalls).toHaveLength(0)
    expect(harness.store.applyConsolidation).not.toHaveBeenCalled()
  })

  it('每 20 轮做一次矛盾检查，退役回忆分较低的一条', async () => {
    const harness = createHarness({
      messages: turnsOf(20),
      seedItems: [
        seedItem({
          id: 'old',
          content: '用户喜欢喝美式咖啡',
          weight: 2,
          updatedAt: 1
        }),
        seedItem({
          id: 'new',
          content: '用户讨厌喝美式咖啡',
          weight: 2,
          updatedAt: 2
        })
      ]
    })
    harness.complete.mockImplementation(async (params: CompleteParams) =>
      promptText(params.messages[0]).includes('记忆审校')
        ? '[{"pair":1,"contradictory":true}]'
        : '[]'
    )

    harness.extractor.schedule('c1', 'builtin:coder')
    await harness.extractor.drainForTest()

    expect(harness.store.applyContradictions).toHaveBeenCalledTimes(1)
    expect(
      harness.store.applyContradictions.mock.calls[0][0].retiredIds
    ).toEqual(['old'])
    expect(harness.store.applyConsolidation).not.toHaveBeenCalled()
  })

  it('矛盾判断为否时不退役任何记忆', async () => {
    const harness = createHarness({
      messages: turnsOf(20),
      seedItems: [
        seedItem({ id: 'a', content: '用户喜欢喝美式咖啡', weight: 2 }),
        seedItem({ id: 'b', content: '用户讨厌喝美式咖啡', weight: 2 })
      ]
    })
    harness.complete.mockImplementation(async (params: CompleteParams) =>
      promptText(params.messages[0]).includes('记忆审校')
        ? '[{"pair":1,"contradictory":false}]'
        : '[]'
    )

    harness.extractor.schedule('c1', 'builtin:coder')
    await harness.extractor.drainForTest()

    expect(harness.store.applyContradictions).not.toHaveBeenCalled()
  })

  it('情绪平稳时每 10 轮生成一段情节并推进游标', async () => {
    const harness = createHarness({ messages: turnsOf(10) })
    harness.complete.mockImplementation(async (params: CompleteParams) =>
      promptText(params.messages[0]).includes('情节回忆')
        ? '{"summary":"这十轮围绕咖啡与搬家的闲聊，用户心情平稳","emotion":0.4,"keywords":["咖啡"]}'
        : '[]'
    )

    harness.extractor.schedule('c1', 'builtin:coder')
    await harness.extractor.drainForTest()

    expect(harness.store.applyEpisode).toHaveBeenCalledTimes(1)
    const input = harness.store.applyEpisode.mock.calls[0][0]
    expect(input.startTurn).toBe(1)
    expect(input.endTurn).toBe(10)
    expect(input.episode?.summary).toContain('咖啡')
    expect(input.episode?.emotionalIntensity).toBe(0.4)
  })

  it('窗口情绪浓烈时 6 轮即生成情节', async () => {
    const harness = createHarness({
      messages: turnsOf(6),
      seedItems: [
        seedItem({ id: 'hot', sourceTurnIndex: 1, emotionalIntensity: 0.9 })
      ]
    })
    harness.complete.mockImplementation(async (params: CompleteParams) =>
      promptText(params.messages[0]).includes('情节回忆')
        ? '{"summary":"用户激动地分享了录取喜讯","emotion":0.9}'
        : '[]'
    )

    harness.extractor.schedule('c1', 'builtin:coder')
    await harness.extractor.drainForTest()

    expect(harness.store.applyEpisode).toHaveBeenCalledTimes(1)
    expect(harness.store.applyEpisode.mock.calls[0][0].endTurn).toBe(6)
  })

  it('每 10 轮从新增事实中抽取实体关系三元组', async () => {
    const harness = createHarness({ messages: turnsOf(10) })
    harness.complete.mockImplementation(async (params: CompleteParams) => {
      const prompt = promptText(params.messages[0])
      if (prompt.includes('知识图谱')) {
        return '[{"subject":"妈妈","relation":"生日是","object":"10月16日"}]'
      }
      if (prompt.includes('情节回忆')) return '[]'
      return '[{"kind":"detail","content":"用户妈妈的生日是10月16日"}]'
    })

    harness.extractor.schedule('c1', 'builtin:coder')
    await harness.extractor.drainForTest()

    expect(harness.store.applyTriples).toHaveBeenCalledTimes(1)
    expect(harness.store.applyTriples.mock.calls[0][0].triples).toEqual([
      { subject: '妈妈', relation: '生日是', object: '10月16日' }
    ])
  })

  it('没有新增事实时不发起三元组抽取', async () => {
    const harness = createHarness({ messages: turnsOf(10) })

    harness.extractor.schedule('c1', 'builtin:coder')
    await harness.extractor.drainForTest()

    expect(harness.store.applyTriples).not.toHaveBeenCalled()
  })
})
