import { dialog, ipcMain, shell, type BrowserWindow } from 'electron'
import { randomUUID } from 'node:crypto'
import { resolve, sep } from 'node:path'
import type {
  ChatMessage,
  ChatProfileSecret,
  ChatRequestMessage,
  Conversation,
  DiaryUpdateInput,
  ImageGenerateInput,
  ImageProfileInput,
  MemoryAddInput,
  MemoryArchiveResult,
  MemoryDeleteInput,
  MemoryQuery,
  MemoryRebuildResult,
  MemoryUpdateInput,
  ModelProfileInput,
  PersonaInput,
  Sticker,
  WallpaperSelection,
  WallpaperSettings
} from '../shared/types'
import { buildContextMessages } from './chat/context'
import { buildStickerInstruction } from './chat/prompt'
import { ChatService } from './chat/service'
import { DEFAULT_CONVERSATION_TITLE, deriveTitle } from './chat/title'
import type { DiaryService } from './diary/service'
import { AppError, mapFetchError } from './errors'
import {
  listComfyCheckpoints,
  resolveImageInput,
  testImageConnection
} from './image/connect'
import { ImageService } from './image/service'
import {
  pickActiveRecallItem,
  renderActiveRecallBlock,
  shouldAttemptActiveRecall
} from './memory/active-recall'
import { completedTurns } from './memory/extractor'
import { createMemoryHandlers } from './memory/handlers'
import { buildMemoryBlock } from './memory/inject'
import type { MemoryStore } from './memory/store'
import { BUILTIN_PERSONAS } from './personas/builtin'
import type { ConfigStore } from './storage/config'
import { normalizeWallpaperSelection } from './storage/config'
import type { ConversationRepo } from './storage/conversations'
import type { StickerService } from './stickers/service'
import type { WallpaperService } from './wallpaper/service'

export interface IpcDeps {
  configStore: ConfigStore
  repo: ConversationRepo
  chatService: ChatService
  stickerService: StickerService
  wallpaperService: WallpaperService
  tintTitleBar: (selection: WallpaperSelection | null) => void
  memoryStore: MemoryStore
  diaryService: DiaryService
  imagesRoot: string
  getWindow: () => BrowserWindow | null
  exportArchive: () => Promise<MemoryArchiveResult>
  rebuildIndex: () => Promise<MemoryRebuildResult>
  onTurnComplete?: (conversationId: string, personaId: string | null) => void
}

interface ChatSendInput {
  conversationId: string
  userMessageId: string
  assistantMessageId: string
  content: string
  stickerId?: string
}

interface ActiveTask {
  conversationId: string
  controller: AbortController
}

