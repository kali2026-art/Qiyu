import { create } from 'zustand'
import { normalizeMemoryContent, truncateMemoryContent } from '@shared/memory'
import { DEFAULT_WALLPAPER_SETTINGS } from '@shared/types'
import type {
  AppConfigView,
  ChatMessage,
  Conversation,
  ConversationSummary,
  DiaryEntry,
  ImageAttachment,
  ImageProfileInput,
  ImageProfileView,
  MemoryItemInput,
  MemoryKind,
  MemoryListResult,
  ModelProfileInput,
  ModelProfileView,
  Persona,
  PersonaInput,
  PersonaVoice,
  QqConfigInput,
  QqStatus,
  Sticker,
  StickerCaptionBatchResult,
  StickerCaptionConfigInput,
  StickerCaptionConfigView,
  StickerCaptionInput,
  StickerCaptionProgress,
  StickerImportResult,
  VoiceConfigInput,
  VoiceConfigView,
  WallpaperAsset,
  WallpaperImportResult,
  WallpaperSelection,
  WallpaperSettings
} from '@shared/types'
import { voiceTextLength } from '@shared/voice'
import { newId } from '../lib/id'
import { messagePlainText } from '../lib/plainText'

interface StreamState {
  messageId: string
  content: string
}

export type ComposerMode = 'chat' | 'image'

export type SettingsTab =
  | 'models'
  | 'image'
  | 'personas'
  | 'stickers'
  | 'voice'
  | 'appearance'
  | 'qq'

export interface ImageProgressState {
  messageId: string
  progress: number
  phase: string
}

export interface GenerateImageOptions {
  userMessageId?: string
  truncateAt?: number
}

export interface DiaryEditInput {
  date: string
  title: string
  content: string
  mood?: string
}

export interface ChatState {
  initialized: boolean
  config: AppConfigView | null
  activeProfile: ModelProfileView | null
  activeImageProfile: ImageProfileView | null
  builtinPersonas: Persona[]
  stickers: Sticker[]
  captionProgress: StickerCaptionProgress | null
  conversations: ConversationSummary[]
  current: Conversation | null
  streams: Record<string, StreamState>
  voicePending: Record<string, boolean>
  imageProgress: Record<string, ImageProgressState>
  sidebarCollapsed: boolean
  settingsOpen: boolean
  settingsTab: SettingsTab
  draft: string
  /** 待发送的图片附件（图片对话） */
  draftImages: ImageAttachment[]
  imageMode: ComposerMode
  error: string | null
  memory: MemoryListResult | null
  memoryOpen: boolean
  memoryError: string | null
  diaryOpen: boolean
  diaryPersonaId: string | null
  diaries: DiaryEntry[]
  diaryLoading: boolean
  diaryError: string | null
  graphOpen: boolean
  wallpaperUsage: Record<string, number>
  qqStatus: QqStatus
  init: () => Promise<void>
  reloadConfig: () => Promise<void>
  reloadConversations: () => Promise<void>
  reloadCurrentConversation: () => Promise<void>
  createConversation: () => Promise<void>
  selectConversation: (id: string) => Promise<void>
  renameConversation: (id: string, title: string) => Promise<void>
  deleteConversation: (id: string) => Promise<void>
  reloadMemory: () => Promise<void>
  openMemory: () => void
  closeMemory: () => void
  addMemory: (kind: MemoryKind, content: string) => Promise<string | null>
  updateMemory: (id: string, patch: MemoryItemInput) => Promise<string | null>
  deleteMemory: (id: string) => Promise<void>
  clearMemory: () => Promise<void>
  exportArchive: () => Promise<string>
  rebuildIndex: () => Promise<string>
  saveMemoryFromMessage: (messageId: string) => Promise<string>
  openDiary: () => void
  closeDiary: () => void
  openGraph: () => void
  closeGraph: () => void
  setDiaryPersona: (personaId: string | null) => Promise<void>
  reloadDiaries: () => Promise<void>
  generateDiary: (date: string) => Promise<string | null>
  updateDiary: (input: DiaryEditInput) => Promise<string | null>
  deleteDiary: (date: string) => Promise<void>
  toggleSidebar: () => Promise<void>
  setProfile: (profileId: string) => Promise<void>
  setPersona: (personaId: string | null) => Promise<void>
  saveProfile: (input: ModelProfileInput) => Promise<ModelProfileView>
  deleteProfile: (id: string) => Promise<void>
  setDefaultProfile: (id: string) => Promise<void>
  testConnection: (
    input: ModelProfileInput
  ) => Promise<{ ok: boolean; message: string }>
  saveImageProfile: (input: ImageProfileInput) => Promise<ImageProfileView>
  deleteImageProfile: (id: string) => Promise<void>
  setActiveImageProfile: (id: string) => Promise<void>
  testImageConnection: (
    input: ImageProfileInput
  ) => Promise<{ ok: boolean; message: string }>
  listComfyCheckpoints: (
    input: ImageProfileInput
  ) => Promise<{ ok: boolean; checkpoints: string[]; message?: string }>
  savePersona: (input: PersonaInput) => Promise<Persona>
  deletePersona: (id: string) => Promise<void>
  duplicatePersona: (id: string) => Promise<Persona>
  saveVoiceConfig: (input: VoiceConfigInput) => Promise<VoiceConfigView>
  savePersonaVoice: (personaId: string, input: PersonaVoice) => Promise<Persona>
  testVoice: (
    input?: VoiceConfigInput
  ) => Promise<{ ok: boolean; message: string; sampleUrl?: string }>
  previewVoice: (
    input: PersonaVoice
  ) => Promise<{ ok: boolean; message: string; sampleUrl?: string }>
  synthesizeVoice: (conversationId: string, messageId: string) => Promise<void>
  reloadStickers: () => Promise<void>
  importStickers: () => Promise<StickerImportResult>
  importStickerFolder: () => Promise<StickerImportResult>
  renameSticker: (id: string, name: string) => Promise<Sticker>
  deleteSticker: (id: string) => Promise<void>
  captionSticker: (id: string) => Promise<Sticker>
  captionAllStickers: (force?: boolean) => Promise<StickerCaptionBatchResult>
  updateStickerCaption: (
    id: string,
    input: StickerCaptionInput
  ) => Promise<Sticker>
  saveStickerCaptionConfig: (
    input: StickerCaptionConfigInput
  ) => Promise<StickerCaptionConfigView>
  testStickerCaptionConnection: (
    input?: StickerCaptionConfigInput
  ) => Promise<{ ok: boolean; message: string }>
  importWallpapers: () => Promise<WallpaperImportResult>
  renameWallpaper: (id: string, name: string) => Promise<WallpaperAsset>
  deleteWallpaper: (id: string) => Promise<void>
  refreshWallpaperUsage: () => Promise<void>
  applyConversationWallpaper: (selection: WallpaperSelection | null) => Promise<void>
  setDefaultWallpaper: (selection: WallpaperSelection | null) => Promise<void>
  changeWallpaperSettings: (patch: Partial<WallpaperSettings>) => void
  resetWallpaperSettings: () => void
  reloadQqStatus: () => Promise<void>
  saveQqConfig: (input: QqConfigInput) => Promise<QqStatus>
  setDraft: (draft: string) => void
  pickDraftImages: () => Promise<void>
  removeDraftImage: (id: string) => void
  openSettings: () => void
  openAppearanceSettings: () => void
  closeSettings: () => void
  sendMessage: (content: string) => Promise<void>
  sendSticker: (sticker: Sticker) => Promise<void>
  stopGenerating: () => Promise<void>
  setImageMode: (mode: ComposerMode) => void
  generateImage: (prompt: string, options?: GenerateImageOptions) => Promise<void>
  abortImage: () => Promise<void>
  regenerate: (assistantMessageId: string) => Promise<void>
  editAndResend: (userMessageId: string, content: string) => Promise<void>
}

