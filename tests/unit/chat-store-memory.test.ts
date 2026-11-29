// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  AppApi,
  ChatMessage,
  Conversation,
  MemoryListResult,
  MemoryMutationResult,
  MemoryUpdatedPayload
} from '../../src/shared/types'
import { useChatStore } from '../../src/renderer/src/stores/chatStore'

const profile = {
  id: 'm1',
  name: '本地模型',
  baseUrl: 'http://127.0.0.1:9/v1',
  model: 'test',
  apiKeyMasked: 'sk-***',
  temperature: 0.7
}

const configView = {
  version: 1 as const,
  profiles: [profile],
  activeProfileId: 'm1',
  imageProfiles: [],
  activeImageProfileId: null,
  personas: [],
  stickers: [],
  sidebarCollapsed: false
}

function conversation(overrides: Partial<Conversation> = {}): Conversation {
  return {
    id: 'c1',
    title: '新对话',
    createdAt: 1,
    updatedAt: 1,
    profileId: 'm1',
    personaId: null,
    messages: [],
    ...overrides
  }
}

function memoryResult(items: MemoryListResult['items'] = []): MemoryListResult {
  return { items, limits: { core: 60, detail: 300 }, corrupted: false }
}

function memoryItem(id: string, content: string): MemoryListResult['items'][number] {
  return {
    id,
    kind: 'detail',
    content,
    source: 'manual',
    enabled: true,
    createdAt: 1,
    updatedAt: 1
  }
}

let memoryUpdated: ((payload: MemoryUpdatedPayload) => void) | null = null
let conversations: Conversation[]
let memoryByPersona: Record<string, MemoryListResult>

function createApi() {
  return {
    getConfig: vi.fn(async () => ({
      config: configView,
      activeProfile: profile,
      activeImageProfile: null,
      builtinPersonas: []
    })),
    listConversations: vi.fn(async () =>
      conversations.map((item) => ({
        id: item.id,
        title: item.title,
        updatedAt: item.updatedAt,
        profileId: item.profileId,
        personaId: item.personaId
      }))
    ),
    getConversation: vi.fn(
      async (id: string) => conversations.find((item) => item.id === id)!
    ),
    listStickers: vi.fn(async () => []),
    listMemory: vi.fn(async (input: { personaId: string | null }) =>
      memoryByPersona[input.personaId ?? '__none__'] ?? memoryResult()
    ),
    addMemory: vi.fn(
      async (input: {
        conversationId: string
        personaId: string | null
        kind: 'core' | 'detail'
        content: string
      }): Promise<MemoryMutationResult> => ({
        ok: true as const,
        item: memoryItem('new', input.content)
      })
    ),
    updateMemory: vi.fn(async () => ({ ok: true as const })),
    deleteMemory: vi.fn(async () => ({ ok: true as const })),
    clearMemory: vi.fn(async () => ({ ok: true as const })),
    setConversationProfile: vi.fn(async (_id: string, _profileId: string) => ({ ok: true as const })),
    setConversationPersona: vi.fn(
      async (_id: string, _personaId: string | null) => conversation()
    ),
    deleteConversation: vi.fn(async (_id: string) => ({ ok: true as const })),
    onChatDelta: vi.fn((_callback: (payload: unknown) => void) => () => {}),
    onChatDone: vi.fn((_callback: (payload: unknown) => void) => () => {}),
    onChatError: vi.fn((_callback: (payload: unknown) => void) => () => {}),
    onImageProgress: vi.fn((_callback: (payload: unknown) => void) => () => {}),
    onImageDone: vi.fn((_callback: (payload: unknown) => void) => () => {}),
    onImageError: vi.fn((_callback: (payload: unknown) => void) => () => {}),
    onMemoryUpdated: vi.fn((callback: (payload: MemoryUpdatedPayload) => void) => {
      memoryUpdated = callback
      return () => {}
    }),
    onDiaryUpdated: vi.fn((_callback: (payload: unknown) => void) => () => {}),
    getQqStatus: vi.fn(async () => ({
      running: false,
      port: null,
      lastError: null,
      lastMessageAt: null,
      handled: 0,
      failed: 0
    })),
    onQqStatus: vi.fn((_callback: (payload: unknown) => void) => () => {}),
    onStickerCaptionProgress: vi.fn(
      (_callback: (payload: unknown) => void) => () => {}
    ),
    onConversationsChanged: vi.fn((_callback: () => void) => () => {})
  }
}

