import { dialog, ipcMain, nativeImage, shell, type BrowserWindow } from 'electron'
import { readdir, readFile } from 'node:fs/promises'
import { extname, join, resolve, sep } from 'node:path'
import type {
  DiaryUpdateInput,
  ImageAttachment,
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
  PersonaVoice,
  QqConfigInput,
  StickerCaptionConfigInput,
  StickerCaptionInput,
  VoiceConfigInput,
  WallpaperSelection,
  WallpaperSettings
} from '../shared/types'
import { isLocalBaseUrl, STICKER_CAPTION_MAX_EDGE } from '../shared/types'
import type { TurnService } from './chat/turn'
import type { DiaryService } from './diary/service'
import { AppError, mapFetchError } from './errors'
import {
  listComfyCheckpoints,
  resolveImageInput,
  testImageConnection
} from './image/connect'
import { ImageService } from './image/service'
import { importChatImages } from './image/upload'
import { createMemoryHandlers } from './memory/handlers'
import { loadMemoryGraph } from './memory/graph'
import type { MemoryStore } from './memory/store'
import { BUILTIN_PERSONAS } from './personas/builtin'
import type { QqService } from './qq/service'
import type { ConfigStore } from './storage/config'
import { normalizeWallpaperSelection } from './storage/config'
import type { ConversationRepo } from './storage/conversations'
import { StickerCaptioner } from './stickers/captioner'
import type { StickerService } from './stickers/service'
import type { VoiceService } from './voice/service'
import type { WallpaperService } from './wallpaper/service'

export interface IpcDeps {
  configStore: ConfigStore
  repo: ConversationRepo
  turnService: TurnService
  qqService: QqService
  stickerService: StickerService
  voiceService: VoiceService
  wallpaperService: WallpaperService
  tintTitleBar: (selection: WallpaperSelection | null) => void
  memoryStore: MemoryStore
  diaryService: DiaryService
  imagesRoot: string
  getWindow: () => BrowserWindow | null
  exportArchive: () => Promise<MemoryArchiveResult>
  rebuildIndex: () => Promise<MemoryRebuildResult>
}

interface ChatSendInput {
  conversationId: string
  userMessageId: string
  assistantMessageId: string
  content: string
  stickerId?: string
  images?: ImageAttachment[]
}

const STICKER_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif'
}

async function encodeStickerImage(file: string): Promise<string> {
  const image = nativeImage.createFromPath(file)
  if (!image.isEmpty()) {
    const { width, height } = image.getSize()
    const maxEdge = Math.max(width, height)
    const scaled =
      maxEdge > STICKER_CAPTION_MAX_EDGE
        ? image.resize({
            width: Math.max(
              1,
              Math.round((width * STICKER_CAPTION_MAX_EDGE) / maxEdge)
            ),
            height: Math.max(
              1,
              Math.round((height * STICKER_CAPTION_MAX_EDGE) / maxEdge)
            ),
            quality: 'good'
          })
        : image
    return `data:image/png;base64,${scaled.toPNG().toString('base64')}`
  }
  const raw = await readFile(file)
  const mime = STICKER_MIME[extname(file).toLowerCase()] ?? 'image/png'
  return `data:${mime};base64,${raw.toString('base64')}`
}