const IPC_PREFIX = /^Error invoking remote method '[^']+': (?:Error: )?/

function errorText(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error)
  return raw.replace(IPC_PREFIX, '')
}

function personaName(state: ChatState, personaId: string | null): string | null {
  if (!personaId) return null

  const personas = [...state.builtinPersonas, ...(state.config?.personas ?? [])]
  return personas.find((persona) => persona.id === personaId)?.name ?? null
}

function patchMessage(
  conversation: Conversation,
  messageId: string,
  updater: (message: ChatMessage) => ChatMessage
): Conversation {
  return {
    ...conversation,
    messages: conversation.messages.map((message) =>
      message.id === messageId ? updater(message) : message
    )
  }
}

function isBusy(state: ChatState): boolean {
  return (
    Object.keys(state.streams).length > 0 ||
    Object.keys(state.imageProgress).length > 0
  )
}

let conversationSelectionVersion = 0

const WALLPAPER_SAVE_DELAY = 240
let wallpaperSaveTimer: ReturnType<typeof setTimeout> | null = null

function scheduleWallpaperSave(settings: WallpaperSettings): void {
  if (wallpaperSaveTimer) clearTimeout(wallpaperSaveTimer)
  wallpaperSaveTimer = setTimeout(() => {
    wallpaperSaveTimer = null
    void window.api?.saveWallpaperSettings(settings)
  }, WALLPAPER_SAVE_DELAY)
}