let api: ReturnType<typeof createApi>

function state() {
  return useChatStore.getState()
}

beforeEach(async () => {
  vi.clearAllMocks()
  memoryUpdated = null
  conversations = [conversation()]
  memoryByPersona = {}

  api = createApi()
  Object.defineProperty(window, 'api', {
    value: api as unknown as AppApi,
    configurable: true
  })

  useChatStore.setState({
    initialized: false,
    config: null,
    activeProfile: null,
    activeImageProfile: null,
    builtinPersonas: [],
    stickers: [],
    conversations: [],
    current: null,
    streams: {},
    imageProgress: {},
    sidebarCollapsed: false,
    settingsOpen: false,
    draft: '',
    imageMode: 'chat',
    error: null,
    memory: null,
    memoryOpen: false,
    memoryError: null
  })

  await state().init()
})

describe('chatStore memory', () => {
  it('初始化后加载当前会话当前人格的记忆', () => {
    expect(api.listMemory).toHaveBeenCalledWith({ conversationId: 'c1', personaId: null })
    expect(state().memory).toEqual(memoryResult())
  })

  it('切换人格后重新加载该人格的记忆', async () => {
    memoryByPersona['builtin:coder'] = memoryResult([memoryItem('m1', '偏好 TypeScript')])

    await state().setPersona('builtin:coder')

    expect(api.listMemory).toHaveBeenLastCalledWith({
      conversationId: 'c1',
      personaId: 'builtin:coder'
    })
    expect(state().memory?.items).toHaveLength(1)
  })

  it('记忆更新事件只刷新当前会话当前人格', async () => {
    const before = api.listMemory.mock.calls.length

    memoryUpdated?.({ conversationId: 'c1', personaId: 'builtin:coder' })
    await Promise.resolve()
    expect(api.listMemory).toHaveBeenCalledTimes(before)

    memoryUpdated?.({ conversationId: 'c1', personaId: null })
    await vi.waitFor(() => expect(api.listMemory.mock.calls.length).toBe(before + 1))
  })

  it('添加记忆失败时返回后端文案且不刷新', async () => {
    api.addMemory.mockResolvedValueOnce({
      ok: false,
      message: '细节记忆已满 300 条，请先删除或停用部分记忆'
    })

    const message = await state().addMemory('detail', '用户喜欢喝咖啡')

    expect(message).toBe('细节记忆已满 300 条，请先删除或停用部分记忆')
    expect(api.listMemory).toHaveBeenCalledTimes(1)
  })

  it('添加记忆成功后刷新列表', async () => {
    const message = await state().addMemory('core', '用户叫小林')

    expect(message).toBeNull()
    expect(api.addMemory).toHaveBeenCalledWith({
      conversationId: 'c1',
      personaId: null,
      kind: 'core',
      content: '用户叫小林'
    })
    expect(api.listMemory).toHaveBeenCalledTimes(2)
  })

  it('删除当前会话时清空记忆状态', async () => {
    useChatStore.setState({
      memoryOpen: true,
      memory: memoryResult([memoryItem('m1', '甲')])
    })

    await state().deleteConversation('c1')

    expect(state().memory).toBeNull()
    expect(state().memoryOpen).toBe(false)
  })
})