export function registerIpc(deps: IpcDeps): void {
  const {
    configStore,
    repo,
    chatService,
    stickerService,
    wallpaperService,
    tintTitleBar,
    memoryStore,
    diaryService,
    imagesRoot,
    getWindow,
    exportArchive,
    rebuildIndex,
    onTurnComplete
  } = deps
  let activeTask: ActiveTask | null = null

  const send = (channel: string, payload: unknown): void => {
    getWindow()?.webContents.send(channel, payload)
  }

  const imageService = new ImageService({
    config: configStore,
    repo,
    imagesRoot,
    emit: send,
    isChatBusy: () => activeTask !== null
  })

  async function persistMessage(
    conversationId: string,
    messageId: string,
    patch: Partial<ChatMessage>
  ): Promise<void> {
    try {
      await repo.mutate(conversationId, (draft) => {
        const message = draft.messages.find((item) => item.id === messageId)
        if (message) Object.assign(message, patch)
      })
    } catch {
      // 会话可能已被删除，落盘失败不影响事件收尾
    }
  }

  async function runStream(params: {
    conversationId: string
    messageId: string
    personaId: string | null
    profile: ChatProfileSecret
    messages: ChatRequestMessage[]
    controller: AbortController
  }): Promise<void> {
    const {
      conversationId,
      messageId,
      personaId,
      profile,
      messages,
      controller
    } = params
    let content = ''

    try {
      content = await chatService.stream({
        profile,
        messages,
        signal: controller.signal,
        onDelta: (delta) => {
          content += delta
          send('chat:delta', { conversationId, messageId, delta })
        }
      })

      await persistMessage(conversationId, messageId, {
        content,
        status: 'done',
        error: undefined
      })
      send('chat:done', { conversationId, messageId, content })
      onTurnComplete?.(conversationId, personaId)
    } catch (error) {
      const appError = mapFetchError(error)
      const status = appError.code === 'aborted' ? 'aborted' : 'error'
      await persistMessage(conversationId, messageId, {
        content,
        status,
        error:
          status === 'error'
            ? { code: appError.code, message: appError.message }
            : undefined
      })
      send('chat:error', {
        conversationId,
        messageId,
        code: appError.code,
        message: appError.message,
        content
      })
      if (status === 'aborted') {
        onTurnComplete?.(conversationId, personaId)
      }
    } finally {
      if (activeTask?.controller === controller) activeTask = null
    }
  }

  ipcMain.handle('config:get', () => ({
    config: configStore.getView(),
    activeProfile: configStore.getActiveProfileView(),
    activeImageProfile: configStore.getActiveImageProfileView(),
    builtinPersonas: BUILTIN_PERSONAS
  }))

  ipcMain.handle(
    'config:saveProfile',
    (_event, profile: ModelProfileInput) => configStore.saveProfile(profile)
  )

  ipcMain.handle('config:deleteProfile', async (_event, { id }: { id: string }) => {
    await configStore.deleteProfile(id)
    return { ok: true }
  })

  ipcMain.handle(
    'config:setActiveProfile',
    async (_event, { id }: { id: string }) => {
      await configStore.setActiveProfile(id)
      return { ok: true }
    }
  )

  ipcMain.handle(
    'config:setSidebarCollapsed',
    async (_event, { collapsed }: { collapsed: boolean }) => {
      await configStore.setSidebarCollapsed(collapsed)
      return { ok: true }
    }
  )

  ipcMain.handle(
    'config:testConnection',
    async (_event, input: ModelProfileInput) => {
      const stored = input.id ? configStore.getProfileSecret(input.id) : null
      const apiKey = input.apiKey?.trim() || stored?.apiKey || ''
      if (!apiKey) return { ok: false, message: '请填写 API Key' }

      try {
        const response = await fetch(
          `${input.baseUrl.replace(/\/+$/, '')}/models`,
          {
            headers: { Authorization: `Bearer ${apiKey}` },
            signal: AbortSignal.timeout(15_000)
          }
        )
        if (!response.ok) {
          return { ok: false, message: `连接失败（HTTP ${response.status}）` }
        }
        return { ok: true, message: '连接成功' }
      } catch (error) {
        return { ok: false, message: mapFetchError(error).message }
      }
    }
  )

  ipcMain.handle(
    'persona:save',
    (_event, input: PersonaInput) => configStore.savePersona(input)
  )

  ipcMain.handle('persona:delete', async (_event, { id }: { id: string }) => {
    await configStore.deletePersona(id)
    return { ok: true }
  })

  ipcMain.handle(
    'persona:duplicate',
    (_event, { id }: { id: string }) => configStore.duplicatePersona(id)
  )

  ipcMain.handle('sticker:list', () => stickerService.list())

  ipcMain.handle('sticker:import', async () => {
    const result = await dialog.showOpenDialog({
      title: '导入表情包',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: '图片', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp'] }
      ]
    })
    if (result.canceled || result.filePaths.length === 0) {
      return { imported: [], errors: [] }
    }
    return stickerService.import(result.filePaths)
  })

  ipcMain.handle(
    'sticker:rename',
    (_event, { id, name }: { id: string; name: string }) =>
      stickerService.rename(id, name)
  )

  ipcMain.handle('sticker:delete', async (_event, { id }: { id: string }) => {
    await stickerService.delete(id)
    return { ok: true }
  })

  const requireWallpaperSelection = (
    selection: WallpaperSelection | null
  ): WallpaperSelection | null => {
    if (!selection) return null
    const normalized = normalizeWallpaperSelection(
      selection,
      configStore.getWallpaperAssets()
    )
    if (!normalized) throw new AppError('not_found', '壁纸不存在')
    return normalized
  }

  ipcMain.handle('wallpaper:import', async () => {
    const result = await dialog.showOpenDialog({
      title: '导入壁纸',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp'] }]
    })
    if (result.canceled || result.filePaths.length === 0) {
      return { imported: [], errors: [] }
    }
    return wallpaperService.import(result.filePaths)
  })

  ipcMain.handle(
    'wallpaper:rename',
    (_event, { id, name }: { id: string; name: string }) =>
      wallpaperService.rename(id, name)
  )

  ipcMain.handle('wallpaper:usage', () => wallpaperService.usage())

  ipcMain.handle('wallpaper:delete', async (_event, { id }: { id: string }) => {
    await wallpaperService.delete(id)
    return { ok: true }
  })

  ipcMain.handle(
    'wallpaper:setDefault',
    async (_event, { selection }: { selection: WallpaperSelection | null }) => {
      await configStore.setDefaultWallpaper(requireWallpaperSelection(selection))
      return { ok: true }
    }
  )

  ipcMain.handle(
    'wallpaper:setConversation',
    async (
      _event,
      { id, selection }: { id: string; selection: WallpaperSelection | null }
    ) => {
      await repo.setWallpaper(id, requireWallpaperSelection(selection))
      return { ok: true }
    }
  )

  ipcMain.handle(
    'wallpaper:saveSettings',
    async (_event, settings: WallpaperSettings) => {
      await configStore.saveWallpaperSettings(settings)
      return { ok: true }
    }
  )

  ipcMain.handle(
    'wallpaper:tintTitleBar',
    (_event, { selection }: { selection: WallpaperSelection | null }) => {
      tintTitleBar(requireWallpaperSelection(selection))
      return { ok: true }
    }
  )

  ipcMain.handle(
    'config:saveImageProfile',
    (_event, input: ImageProfileInput) => configStore.saveImageProfile(input)
  )

  ipcMain.handle(
    'config:deleteImageProfile',
    async (_event, { id }: { id: string }) => {
      await configStore.deleteImageProfile(id)
      return { ok: true }
    }
  )

  ipcMain.handle(
    'config:setActiveImageProfile',
    async (_event, { id }: { id: string }) => {
      await configStore.setActiveImageProfile(id)
      return { ok: true }
    }
  )

  ipcMain.handle(
    'config:testImageConnection',
    async (_event, input: ImageProfileInput) => {
      const stored = input.id
        ? configStore.getImageProfileSecret(input.id)
        : null
      return testImageConnection(resolveImageInput(input, stored))
    }
  )

  ipcMain.handle(
    'config:listComfyCheckpoints',
    async (_event, input: ImageProfileInput) => {
      const stored = input.id
        ? configStore.getImageProfileSecret(input.id)
        : null
      return listComfyCheckpoints(resolveImageInput(input, stored))
    }
  )

  ipcMain.handle('conversation:list', () => repo.list())

  ipcMain.handle(
    'conversation:get',
    (_event, { id }: { id: string }) => repo.get(id)
  )

  ipcMain.handle(
    'conversation:create',
    (_event, { profileId, personaId }: { profileId: string; personaId?: string | null }) =>
      repo.create(profileId, personaId ?? null)
  )

  ipcMain.handle(
    'conversation:rename',
    (_event, { id, title }: { id: string; title: string }) =>
      repo.rename(id, title)
  )

  ipcMain.handle('conversation:delete', async (_event, { id }: { id: string }) => {
    if (activeTask?.conversationId === id) activeTask.controller.abort()
    if (imageService.busyConversationId() === id) await imageService.abort(id)
    await repo.delete(id)
    return { ok: true }
  })

  ipcMain.handle(
    'conversation:setProfile',
    async (_event, { id, profileId }: { id: string; profileId: string }) => {
      await repo.setProfile(id, profileId)
      return { ok: true }
    }
  )

  ipcMain.handle(
    'conversation:setPersona',
    async (
      _event,
      { id, personaId }: { id: string; personaId: string | null }
    ) => {
      if (personaId && !configStore.getPersona(personaId)) {
        throw new AppError('not_found', '人格不存在')
      }
      await repo.setPersona(id, personaId)
      return { ok: true }
    }
  )

  ipcMain.handle('chat:abort', async (_event, { conversationId }: { conversationId: string }) => {
    if (activeTask?.conversationId === conversationId) {
      activeTask.controller.abort()
    }
    return { ok: true }
  })

  const memoryHandlers = createMemoryHandlers(memoryStore)

  ipcMain.handle('memory:list', (_event, input: MemoryQuery) =>
    memoryHandlers.list(input)
  )
  ipcMain.handle('memory:add', (_event, input: MemoryAddInput) =>
    memoryHandlers.add(input)
  )
  ipcMain.handle('memory:update', (_event, input: MemoryUpdateInput) =>
    memoryHandlers.update(input)
  )
  ipcMain.handle('memory:delete', (_event, input: MemoryDeleteInput) =>
    memoryHandlers.remove(input)
  )
  ipcMain.handle('memory:clear', (_event, input: MemoryQuery) =>
    memoryHandlers.clear(input)
  )
  ipcMain.handle('memory:exportArchive', () => exportArchive())
  ipcMain.handle('memory:rebuildIndex', () => rebuildIndex())

  ipcMain.handle(
    'diary:list',
    (_event, { personaId }: { personaId: string | null }) =>
      diaryService.list(personaId)
  )
  ipcMain.handle(
    'diary:generate',
    (_event, { personaId, date }: { personaId: string | null; date: string }) =>
      diaryService.generate(personaId, date)
  )
  ipcMain.handle('diary:update', (_event, input: DiaryUpdateInput) =>
    diaryService.update(input)
  )
  ipcMain.handle(
    'diary:delete',
    async (_event, { personaId, date }: { personaId: string | null; date: string }) => {
      await diaryService.delete(personaId, date)
      return { ok: true }
    }
  )

  ipcMain.handle('chat:send', async (_event, input: ChatSendInput) => {
    if (activeTask || imageService.isBusy()) {
      throw new AppError('server', '请先停止当前生成')
    }

    const conversation = await repo.get(input.conversationId)
    const sticker = input.stickerId ? stickerService.resolve(input.stickerId) : null
    if (input.stickerId && !sticker) {
      throw new AppError('not_found', '表情包不存在')
    }

    const profile = configStore.getProfileSecret(conversation.profileId)
    if (!profile) {
      throw new AppError('not_found', '所用模型已删除，请到设置中重新选择')
    }

    const updated = await repo.mutate(input.conversationId, (draft) => {
      applyUserMessage(draft, input, sticker)
      draft.messages.push({
        id: input.assistantMessageId,
        role: 'assistant',
        kind: 'text',
        content: '',
        personaId: draft.personaId,
        status: 'streaming',
        createdAt: Date.now()
      })
      if (draft.title === DEFAULT_CONVERSATION_TITLE) {
        draft.title = deriveTitle({
          kind: sticker ? 'sticker' : 'text',
          content: input.content,
          stickerName: sticker?.name
        })
      }
    })

    const controller = new AbortController()
    activeTask = { conversationId: input.conversationId, controller }

    const persona = configStore.getPersona(updated.personaId)
    const memory = await memoryStore.read(updated.id, updated.personaId)
    const now = Date.now()
    const completed = completedTurns(updated.messages, updated.personaId)
    // 最近日记只用于保持叙事连续，读取失败不影响本轮回复
    const diaryBlock = await diaryService.recentBlock(updated.personaId)

    // 主动回忆：隔满 8 轮后以 15% 概率唤起一条旧事，交给模型自然提起
    let activeRecallBlock: string | null = null
    if (
      shouldAttemptActiveRecall(
        completed,
        memory.memory.lastActiveRecallTurn,
        Math.random
      )
    ) {
      const recalled = pickActiveRecallItem(memory.memory.items, now)
      if (recalled) {
        activeRecallBlock = renderActiveRecallBlock(recalled)
        await memoryStore.noteActiveRecall({
          conversationId: updated.id,
          personaId: updated.personaId,
          turn: completed
        })
      }
    }

    const messages = buildContextMessages({
      messages: updated.messages,
      personaPrompt: persona?.systemPrompt,
      stickerInstruction: buildStickerInstruction(stickerService.list()),
      memoryBlock: buildMemoryBlock(memory.memory.items, {
        query: input.content,
        now,
        episodes: memory.memory.episodes,
        triples: memory.memory.triples
      }),
      activeRecallBlock,
      diaryBlock
    })

    void runStream({
      conversationId: input.conversationId,
      messageId: input.assistantMessageId,
      personaId: conversation.personaId,
      profile,
      messages,
      controller
    })

    return { ok: true }
  })

  ipcMain.handle(
    'image:generate',
    (_event, input: ImageGenerateInput) => imageService.generate(input)
  )

  ipcMain.handle(
    'image:abort',
    (_event, { conversationId }: { conversationId: string }) =>
      imageService.abort(conversationId)
  )

  ipcMain.handle(
    'image:reveal',
    async (_event, { conversationId, file }: { conversationId: string; file: string }) => {
      const root = resolve(deps.imagesRoot)
      const target = resolve(root, conversationId, file)

      if (!target.startsWith(`${root}${sep}`)) {
        throw new AppError('not_found', '图片不存在')
      }

      shell.showItemInFolder(target)
      return { ok: true }
    }
  )
}

function applyUserMessage(
  conversation: Conversation,
  input: ChatSendInput,
  sticker: Sticker | null
): void {
  const index = conversation.messages.findIndex(
    (message) => message.id === input.userMessageId
  )

  if (index !== -1) {
    conversation.messages = conversation.messages.slice(0, index + 1)
    conversation.messages[index].content = input.content
    return
  }

  conversation.messages.push({
    id: input.userMessageId,
    role: 'user',
    kind: sticker ? 'sticker' : 'text',
    content: input.content,
    ...(sticker ? { sticker } : {}),
    personaId: conversation.personaId,
    status: 'done',
    createdAt: Date.now()
  })
}

export function createMessageId(): string {
  return randomUUID()
}