export const useChatStore = create<ChatState>((set, get) => ({
  initialized: false,
  config: null,
  activeProfile: null,
  activeImageProfile: null,
  builtinPersonas: [],
  stickers: [],
  captionProgress: null,
  conversations: [],
  current: null,
  streams: {},
  voicePending: {},
  imageProgress: {},
  sidebarCollapsed: false,
  settingsOpen: false,
  settingsTab: 'models',
  draft: '',
  draftImages: [],
  imageMode: 'chat',
  error: null,
  memory: null,
  memoryOpen: false,
  memoryError: null,
  diaryOpen: false,
  diaryPersonaId: null,
  diaries: [],
  diaryLoading: false,
  diaryError: null,
  graphOpen: false,
  wallpaperUsage: {},
  qqStatus: {
    running: false,
    port: null,
    lastError: null,
    lastMessageAt: null,
    handled: 0,
    failed: 0
  },

  init: async () => {
    if (get().initialized) return
    set({ initialized: true })

    window.api.onChatDelta(({ conversationId, messageId, delta }) => {
      set((state) => {
        const stream = state.streams[conversationId]
        const content =
          stream && stream.messageId === messageId
            ? stream.content + delta
            : delta

        return {
          streams: {
            ...state.streams,
            [conversationId]: { messageId, content }
          },
          current:
            state.current?.id === conversationId
              ? patchMessage(state.current, messageId, (message) => ({
                  ...message,
                  content
                }))
              : state.current
        }
      })
    })

    window.api.onChatDone(({ conversationId, messageId, content }) => {
      set((state) => {
        const streams = { ...state.streams }
        delete streams[conversationId]

        return {
          streams,
          current:
            state.current?.id === conversationId
              ? patchMessage(state.current, messageId, (message) => ({
                  ...message,
                  content,
                  status: 'done',
                  error: undefined
                }))
              : state.current
        }
      })
      void get().reloadConversations()

      // 语音开启且长度在阈值内时，文字落定后再补合成语音
      const voiceConfig = get().config?.voice
      if (!voiceConfig?.enabled) return
      const length = voiceTextLength(content)
      if (length <= 0 || length > voiceConfig.maxChars) return
      void get().synthesizeVoice(conversationId, messageId)
    })

    window.api.onChatError(({ conversationId, messageId, code, message, content }) => {
      const aborted = code === 'aborted'

      set((state) => {
        const streams = { ...state.streams }
        delete streams[conversationId]

        return {
          streams,
          error: aborted ? null : message,
          current:
            state.current?.id === conversationId
              ? patchMessage(state.current, messageId, (item) => ({
                  ...item,
                  content,
                  status: aborted ? 'aborted' : 'error',
                  error: aborted ? undefined : { code, message }
                }))
              : state.current
        }
      })
    })

    window.api.onImageProgress(({ conversationId, messageId, progress, phase }) => {
      set((state) => ({
        imageProgress: {
          ...state.imageProgress,
          [conversationId]: { messageId, progress, phase }
        }
      }))
    })

    window.api.onImageDone(({ conversationId, messageId, image }) => {
      set((state) => {
        const imageProgress = { ...state.imageProgress }
        delete imageProgress[conversationId]

        return {
          imageProgress,
          current:
            state.current?.id === conversationId
              ? patchMessage(state.current, messageId, (message) => ({
                  ...message,
                  images: [image],
                  status: 'done',
                  error: undefined
                }))
              : state.current
        }
      })
      void get().reloadConversations()
    })

    window.api.onImageError(({ conversationId, messageId, code, message }) => {
      const aborted = code === 'aborted'

      set((state) => {
        const imageProgress = { ...state.imageProgress }
        delete imageProgress[conversationId]

        return {
          imageProgress,
          current:
            state.current?.id === conversationId
              ? patchMessage(state.current, messageId, (item) => ({
                  ...item,
                  status: aborted ? 'aborted' : 'error',
                  error: aborted ? undefined : { code, message }
                }))
              : state.current
        }
      })
    })

    window.api.onMemoryUpdated(({ conversationId, personaId }) => {
      const current = get().current
      if (!current || current.id !== conversationId || current.personaId !== personaId) {
        return
      }
      void get().reloadMemory()
    })

    window.api.onDiaryUpdated(({ personaId }) => {
      const state = get()
      if (state.diaryOpen && state.diaryPersonaId === personaId) {
        void state.reloadDiaries()
      }
    })

    window.api.onQqStatus((status) => set({ qqStatus: status }))

    window.api.onStickerCaptionProgress((progress) => {
      set({ captionProgress: progress })
      if (progress.done >= progress.total) {
        void get().reloadStickers()
      }
    })

    // QQ 等外部通道写入会话后，列表与当前打开的会话都要跟着刷新
    window.api.onConversationsChanged(() => {
      void get()
        .reloadConversations()
        .then(() => get().reloadCurrentConversation())
    })

    await get().reloadConfig()
    await get().reloadStickers()
    await get().reloadConversations()
    void get().reloadQqStatus()

    const first = get().conversations[0]
    if (first) await get().selectConversation(first.id)
  },

  reloadConfig: async () => {
    const { config, activeProfile, activeImageProfile, builtinPersonas } =
      await window.api.getConfig()

    set((state) => ({
      config,
      activeProfile,
      activeImageProfile,
      builtinPersonas,
      sidebarCollapsed: config.sidebarCollapsed,
      settingsOpen: state.settingsOpen || config.profiles.length === 0
    }))
  },

  reloadConversations: async () => {
    const conversations = await window.api.listConversations()
    set({ conversations })
  },

  // 外部通道（如 QQ）在后台追加消息后，重新拉取当前会话内容
  reloadCurrentConversation: async () => {
    const current = get().current
    if (!current) return

    const conversation = await window.api.getConversation(current.id)
    // 拉取期间用户可能已切换会话，避免覆盖
    if (get().current?.id !== conversation.id) return

    const stream = get().streams[conversation.id]
    set({
      current: stream
        ? patchMessage(conversation, stream.messageId, (message) => ({
            ...message,
            content: stream.content,
            status: 'streaming'
          }))
        : conversation
    })
  },

  createConversation: async () => {
    const profile = get().activeProfile
    if (!profile) {
      set({ settingsOpen: true })
      return
    }

    const version = ++conversationSelectionVersion
    const conversation = await window.api.createConversation(profile.id, null)
    if (version !== conversationSelectionVersion) {
      await get().reloadConversations()
      return
    }

    set((state) => ({
      conversations: [
        {
          id: conversation.id,
          title: conversation.title,
          updatedAt: conversation.updatedAt,
          profileId: conversation.profileId,
          personaId: conversation.personaId
        },
        ...state.conversations
      ],
      current: conversation,
      graphOpen: false,
      draftImages: [],
      error: null
    }))

    await get().reloadMemory()
  },

  selectConversation: async (id) => {
    const version = ++conversationSelectionVersion
    if (get().current?.id === id) {
      if (get().graphOpen) set({ graphOpen: false })
      return
    }

    const conversation = await window.api.getConversation(id)
    if (version !== conversationSelectionVersion) return
    const stream = get().streams[id]

    set({
      current: stream
        ? patchMessage(conversation, stream.messageId, (message) => ({
            ...message,
            content: stream.content,
            status: 'streaming'
          }))
        : conversation,
      memory: null,
      memoryError: null,
      graphOpen: false,
      draftImages: [],
      error: null
    })

    await get().reloadMemory()
  },

  renameConversation: async (id, title) => {
    const trimmed = title.trim()
    if (!trimmed) return

    const summary = await window.api.renameConversation(id, trimmed)

    set((state) => ({
      conversations: state.conversations.map((item) =>
        item.id === id ? summary : item
      ),
      current:
        state.current?.id === id
          ? { ...state.current, title: summary.title }
          : state.current
    }))
  },

  deleteConversation: async (id) => {
    ++conversationSelectionVersion
    await window.api.deleteConversation(id)

    set((state) => {
      const streams = { ...state.streams }
      const imageProgress = { ...state.imageProgress }
      delete streams[id]
      delete imageProgress[id]

      return {
        conversations: state.conversations.filter((item) => item.id !== id),
        streams,
        imageProgress,
        current: state.current?.id === id ? null : state.current,
        memory: state.current?.id === id ? null : state.memory,
        memoryOpen: state.current?.id === id ? false : state.memoryOpen,
        memoryError: state.current?.id === id ? null : state.memoryError
      }
    })

    const next = get().conversations[0]
    if (!get().current && next) await get().selectConversation(next.id)
  },

  reloadMemory: async () => {
    const current = get().current
    if (!current) {
      set({ memory: null, memoryError: null })
      return
    }

    const { id, personaId } = current

    try {
      const memory = await window.api.listMemory({ conversationId: id, personaId })
      const latest = get().current
      if (!latest || latest.id !== id || latest.personaId !== personaId) return
      set({ memory, memoryError: null })
    } catch (error) {
      const latest = get().current
      if (!latest || latest.id !== id || latest.personaId !== personaId) return
      set({ memoryError: errorText(error) })
    }
  },

  openMemory: () => {
    set({ memoryOpen: true, graphOpen: false })
    void get().reloadMemory()
  },

  closeMemory: () => set({ memoryOpen: false }),

  addMemory: async (kind, content) => {
    const current = get().current
    if (!current) return '请先选择一个会话'

    try {
      const result = await window.api.addMemory({
        conversationId: current.id,
        personaId: current.personaId,
        kind,
        content
      })
      if (!result.ok) return result.message ?? '添加记忆失败'
      await get().reloadMemory()
      return null
    } catch (error) {
      return errorText(error)
    }
  },

  updateMemory: async (id, patch) => {
    const current = get().current
    if (!current) return '请先选择一个会话'

    try {
      const result = await window.api.updateMemory({
        conversationId: current.id,
        personaId: current.personaId,
        item: { ...patch, id }
      })
      if (!result.ok) return result.message ?? '更新记忆失败'
      await get().reloadMemory()
      return null
    } catch (error) {
      return errorText(error)
    }
  },

  deleteMemory: async (id) => {
    const current = get().current
    if (!current) return

    try {
      await window.api.deleteMemory({
        conversationId: current.id,
        personaId: current.personaId,
        id
      })
      await get().reloadMemory()
    } catch (error) {
      set({ memoryError: errorText(error) })
    }
  },

  clearMemory: async () => {
    const current = get().current
    if (!current) return

    try {
      await window.api.clearMemory({
        conversationId: current.id,
        personaId: current.personaId
      })
      await get().reloadMemory()
    } catch (error) {
      set({ memoryError: errorText(error) })
    }
  },

  exportArchive: async () => {
    try {
      const result = await window.api.exportMemoryArchive()
      if (!result.ok) return '导出记忆档案失败'
      return `已导出 ${result.itemCount} 条记忆到 ${result.dir}`
    } catch (error) {
      return errorText(error)
    }
  },

  rebuildIndex: async () => {
    try {
      const result = await window.api.rebuildMemoryIndex()
      if (!result.ok) return result.message ?? '重建记忆索引失败'
      await get().reloadMemory()
      const parts = [
        `新增 ${result.added}`,
        `更新 ${result.updated}`,
        `删除 ${result.removed}`
      ]
      if (result.skipped > 0) parts.push(`跳过 ${result.skipped}`)
      return `已按档案同步：${parts.join(' · ')}`
    } catch (error) {
      return errorText(error)
    }
  },

  saveMemoryFromMessage: async (messageId) => {
    const current = get().current
    if (!current) return '请先选择一个会话'

    const message = current.messages.find((item) => item.id === messageId)
    if (!message || message.kind !== 'text') return '这条消息没有可保存的文字'

    const text =
      message.role === 'assistant' ? messagePlainText(message.content) : message.content
    const content = truncateMemoryContent(normalizeMemoryContent(text), 'detail')
    if (!content) return '这条消息没有可保存的文字'

    const personaId = message.personaId ?? current.personaId

    try {
      const result = await window.api.addMemory({
        conversationId: current.id,
        personaId,
        kind: 'detail',
        content
      })
      if (!result.ok) return result.message ?? '存入记忆失败'

      if (get().current?.personaId === personaId) await get().reloadMemory()

      const name = personaName(get(), personaId)
      return name ? `已存入「${name}」的记忆` : '已存入记忆'
    } catch (error) {
      return errorText(error)
    }
  },

  openDiary: () => {
    const personaId = get().current?.personaId ?? null
    set({ diaryOpen: true, diaryPersonaId: personaId, graphOpen: false })
    void get().reloadDiaries()
  },

  closeDiary: () => set({ diaryOpen: false }),

  openGraph: () => {
    set({ graphOpen: true, diaryOpen: false, memoryOpen: false })
  },

  closeGraph: () => set({ graphOpen: false }),

  setDiaryPersona: async (personaId) => {
    if (get().diaryPersonaId === personaId) return
    set({ diaryPersonaId: personaId, diaries: [], diaryError: null })
    await get().reloadDiaries()
  },

  reloadDiaries: async () => {
    const personaId = get().diaryPersonaId
    set({ diaryLoading: true, diaryError: null })

    try {
      const result = await window.api.listDiaries(personaId)
      if (get().diaryPersonaId !== personaId) return
      set({ diaries: result.entries, diaryLoading: false })
    } catch (error) {
      if (get().diaryPersonaId !== personaId) return
      set({ diaryError: errorText(error), diaryLoading: false })
    }
  },

  generateDiary: async (date) => {
    const personaId = get().diaryPersonaId

    try {
      const result = await window.api.generateDiary(personaId, date)
      if (get().diaryPersonaId !== personaId) return null
      if (!result) return '这一天还没有足够的对话'

      set((state) => ({
        diaries: [result.entry, ...state.diaries.filter((item) => item.date !== date)].sort(
          (a, b) => b.date.localeCompare(a.date)
        ),
        diaryError: null
      }))
      return null
    } catch (error) {
      return errorText(error)
    }
  },

  updateDiary: async (input) => {
    const personaId = get().diaryPersonaId

    try {
      const entry = await window.api.updateDiary({ personaId, ...input })
      if (get().diaryPersonaId !== personaId) return null

      set((state) => ({
        diaries: state.diaries.map((item) => (item.date === entry.date ? entry : item)),
        diaryError: null
      }))
      return null
    } catch (error) {
      return errorText(error)
    }
  },

  deleteDiary: async (date) => {
    const personaId = get().diaryPersonaId

    try {
      await window.api.deleteDiary(personaId, date)
      if (get().diaryPersonaId !== personaId) return
      set((state) => ({ diaries: state.diaries.filter((item) => item.date !== date) }))
    } catch (error) {
      set({ diaryError: errorText(error) })
    }
  },

  toggleSidebar: async () => {
    const collapsed = !get().sidebarCollapsed
    set({ sidebarCollapsed: collapsed })

    try {
      await window.api.setSidebarCollapsed(collapsed)
    } catch {
      // 持久化失败不影响本次交互
    }
  },

  setProfile: async (profileId) => {
    const current = get().current
    if (!current || current.profileId === profileId) return

    await window.api.setConversationProfile(current.id, profileId)

    set((state) => ({
      current: state.current?.id === current.id
        ? { ...state.current, profileId }
        : state.current,
      conversations: state.conversations.map((item) =>
        item.id === current.id ? { ...item, profileId } : item
      )
    }))
  },

  setPersona: async (personaId) => {
    const current = get().current
    if (!current || current.personaId === personaId) return

    await window.api.setConversationPersona(current.id, personaId)

    set((state) => ({
      current: state.current?.id === current.id
        ? { ...state.current, personaId }
        : state.current,
      conversations: state.conversations.map((item) =>
        item.id === current.id ? { ...item, personaId } : item
      )
    }))

    await get().reloadMemory()
  },

  saveProfile: async (input) => {
    const profile = await window.api.saveProfile(input)
    await get().reloadConfig()
    return profile
  },

  deleteProfile: async (id) => {
    await window.api.deleteProfile(id)
    await get().reloadConfig()
  },

  setDefaultProfile: async (id) => {
    await window.api.setActiveProfile(id)
    await get().reloadConfig()
  },

  testConnection: (input) => window.api.testConnection(input),

  saveImageProfile: async (input) => {
    const profile = await window.api.saveImageProfile(input)
    await get().reloadConfig()
    return profile
  },

  deleteImageProfile: async (id) => {
    await window.api.deleteImageProfile(id)
    await get().reloadConfig()
  },

  setActiveImageProfile: async (id) => {
    await window.api.setActiveImageProfile(id)
    await get().reloadConfig()
  },

  testImageConnection: (input) => window.api.testImageConnection(input),

  listComfyCheckpoints: (input) => window.api.listComfyCheckpoints(input),

  savePersona: async (input) => {
    const persona = await window.api.savePersona(input)
    await get().reloadConfig()
    return persona
  },

  deletePersona: async (id) => {
    await window.api.deletePersona(id)
    await get().reloadConfig()
  },

  duplicatePersona: async (id) => {
    const persona = await window.api.duplicatePersona(id)
    await get().reloadConfig()
    return persona
  },

  saveVoiceConfig: async (input) => {
    const view = await window.api.saveVoiceConfig(input)
    await get().reloadConfig()
    return view
  },

  savePersonaVoice: async (personaId, input) => {
    const persona = await window.api.savePersonaVoice(personaId, input)
    await get().reloadConfig()
    return persona
  },

  testVoice: (input) => window.api.testVoice(input),

  previewVoice: (input) => window.api.previewVoice(input),

  synthesizeVoice: async (conversationId, messageId) => {
    set((state) => ({
      voicePending: { ...state.voicePending, [messageId]: true }
    }))

    const clearPending = (): void => {
      set((state) => {
        const voicePending = { ...state.voicePending }
        delete voicePending[messageId]
        return { voicePending }
      })
    }

    try {
      const voice = await window.api.synthesizeVoice(conversationId, messageId)
      set((state) => ({
        current:
          state.current?.id === conversationId
            ? patchMessage(state.current, messageId, (message) => ({
                ...message,
                voice
              }))
            : state.current
      }))
    } catch {
      // 合成失败只影响语音条，不打断对话
    } finally {
      clearPending()
    }
  },

  reloadStickers: async () => {
    set({ stickers: await window.api.listStickers() })
  },

  importStickers: async () => {
    const result = await window.api.importStickers()
    await get().reloadStickers()
    return result
  },

  importStickerFolder: async () => {
    const result = await window.api.importStickerFolder()
    await get().reloadStickers()
    return result
  },

  renameSticker: async (id, name) => {
    const sticker = await window.api.renameSticker(id, name)
    await get().reloadStickers()
    return sticker
  },

  deleteSticker: async (id) => {
    await window.api.deleteSticker(id)
    await get().reloadStickers()
  },

  captionSticker: async (id) => {
    const sticker = await window.api.captionSticker(id)
    await get().reloadStickers()
    return sticker
  },

  captionAllStickers: async (force) => {
    const result = await window.api.captionAllStickers(force)
    await get().reloadStickers()
    return result
  },

  updateStickerCaption: async (id, input) => {
    const sticker = await window.api.updateStickerCaption(id, input)
    await get().reloadStickers()
    return sticker
  },

  saveStickerCaptionConfig: async (input) => {
    const view = await window.api.saveStickerCaptionConfig(input)
    await get().reloadConfig()
    return view
  },

  testStickerCaptionConnection: (input) =>
    window.api.testStickerCaptionConnection(input),

  importWallpapers: async () => {
    const result = await window.api.importWallpapers()
    if (result.imported.length > 0) await get().reloadConfig()
    await get().refreshWallpaperUsage()
    return result
  },

  renameWallpaper: async (id, name) => {
    const asset = await window.api.renameWallpaper(id, name)
    await get().reloadConfig()
    return asset
  },

  deleteWallpaper: async (id) => {
    await window.api.deleteWallpaper(id)
    await get().reloadConfig()
    await get().refreshWallpaperUsage()
  },

  refreshWallpaperUsage: async () => {
    const usage = await window.api.getWallpaperUsage()
    set({ wallpaperUsage: usage })
  },

  applyConversationWallpaper: async (selection) => {
    const current = get().current
    if (!current) return

    await window.api.setConversationWallpaper(current.id, selection)
    set((state) => {
      const existing = state.current
      if (!existing || existing.id !== current.id) return {}
      const next = { ...existing }
      if (selection) next.wallpaper = selection
      else delete next.wallpaper
      return { current: next }
    })
    await get().refreshWallpaperUsage()
  },

  setDefaultWallpaper: async (selection) => {
    await window.api.setDefaultWallpaper(selection)
    set((state) =>
      state.config
        ? {
            config: {
              ...state.config,
              wallpaper: { ...state.config.wallpaper, defaultSelection: selection }
            }
          }
        : {}
    )
    await get().refreshWallpaperUsage()
  },

  changeWallpaperSettings: (patch) => {
    const config = get().config
    if (!config) return

    const settings = { ...config.wallpaper.settings, ...patch }
    set({
      config: { ...config, wallpaper: { ...config.wallpaper, settings } }
    })
    scheduleWallpaperSave(settings)
  },

  resetWallpaperSettings: () => {
    get().changeWallpaperSettings(DEFAULT_WALLPAPER_SETTINGS)
  },

  reloadQqStatus: async () => {
    set({ qqStatus: await window.api.getQqStatus() })
  },

  saveQqConfig: async (input) => {
    const status = await window.api.saveQqConfig(input)
    set({ qqStatus: status })
    await get().reloadConfig()
    return status
  },

  setDraft: (draft) => set({ draft }),

  pickDraftImages: async () => {
    const state = get()
    // 对话可能单独指定模型，能力判断以当前对话的配置为准
    const profile =
      state.config?.profiles.find(
        (item) => item.id === (state.current?.profileId ?? state.activeProfile?.id)
      ) ?? state.activeProfile
    if (!profile || !profile.vision) {
      set({ settingsOpen: true, settingsTab: 'models' })
      return
    }

    let current = state.current
    if (!current) {
      await get().createConversation()
      current = get().current
    }
    if (!current) return

    try {
      const result = await window.api.pickChatImages(current.id)
      if (result.imported.length === 0) {
        if (result.errors.length > 0) {
          set({ error: result.errors[0].message })
        }
        return
      }
      set((prev) => ({
        draftImages: [...prev.draftImages, ...result.imported].slice(0, 4),
        error: null
      }))
    } catch (error) {
      set({ error: errorText(error) })
    }
  },

  removeDraftImage: (id) =>
    set((state) => ({
      draftImages: state.draftImages.filter((image) => image.id !== id)
    })),

  openSettings: () => set({ settingsOpen: true, settingsTab: 'models' }),
  openAppearanceSettings: () => {
    set({ settingsOpen: true, settingsTab: 'appearance' })
    void get().refreshWallpaperUsage()
  },
  closeSettings: () => set({ settingsOpen: false }),

  sendMessage: async (content) => {
    const text = content.trim()
    const draftImages = get().draftImages
    if (!text && draftImages.length === 0) return

    if (text.startsWith('/image ')) {
      await get().generateImage(text.slice('/image '.length))
      return
    }

    if (get().imageMode === 'image') {
      await get().generateImage(text)
      return
    }

    const state = get()
    if (!state.activeProfile) {
      set({ settingsOpen: true })
      return
    }

    let current = state.current
    if (!current) {
      await get().createConversation()
      current = get().current
    }
    if (!current || isBusy(get())) return

    set({ draft: '', draftImages: [] })

    await runTurn({
      conversation: current,
      userMessage: {
        id: newId(),
        role: 'user',
        kind: 'text',
        content: text,
        ...(draftImages.length > 0 ? { images: draftImages } : {}),
        personaId: current.personaId,
        status: 'done',
        createdAt: Date.now()
      },
      content: text,
      images: draftImages.length > 0 ? draftImages : undefined,
      truncateAt: current.messages.length
    })
  },

  sendSticker: async (sticker) => {
    const state = get()
    if (!state.activeProfile) {
      set({ settingsOpen: true })
      return
    }

    let current = state.current
    if (!current) {
      await get().createConversation()
      current = get().current
    }
    if (!current || isBusy(get())) return

    await runTurn({
      conversation: current,
      userMessage: {
        id: newId(),
        role: 'user',
        kind: 'sticker',
        content: sticker.name,
        sticker,
        personaId: current.personaId,
        status: 'done',
        createdAt: Date.now()
      },
      content: sticker.name,
      stickerId: sticker.id,
      truncateAt: current.messages.length
    })
  },

  regenerate: async (assistantMessageId) => {
    const { current } = get()
    if (!current) return

    const assistantIndex = current.messages.findIndex(
      (message) => message.id === assistantMessageId
    )
    if (assistantIndex === -1) return

    const assistantMessage = current.messages[assistantIndex]
    let userIndex = -1
    for (let index = assistantIndex - 1; index >= 0; index -= 1) {
      if (current.messages[index].role === 'user') {
        userIndex = index
        break
      }
    }
    if (userIndex === -1) return

    const userMessage = current.messages[userIndex]

    if (assistantMessage.kind === 'image' || userMessage.kind === 'image') {
      await get().generateImage(userMessage.content, {
        userMessageId: userMessage.id,
        truncateAt: userIndex
      })
      return
    }

    if (!get().activeProfile || isBusy(get())) return

    await runTurn({
      conversation: current,
      userMessage,
      content: userMessage.content,
      images: userMessage.images,
      truncateAt: userIndex
    })
  },

  editAndResend: async (userMessageId, content) => {
    const text = content.trim()
    const { current } = get()
    if (!text || !current) return

    const userIndex = current.messages.findIndex(
      (message) => message.id === userMessageId
    )
    if (userIndex === -1) return

    const userMessage = current.messages[userIndex]

    if (userMessage.kind === 'image') {
      await get().generateImage(text, { userMessageId, truncateAt: userIndex })
      return
    }

    if (!get().activeProfile) {
      set({ settingsOpen: true })
      return
    }
    if (isBusy(get())) return

    await runTurn({
      conversation: current,
      userMessage,
      content: text,
      images: userMessage.images,
      truncateAt: userIndex
    })
  },

  stopGenerating: async () => {
    const current = get().current
    if (!current) return

    if (get().imageProgress[current.id]) {
      await get().abortImage()
      return
    }

    if (!get().streams[current.id]) return
    await window.api.abortChat(current.id)
  },

  setImageMode: (imageMode) => set({ imageMode }),

  generateImage: async (prompt, options) => {
    const text = prompt.trim()
    if (!text) return

    if (!get().activeImageProfile) {
      set({ settingsOpen: true })
      return
    }
    if (isBusy(get())) return

    let current = get().current
    if (!current) {
      await get().createConversation()
      current = get().current
    }
    if (!current || isBusy(get())) return

    const conversationId = current.id
    const userMessageId = options?.userMessageId ?? newId()
    const assistantMessageId = newId()
    const truncateAt = options?.truncateAt ?? current.messages.length
    const existing = current.messages.find((message) => message.id === userMessageId)
    const createdAt = existing?.createdAt ?? Date.now()

    set((state) => {
      if (state.current?.id !== conversationId) return {}

      return {
        draft: '',
        error: null,
        imageProgress: {
          ...state.imageProgress,
          [conversationId]: {
            messageId: assistantMessageId,
            progress: 0,
            phase: '准备中'
          }
        },
        current: {
          ...state.current,
          title:
            state.current.title === '新对话' ? text.slice(0, 30) : state.current.title,
          messages: [
            ...state.current.messages.slice(0, truncateAt),
            {
              id: userMessageId,
              role: 'user',
              kind: 'image',
              content: text,
              personaId: state.current.personaId,
              status: 'done',
              createdAt
            },
            {
              id: assistantMessageId,
              role: 'assistant',
              kind: 'image',
              content: '',
              images: [],
              personaId: state.current.personaId,
              status: 'streaming',
              createdAt: Date.now()
            }
          ]
        }
      }
    })

    try {
      await window.api.generateImage({
        conversationId,
        userMessageId,
        assistantMessageId,
        prompt: text
      })
      await get().reloadConversations()
    } catch (error) {
      const message = errorText(error)

      set((state) => {
        const imageProgress = { ...state.imageProgress }
        delete imageProgress[conversationId]

        return {
          imageProgress,
          error: message,
          current:
            state.current?.id === conversationId
              ? patchMessage(state.current, assistantMessageId, (item) => ({
                  ...item,
                  status: 'error',
                  error: { code: 'server', message }
                }))
              : state.current
        }
      })
    }
  },

  abortImage: async () => {
    const current = get().current
    if (!current || !get().imageProgress[current.id]) return

    await window.api.abortImage(current.id)
  }
}))

