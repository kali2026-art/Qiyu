// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  AppApi,
  ChatMessage,
  Conversation,
  ImageDonePayload,
  ImageErrorPayload,
  ImageGenerateInput,
  ImageProgressPayload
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

const imageProfile = {
  id: 'i1',
  name: '本地 SD',
  provider: 'sdwebui' as const,
  baseUrl: 'http://127.0.0.1:7860',
  width: 1024,
  height: 1024,
  steps: 20,
  apiKeyMasked: ''
}

const configView = {
  version: 1 as const,
  profiles: [profile],
  activeProfileId: 'm1',
  imageProfiles: [imageProfile],
  activeImageProfileId: 'i1',
  personas: [],
  stickers: [],
  sidebarCollapsed: false
}

function conversation(): Conversation {
  return {
    id: 'c1',
    title: '新对话',
    createdAt: 1,
    updatedAt: 1,
    profileId: 'm1',
    personaId: null,
    messages: []
  }
}

interface Handlers {
  progress?: (payload: ImageProgressPayload) => void
  done?: (payload: ImageDonePayload) => void
  error?: (payload: ImageErrorPayload) => void
}

const handlers: Handlers = {}

function createApi() {
  return {
    getConfig: vi.fn(async () => ({
      config: configView,
      activeProfile: profile,
      activeImageProfile: imageProfile,
      builtinPersonas: []
    })),
    listConversations: vi.fn(async () => [conversation()]),
    getConversation: vi.fn(async () => conversation()),
    createConversation: vi.fn(async () => conversation()),
    listStickers: vi.fn(async () => []),
    sendChat: vi.fn(async (_input: unknown) => ({ ok: true as const })),
    generateImage: vi.fn(async (_input: ImageGenerateInput) => ({ ok: true as const })),
    abortChat: vi.fn(async (_conversationId: string) => ({ ok: true as const })),
    abortImage: vi.fn(async (_conversationId: string) => ({ ok: true as const })),
    onChatDelta: vi.fn((_callback: (payload: unknown) => void) => () => {}),
    onChatDone: vi.fn((_callback: (payload: unknown) => void) => () => {}),
    onChatError: vi.fn((_callback: (payload: unknown) => void) => () => {}),
    onImageProgress: vi.fn((callback: (payload: ImageProgressPayload) => void) => {
      handlers.progress = callback
      return () => {}
    }),
    onImageDone: vi.fn((callback: (payload: ImageDonePayload) => void) => {
      handlers.done = callback
      return () => {}
    }),
    onImageError: vi.fn((callback: (payload: ImageErrorPayload) => void) => {
      handlers.error = callback
      return () => {}
    }),
    listMemory: vi.fn(async () => ({
      items: [],
      limits: { core: 60, detail: 300 },
      corrupted: false
    })),
    onMemoryUpdated: vi.fn((_callback: (payload: unknown) => void) => () => {}),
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

function imageAttachment(): ChatMessage['images'] extends (infer T)[] | undefined ? T : never {
  return {
    id: 'img1',
    file: 'img1.png',
    width: 1024,
    height: 1024,
    prompt: '一只白猫',
    provider: 'sdwebui'
  }
}

beforeEach(async () => {
  vi.clearAllMocks()
  delete handlers.progress
  delete handlers.done
  delete handlers.error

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
    imageMode: 'chat',
    sidebarCollapsed: false,
    settingsOpen: false,
    draft: '',
    error: null
  })

  await state().init()
})