describe('saveMemoryFromMessage', () => {
  function textMessage(overrides: Partial<ChatMessage> = {}): ChatMessage {
    return {
      id: 'a1',
      role: 'assistant',
      kind: 'text',
      content: '你好',
      status: 'done',
      createdAt: 2,
      ...overrides
    }
  }

  it('助手消息去掉 Markdown 后存为细节记忆', async () => {
    useChatStore.setState({
      current: conversation({
        messages: [textMessage({ content: '## 建议\n\n用 **TypeScript**。' })]
      })
    })

    const notice = await state().saveMemoryFromMessage('a1')

    expect(notice).toBe('已存入记忆')
    expect(api.addMemory).toHaveBeenCalledWith({
      conversationId: 'c1',
      personaId: null,
      kind: 'detail',
      content: '建议 用 TypeScript。'
    })
    expect(api.listMemory).toHaveBeenCalledTimes(2)
  })

  it('用户消息按原文归一化后存入当前人格', async () => {
    useChatStore.setState({
      builtinPersonas: [
        {
          id: 'builtin:coder',
          name: '编程搭子',
          description: '',
          systemPrompt: '',
          builtin: true
        }
      ],
      current: conversation({
        personaId: 'builtin:coder',
        messages: [textMessage({ role: 'user', content: '  多行\n内容  ' })]
      })
    })

    const notice = await state().saveMemoryFromMessage('a1')

    expect(notice).toBe('已存入「编程搭子」的记忆')
    expect(api.addMemory).toHaveBeenCalledWith({
      conversationId: 'c1',
      personaId: 'builtin:coder',
      kind: 'detail',
      content: '多行 内容'
    })
  })

  it('存入其他人格时不刷新当前列表', async () => {
    useChatStore.setState({
      current: conversation({
        messages: [textMessage({ personaId: 'builtin:writer', content: '旧人格的回答' })]
      })
    })

    const notice = await state().saveMemoryFromMessage('a1')

    expect(notice).toBe('已存入记忆')
    expect(api.addMemory).toHaveBeenCalledWith(
      expect.objectContaining({ personaId: 'builtin:writer' })
    )
    expect(api.listMemory).toHaveBeenCalledTimes(1)
  })

  it('非文本消息与空内容都拒绝保存', async () => {
    useChatStore.setState({
      current: conversation({
        messages: [
          textMessage({ kind: 'sticker', content: '开心' }),
          textMessage({ id: 'a2', content: '![图](a.png)' })
        ]
      })
    })

    expect(await state().saveMemoryFromMessage('a1')).toBe('这条消息没有可保存的文字')
    expect(await state().saveMemoryFromMessage('a2')).toBe('这条消息没有可保存的文字')
    expect(api.addMemory).not.toHaveBeenCalled()
  })
})


describe('conversation selection ordering', () => {
  it('keeps the latest selection when older requests finish later', async () => {
    let resolveA!: (value: Conversation) => void
    const a = new Promise<Conversation>(resolve => { resolveA = resolve })
    window.api.getConversation = vi.fn((id: string) => id === 'a' ? a : Promise.resolve(conversation({ id })))
    useChatStore.setState({ current: null })
    const first = useChatStore.getState().selectConversation('a')
    await useChatStore.getState().selectConversation('b')
    resolveA(conversation({ id: 'a' }))
    await first
    expect(useChatStore.getState().current?.id).toBe('b')
  })

  it('cancels a pending selection when the current conversation is selected again', async () => {
    let resolve!: (value: Conversation) => void
    window.api.getConversation = vi.fn(() => new Promise<Conversation>(done => { resolve = done }))
    useChatStore.setState({ current: conversation({ id: 'b' }) })
    const first = useChatStore.getState().selectConversation('a')
    await useChatStore.getState().selectConversation('b')
    resolve(conversation({ id: 'a' }))
    await first
    expect(useChatStore.getState().current?.id).toBe('b')
  })
})


describe('conversation setting races', () => {
  it('A 的人格保存返回时不覆盖当前 B 会话', async () => {
    let finish!: (value: Conversation) => void
    api.setConversationPersona.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const pending = state().setPersona('builtin:coder')
    const other = conversation({ id: 'c2', personaId: 'builtin:writer' })
    useChatStore.setState({ current: other })
    finish(conversation({ personaId: 'builtin:coder' }))
    await pending
    expect(state().current).toEqual(other)
    expect(state().conversations.find(item => item.id === 'c1')?.personaId).toBe('builtin:coder')
  })

  it('A 的模型保存返回时不覆盖当前 B 会话', async () => {
    let finish!: (value: { ok: true }) => void
    api.setConversationProfile.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const pending = state().setProfile('m2')
    const other = conversation({ id: 'c2', profileId: 'm3' })
    useChatStore.setState({ current: other })
    finish({ ok: true })
    await pending
    expect(state().current).toEqual(other)
    expect(state().conversations.find(item => item.id === 'c1')?.profileId).toBe('m2')
  })
})