export function registerIpc(deps: IpcDeps): void {
  const {
    configStore,
    repo,
    turnService,
    qqService,
    stickerService,
    voiceService,
    wallpaperService,
    tintTitleBar,
    memoryStore,
    diaryService,
    imagesRoot,
    getWindow,
    exportArchive,
    rebuildIndex
  } = deps

  const send = (channel: string, payload: unknown): void => {
    getWindow()?.webContents.send(channel, payload)
  }

  const imageService = new ImageService({
    config: configStore,
    repo,
    imagesRoot,
    emit: send,
    isChatBusy: () => turnService.isBusy()
  })

  const captioner = new StickerCaptioner({
    stickers: stickerService,
    getProfile: () => {
      const config = configStore.getStickerCaptionConfig()
      if (!config.enabled) return null
      return configStore.getStickerCaptionSecret()
    },
    encode: encodeStickerImage,
    onProgress: (progress) => send('sticker:captionProgress', progress)
  })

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
      // 本地推理服务通常不校验密钥，允许空密钥直接探测
      if (!apiKey && !isLocalBaseUrl(input.baseUrl)) {
        return { ok: false, message: '请填写 API Key' }
      }

      try {
        const response = await fetch(
          `${input.baseUrl.replace(/\/+$/, '')}/models`,
          {
            headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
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

  ipcMain.handle('voice:saveConfig', (_event, input: VoiceConfigInput) =>
    configStore.saveVoiceConfig(input)
  )

  ipcMain.handle(
    'voice:savePersonaVoice',
    (_event, { personaId, voice, styleHint }: { personaId: string } & PersonaVoice) =>
      configStore.savePersonaVoice(personaId, { voice, styleHint })
  )

  ipcMain.handle('voice:test', (_event, input?: VoiceConfigInput) =>
    voiceService.test(input)
  )

  ipcMain.handle('voice:preview', (_event, input: PersonaVoice) =>
    voiceService.preview(input)
  )

  ipcMain.handle(
    'voice:synthesize',
    async (
      _event,
      { conversationId, messageId }: { conversationId: string; messageId: string }
    ) => {
      const conversation = await repo.get(conversationId)
      const message = conversation.messages.find((item) => item.id === messageId)
      if (!message) throw new AppError('not_found', '消息不存在')
      if (message.role !== 'assistant' || message.status !== 'done') {
        throw new AppError('server', '只能朗读已完成的回复')
      }

      const attachment = await voiceService.synthesize({
        text: message.content,
        personaId: message.personaId ?? conversation.personaId
      })

      await repo.mutate(conversationId, (draft) => {
        const target = draft.messages.find((item) => item.id === messageId)
        if (target) target.voice = attachment
      })
      return attachment
    }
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
    const imported = await stickerService.import(result.filePaths)
    if (imported.imported.length > 0) {
      void captioner
        .captionMany({ ids: imported.imported.map((sticker) => sticker.id) })
        .catch(() => undefined)
    }
    return imported
  })

  ipcMain.handle('sticker:import-folder', async () => {
    const picked = await dialog.showOpenDialog({
      title: '导入表情包文件夹',
      properties: ['openDirectory']
    })
    if (picked.canceled || picked.filePaths.length === 0) {
      return { imported: [], errors: [] }
    }
    const dir = picked.filePaths[0]
    const entries = await readdir(dir, { withFileTypes: true })
    const files = entries
      .filter(
        (entry) =>
          entry.isFile() && /\.(png|jpe?g|gif|webp)$/i.test(entry.name)
      )
      .map((entry) => join(dir, entry.name))
      .sort()
    if (files.length === 0) return { imported: [], errors: [] }

    const imported = await stickerService.import(files)
    if (imported.imported.length > 0) {
      void captioner
        .captionMany({ ids: imported.imported.map((sticker) => sticker.id) })
        .catch(() => undefined)
    }
    return imported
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

  ipcMain.handle('sticker:caption', (_event, { id }: { id: string }) =>
    captioner.captionOne(id)
  )

  ipcMain.handle(
    'sticker:captionAll',
    (_event, { force, ids }: { force?: boolean; ids?: string[] } = {}) =>
      captioner.captionMany({ force, ids })
  )

  ipcMain.handle(
    'sticker:captionUpdate',
    (_event, { id, input }: { id: string; input: StickerCaptionInput }) =>
      stickerService.saveCaption(id, input)
  )

  ipcMain.handle(
    'sticker:captionConfig:save',
    (_event, input: StickerCaptionConfigInput) =>
      configStore.saveStickerCaptionConfig(input)
  )

  ipcMain.handle(
    'sticker:captionConfig:test',
    async (_event, input?: StickerCaptionConfigInput) => {
      const stored = configStore.getStickerCaptionSecret()
      const baseUrl = (input?.baseUrl?.trim() || stored?.baseUrl || '').replace(
        /\/+$/,
        ''
      )
      const apiKey = input?.apiKey?.trim() || stored?.apiKey || ''
      if (!baseUrl) return { ok: false, message: '请填写 Base URL' }
      if (!apiKey) return { ok: false, message: '请填写 API Key' }

      try {
        const response = await fetch(`${baseUrl}/models`, {
          headers: { Authorization: `Bearer ${apiKey}` },
          signal: AbortSignal.timeout(15_000)
        })
        if (!response.ok) {
          return { ok: false, message: `连接失败（HTTP ${response.status}）` }
        }
        return { ok: true, message: '连接成功' }
      } catch (error) {
        return { ok: false, message: mapFetchError(error).message }
      }
    }
  )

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
    turnService.abort(id)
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
    turnService.abort(conversationId)
    return { ok: true }
  })

  const memoryHandlers = createMemoryHandlers(memoryStore, (scope) => send('memory:updated', scope))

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
  ipcMain.handle('memory:graph', () =>
    loadMemoryGraph({ memoryStore, repo, configStore })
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
    if (imageService.isBusy()) {
      throw new AppError('server', '请先停止当前生成')
    }
    await turnService.start(input)
    return { ok: true }
  })

  ipcMain.handle(
    'chat:image:pick',
    async (_event, { conversationId }: { conversationId: string }) => {
      await repo.get(conversationId)
      const picked = await dialog.showOpenDialog({
        title: '选择图片',
        properties: ['openFile', 'multiSelections'],
        filters: [
          { name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] }
        ]
      })
      if (picked.canceled || picked.filePaths.length === 0) {
        return { imported: [], errors: [] }
      }
      return importChatImages(picked.filePaths, imagesRoot, conversationId)
    }
  )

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

  ipcMain.handle('qq:status', () => qqService.getStatus())

  ipcMain.handle('qq:saveConfig', async (_event, input: QqConfigInput) => {
    await configStore.saveQqConfig(input)
    await qqService.restart()
    return qqService.getStatus()
  })
}