describe('chatStore 生图', () => {
  it('生图模式发送时插入两条 image 消息并调用主进程', async () => {
    state().setImageMode('image')
    await state().sendMessage('一只白猫')

    const current = state().current
    expect(current?.messages).toHaveLength(2)
    expect(current?.messages[0]).toMatchObject({
      role: 'user',
      kind: 'image',
      content: '一只白猫',
      status: 'done'
    })
    expect(current?.messages[1]).toMatchObject({
      role: 'assistant',
      kind: 'image',
      content: '',
      images: [],
      status: 'streaming'
    })

    expect(api.sendChat).not.toHaveBeenCalled()
    expect(api.generateImage).toHaveBeenCalledTimes(1)
    expect(api.generateImage.mock.calls[0][0]).toEqual({
      conversationId: 'c1',
      userMessageId: current?.messages[0].id,
      assistantMessageId: current?.messages[1].id,
      prompt: '一只白猫'
    })
    expect(state().imageProgress.c1).toEqual({
      messageId: current?.messages[1].id,
      progress: 0,
      phase: '准备中'
    })
    expect(state().draft).toBe('')
  })

  it('/image 前缀触发生图且前缀不进入正文', async () => {
    await state().sendMessage('/image 一只黑猫')

    expect(api.generateImage).toHaveBeenCalledTimes(1)
    expect(api.generateImage.mock.calls[0][0].prompt).toBe('一只黑猫')
    expect(api.sendChat).not.toHaveBeenCalled()
    expect(state().current?.messages[0].content).toBe('一只黑猫')
  })

  it('没有生图配置时打开设置且不发送', async () => {
    useChatStore.setState({ activeImageProfile: null })
    state().setImageMode('image')
    await state().sendMessage('一只猫')

    expect(state().settingsOpen).toBe(true)
    expect(api.generateImage).not.toHaveBeenCalled()
    expect(state().current?.messages).toHaveLength(0)
  })

  it('进度与完成事件更新消息', async () => {
    state().setImageMode('image')
    await state().sendMessage('一只白猫')
    const assistant = state().current!.messages[1]

    handlers.progress?.({
      conversationId: 'c1',
      messageId: assistant.id,
      progress: 42,
      phase: '采样中'
    })
    expect(state().imageProgress.c1).toEqual({
      messageId: assistant.id,
      progress: 42,
      phase: '采样中'
    })

    const image = imageAttachment()
    handlers.done?.({ conversationId: 'c1', messageId: assistant.id, image })

    expect(state().imageProgress.c1).toBeUndefined()
    expect(state().current?.messages[1]).toMatchObject({
      images: [image],
      status: 'done'
    })
  })

  it('生图失败标记消息错误且不写全局错误', async () => {
    state().setImageMode('image')
    await state().sendMessage('一只白猫')
    const assistant = state().current!.messages[1]

    handlers.error?.({
      conversationId: 'c1',
      messageId: assistant.id,
      code: 'server',
      message: '生图服务不可用'
    })

    expect(state().imageProgress.c1).toBeUndefined()
    expect(state().current?.messages[1].status).toBe('error')
    expect(state().current?.messages[1].error).toEqual({
      code: 'server',
      message: '生图服务不可用'
    })
    expect(state().error).toBeNull()
  })

  it('生图停止标记 aborted 且不写错误', async () => {
    state().setImageMode('image')
    await state().sendMessage('一只白猫')
    const assistant = state().current!.messages[1]

    handlers.error?.({
      conversationId: 'c1',
      messageId: assistant.id,
      code: 'aborted',
      message: '已停止'
    })

    expect(state().current?.messages[1].status).toBe('aborted')
    expect(state().current?.messages[1].error).toBeUndefined()
    expect(state().error).toBeNull()
  })

  it('生图进行中停止调用 abortImage', async () => {
    state().setImageMode('image')
    await state().sendMessage('一只白猫')
    await state().stopGenerating()

    expect(api.abortImage).toHaveBeenCalledWith('c1')
    expect(api.abortChat).not.toHaveBeenCalled()
  })

  it('重新生成图片复用用户消息 id 与截断位置', async () => {
    state().setImageMode('image')
    await state().sendMessage('一只白猫')
    const user = state().current!.messages[0]
    const assistant = state().current!.messages[1]
    handlers.done?.({
      conversationId: 'c1',
      messageId: assistant.id,
      image: imageAttachment()
    })

    await state().regenerate(assistant.id)

    const input = api.generateImage.mock.calls[1][0]
    expect(input.userMessageId).toBe(user.id)
    expect(input.prompt).toBe('一只白猫')
    expect(state().current?.messages).toHaveLength(2)
    expect(state().current?.messages[0].id).toBe(user.id)
    expect(state().current?.messages[1].id).not.toBe(assistant.id)
  })

  it('编辑生图提示词后重新生成', async () => {
    state().setImageMode('image')
    await state().sendMessage('一只白猫')
    const user = state().current!.messages[0]
    const assistant = state().current!.messages[1]
    handlers.done?.({
      conversationId: 'c1',
      messageId: assistant.id,
      image: imageAttachment()
    })

    await state().editAndResend(user.id, '一只橘猫')

    const input = api.generateImage.mock.calls[1][0]
    expect(input.userMessageId).toBe(user.id)
    expect(input.prompt).toBe('一只橘猫')
    expect(state().current?.messages).toHaveLength(2)
    expect(state().current?.messages[0].content).toBe('一只橘猫')
  })
})