interface TurnInput {
  conversation: Conversation
  userMessage: ChatMessage
  content: string
  stickerId?: string
  images?: ImageAttachment[]
  truncateAt: number
}

/**
 * 统一处理「一轮发送」：
 * 1. 本地截断到 truncateAt，重新放入用户消息，追加助手占位；
 * 2. 复用已存在的 userMessageId 调用 chat:send，主进程会做同样的截断；
 * 3. 同步调用失败时把助手消息标记为 error。
 */
async function runTurn({
  conversation,
  userMessage,
  content,
  stickerId,
  images,
  truncateAt
}: TurnInput): Promise<void> {
  const assistantMessageId = newId()

  useChatStore.setState((state) => {
    if (state.current?.id !== conversation.id) return {}

    const messages = state.current.messages.slice(0, truncateAt)
    messages.push({ ...userMessage, content, status: 'done' })
    messages.push({
      id: assistantMessageId,
      role: 'assistant',
      kind: 'text',
      content: '',
      personaId: state.current.personaId,
      status: 'streaming',
      createdAt: Date.now()
    })

    return {
      error: null,
      current: { ...state.current, messages },
      streams: {
        ...state.streams,
        [conversation.id]: { messageId: assistantMessageId, content: '' }
      }
    }
  })

  try {
    await window.api.sendChat({
      conversationId: conversation.id,
      userMessageId: userMessage.id,
      assistantMessageId,
      content,
      stickerId,
      images
    })
    await useChatStore.getState().reloadConversations()
  } catch (error) {
    const message = errorText(error)

    useChatStore.setState((state) => {
      const streams = { ...state.streams }
      delete streams[conversation.id]

      return {
        streams,
        error: message,
        current:
          state.current?.id === conversation.id
            ? patchMessage(state.current, assistantMessageId, (item) => ({
                ...item,
                status: 'error',
                error: { code: 'server', message }
              }))
            : state.current
      }
    })
  }
}
