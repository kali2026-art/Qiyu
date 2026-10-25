import type { MemoryDomainId, MemorySubcategoryId } from './memory-taxonomy'

export type Role = 'user' | 'assistant'
export type MessageStatus = 'done' | 'streaming' | 'aborted' | 'error'
export type ErrorCode = 'auth' | 'not_found' | 'rate_limit' | 'server' | 'network' | 'aborted'
export type MessageKind = 'text' | 'image' | 'sticker'
export type ImageProvider = 'openai' | 'ark' | 'sdwebui' | 'comfyui'
export type StickerSource = 'builtin' | 'user'
export type MemorySource = 'auto' | 'manual'
export type MemoryKind = 'core' | 'detail'
export type WallpaperSource = 'file' | 'preset'
export type WallpaperFit = 'cover' | 'contain'
export type WallpaperPosition =
  | 'top-left'
  | 'top'
  | 'top-right'
  | 'center'
  | 'bottom'

export interface WallpaperAsset {
  id: string
  name: string
  file: string
  createdAt: number
}

export interface WallpaperSelection {
  source: WallpaperSource
  ref: string
}

export interface WallpaperSettings {
  blur: number
  scrim: number
  fit: WallpaperFit
  position: WallpaperPosition
}

export interface WallpaperConfig {
  defaultSelection: WallpaperSelection | null
  settings: WallpaperSettings
  assets: WallpaperAsset[]
}

export interface WallpaperImportResult {
  imported: WallpaperAsset[]
  errors: { file: string; message: string }[]
}

export interface Sticker {
  id: string
  name: string
  source: StickerSource
  file: string
  description?: string
  emotion?: string[]
  scene?: string
  captionedAt?: number
}

export interface StickerCaption {
  description: string
  emotion: string[]
  scene: string
  captionedAt: number
}

export interface StickerCaptionInput {
  description: string
  emotion: string[]
  scene: string
}

export interface ImageAttachment {
  id: string
  file: string
  width: number
  height: number
  prompt: string
  negativePrompt?: string
  provider: ImageProvider
  model?: string
}

export interface ChatMessage {
  id: string
  role: Role
  kind: MessageKind
  content: string
  images?: ImageAttachment[]
  sticker?: Sticker
  personaId?: string | null
  status: MessageStatus
  error?: { code: ErrorCode; message: string }
  createdAt: number
}

export interface Conversation {
  id: string
  title: string
  createdAt: number
  updatedAt: number
  profileId: string
  personaId: string | null
  messages: ChatMessage[]
  wallpaper?: WallpaperSelection
}

export interface MemoryItem {
  id: string
  kind: MemoryKind
  content: string
  source: MemorySource
  enabled: boolean
  domain?: MemoryDomainId
  subcategory?: MemorySubcategoryId
  weight?: number
  confidence?: number
  selfRelevance?: number
  emotionalIntensity?: number
  triggers?: string[]
  sensitivity?: 'avoid'
  factLayer?: 'consolidated'
  derivedFrom?: string[]
  status?: 'retired'
  sourceTurnIndex?: number
  createdAt: number
  updatedAt: number
}

export interface MemoryEpisode {
  id: string
  summary: string
  emotionalIntensity: number
  dominantEmotion?: string
  keywords?: string[]
  prevEpisodeId?: string
  startTurn: number
  endTurn: number
  createdAt: number
}

export interface KnowledgeTriple {
  id: string
  subject: string
  relation: string
  object: string
  weight: number
  createdAt: number
  updatedAt: number
}

export interface ConversationMemory {
  conversationId: string
  personaId: string | null
  lastExtractedMessageId: string | null
  lastConsolidatedTurn?: number
  lastEpisodeTurn?: number
  lastActiveRecallTurn?: number
  items: MemoryItem[]
  episodes?: MemoryEpisode[]
  triples?: KnowledgeTriple[]
}

export interface MemoryItemInput {
  id?: string
  kind: MemoryKind
  content: string
  enabled?: boolean
  sensitivity?: 'avoid' | 'normal'
}

export const MEMORY_LIMITS = { core: 60, detail: 300 } as const
export const MEMORY_INJECT_TOKENS = { core: 1200, detail: 800 } as const

export const MEMORY_CONTENT_LIMITS = { core: 120, detail: 200 } as const

export interface MemoryLimits {
  core: number
  detail: number
}

export interface MemoryQuery {
  conversationId: string
  personaId: string | null
}

export interface MemoryListResult {
  items: MemoryItem[]
  limits: MemoryLimits
  corrupted: boolean
}

export interface MemoryMutationResult {
  ok: boolean
  item?: MemoryItem
  message?: string
}

export interface MemoryArchiveResult {
  ok: boolean
  dir: string
  itemCount: number
  conversationCount: number
  filesWritten: number
  exportedAt: number
}

export interface MemoryRebuildResult {
  ok: boolean
  dir: string
  added: number
  updated: number
  removed: number
  skipped: number
  filesChanged: number
  message?: string
}

export interface MemoryAddInput extends MemoryQuery {
  kind: MemoryKind
  content: string
}

export interface MemoryUpdateInput extends MemoryQuery {
  item: MemoryItemInput & { id: string }
}

export interface MemoryDeleteInput extends MemoryQuery {
  id: string
}

export type MemoryUpdatedPayload = MemoryQuery

export interface DiaryEntry {
  id: string
  personaId: string | null
  date: string
  title: string
  content: string
  mood?: string
  keywords?: string[]
  conversationIds: string[]
  messageCount: number
  lastMessageAt: number
  edited?: boolean
  createdAt: number
  updatedAt: number
}

export interface DiaryListResult {
  personaId: string | null
  entries: DiaryEntry[]
}

export interface DiaryGenerateResult {
  entry: DiaryEntry
  created: boolean
}

export interface DiaryUpdateInput {
  personaId: string | null
  date: string
  title?: string
  content?: string
  mood?: string
}

export type DiaryUpdatedPayload = { personaId: string | null }

export const DIARY_LIMITS = {
  title: 40,
  content: 5000,
  mood: 12,
  keywords: 6,
  keyword: 12
} as const

export interface ModelProfile {
  id: string
  name: string
  baseUrl: string
  model: string
  apiKeyEnc: string
  temperature: number
  maxTokens?: number
}

export interface Persona {
  id: string
  name: string
  description: string
  systemPrompt: string
  builtin: boolean
}

export interface PersonaInput {
  id?: string
  name: string
  description: string
  systemPrompt: string
}

export interface ImageProfile {
  id: string
  name: string
  provider: ImageProvider
  baseUrl: string
  model?: string
  apiKeyEnc?: string
  width: number
  height: number
  steps: number
  sampler?: string
  negativePrompt?: string
}

export interface QqConfig {
  enabled: boolean
  apiBaseUrl: string
  accessToken: string
  listenPort: number
  personaId: string | null
}

export interface QqConfigInput {
  enabled: boolean
  apiBaseUrl: string
  accessToken: string
  listenPort: number
  personaId: string | null
}

export interface QqStatus {
  running: boolean
  port: number | null
  lastError: string | null
  lastMessageAt: number | null
  handled: number
  failed: number
}

export interface StickerCaptionConfig {
  enabled: boolean
  baseUrl: string
  model: string
  apiKeyEnc?: string
}

export interface StickerCaptionConfigInput {
  enabled: boolean
  baseUrl: string
  model: string
  apiKey?: string
}

export interface StickerCaptionConfigView {
  enabled: boolean
  baseUrl: string
  model: string
  apiKeyMasked: string
  configured: boolean
}

export interface StickerCaptionSecret {
  baseUrl: string
  model: string
  apiKey: string
}

export interface StickerCaptionPreset {
  id: string
  label: string
  baseUrl: string
  model: string
  note: string
}

export interface StickerCaptionProgress {
  stickerId: string
  done: number
  total: number
  failed: number
}

export interface StickerCaptionBatchResult {
  total: number
  done: number
  failed: number
  errors: { id: string; name: string; message: string }[]
}

export interface AppConfig {
  version: 1
  profiles: ModelProfile[]
  activeProfileId: string | null
  imageProfiles: ImageProfile[]
  activeImageProfileId: string | null
  personas: Persona[]
  stickers: Sticker[]
  stickerCaption: StickerCaptionConfig
  stickerCaptions: Record<string, StickerCaption>
  sidebarCollapsed: boolean
  wallpaper: WallpaperConfig
  qq: QqConfig
}

export interface ModelProfileView extends Omit<ModelProfile, 'apiKeyEnc'> {
  apiKeyMasked: string
}

export interface ModelProfileInput {
  id?: string
  name: string
  baseUrl: string
  model: string
  apiKey?: string
  temperature: number
  maxTokens?: number
}

export interface ImageProfileView extends Omit<ImageProfile, 'apiKeyEnc'> {
  apiKeyMasked: string
}

export interface ImageProfileInput {
  id?: string
  name: string
  provider: ImageProvider
  baseUrl: string
  model?: string
  apiKey?: string
  width: number
  height: number
  steps: number
  sampler?: string
  negativePrompt?: string
}

export interface AppConfigView
  extends Omit<AppConfig, 'profiles' | 'imageProfiles' | 'stickerCaption'> {
  profiles: ModelProfileView[]
  imageProfiles: ImageProfileView[]
  stickerCaption: StickerCaptionConfigView
}

export interface ConversationSummary {
  id: string
  title: string
  updatedAt: number
  profileId: string
  personaId: string | null
}

export const STICKER_NAME_MAX = 12
export const STICKER_IMPORT_MAX_BYTES = 5 * 1024 * 1024
export const STICKER_PROMPT_LIMIT = 40
export const WALLPAPER_IMPORT_MAX_BYTES = 20 * 1024 * 1024
export const WALLPAPER_MAX_EDGE = 2560
export const WALLPAPER_NAME_MAX = 24
export const WALLPAPER_BLUR_MAX = 24
export const WALLPAPER_SCRIM_MIN = 0.18
export const WALLPAPER_SCRIM_MAX = 0.7
export const WALLPAPER_POSITIONS: WallpaperPosition[] = [
  'top-left',
  'top',
  'top-right',
  'center',
  'bottom'
]
export const DEFAULT_WALLPAPER_SETTINGS: WallpaperSettings = {
  blur: 6,
  scrim: 0.28,
  fit: 'cover',
  position: 'center'
}
export const IMAGE_SIZE_MIN = 256
export const IMAGE_SIZE_MAX = 2048
export const IMAGE_SIZE_STEP = 64
export const IMAGE_TIMEOUT_MS = 180_000
export const IMAGE_POLL_IDLE_MS = 60_000
export const QQ_TEXT_CHUNK_MAX = 1200
export const DEFAULT_QQ_CONFIG: QqConfig = {
  enabled: false,
  apiBaseUrl: 'http://127.0.0.1:3000',
  accessToken: '',
  listenPort: 6700,
  personaId: null
}
export const STICKER_CAPTION_TIMEOUT_MS = 60_000
export const STICKER_CAPTION_MAX_EDGE = 768
export const STICKER_CAPTION_MAX_EMOTIONS = 3
export const STICKER_CAPTION_TEXT_MAX = 60
export const DEFAULT_STICKER_CAPTION_CONFIG: StickerCaptionConfig = {
  enabled: true,
  baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
  model: 'qwen3-vl-plus'
}
export const STICKER_CAPTION_PRESETS: StickerCaptionPreset[] = [
  {
    id: 'qwen',
    label: '阿里云百炼 · Qwen3-VL-Plus',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    model: 'qwen3-vl-plus',
    note: '国内直连，中文梗图理解好，Key 在百炼控制台申请'
  },
  {
    id: 'zhipu',
    label: '智谱 · GLM-4.6V',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    model: 'glm-4.6v',
    note: '国内直连，Key 在 bigmodel.cn 申请'
  },
  {
    id: 'doubao',
    label: '火山方舟 · 豆包 Seed 2.1 Pro',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    model: 'doubao-seed-2-1-pro-260915',
    note: '国内直连，需先在方舟控制台开通模型'
  },
  {
    id: 'kimi',
    label: '月之暗面 · Kimi K3',
    baseUrl: 'https://api.moonshot.cn/v1',
    model: 'kimi-k3',
    note: '国内直连，支持图片输入，Key 在 Kimi 开放平台申请'
  }
]

export interface ImageProfileSecret {
  provider: ImageProvider
  baseUrl: string
  model?: string
  apiKey: string
  width: number
  height: number
  steps: number
  sampler?: string
  negativePrompt?: string
}

export interface StickerImportResult {
  imported: Sticker[]
  errors: { file: string; message: string }[]
}

export interface ImageGenerateInput {
  conversationId: string
  userMessageId: string
  assistantMessageId: string
  prompt: string
  negativePrompt?: string
}

export interface ImageProgressPayload {
  conversationId: string
  messageId: string
  progress: number
  phase: string
}

export interface ImageDonePayload {
  conversationId: string
  messageId: string
  image: ImageAttachment
}

export interface ImageErrorPayload {
  conversationId: string
  messageId: string
  code: ErrorCode
  message: string
}

export interface ChatRequestMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export interface ChatProfileSecret {
  baseUrl: string
  model: string
  apiKey: string
  temperature: number
  maxTokens?: number
}

export interface AppApi {
  getConfig(): Promise<{
    config: AppConfigView
    activeProfile: ModelProfileView | null
    activeImageProfile: ImageProfileView | null
    builtinPersonas: Persona[]
  }>
  saveProfile(profile: ModelProfileInput): Promise<ModelProfileView>
  deleteProfile(id: string): Promise<{ ok: true }>
  setActiveProfile(id: string): Promise<{ ok: true }>
  testConnection(profile: ModelProfileInput): Promise<{ ok: boolean; message: string }>
  saveImageProfile(profile: ImageProfileInput): Promise<ImageProfileView>
  deleteImageProfile(id: string): Promise<{ ok: true }>
  setActiveImageProfile(id: string): Promise<{ ok: true }>
  testImageConnection(
    profile: ImageProfileInput
  ): Promise<{ ok: boolean; message: string }>
  listComfyCheckpoints(
    profile: ImageProfileInput
  ): Promise<{ ok: boolean; checkpoints: string[]; message?: string }>
  setSidebarCollapsed(collapsed: boolean): Promise<{ ok: true }>
  savePersona(input: PersonaInput): Promise<Persona>
  deletePersona(id: string): Promise<{ ok: true }>
  duplicatePersona(id: string): Promise<Persona>
  listStickers(): Promise<Sticker[]>
  importStickers(): Promise<StickerImportResult>
  renameSticker(id: string, name: string): Promise<Sticker>
  deleteSticker(id: string): Promise<{ ok: true }>
  captionSticker(id: string): Promise<Sticker>
  captionAllStickers(force?: boolean): Promise<StickerCaptionBatchResult>
  updateStickerCaption(id: string, input: StickerCaptionInput): Promise<Sticker>
  saveStickerCaptionConfig(
    input: StickerCaptionConfigInput
  ): Promise<StickerCaptionConfigView>
  testStickerCaptionConnection(
    input?: StickerCaptionConfigInput
  ): Promise<{ ok: boolean; message: string }>
  onStickerCaptionProgress(cb: (payload: StickerCaptionProgress) => void): () => void
  listConversations(): Promise<ConversationSummary[]>
  getConversation(id: string): Promise<Conversation>
  createConversation(profileId: string, personaId?: string | null): Promise<Conversation>
  renameConversation(id: string, title: string): Promise<ConversationSummary>
  deleteConversation(id: string): Promise<{ ok: true }>
  setConversationProfile(id: string, profileId: string): Promise<{ ok: true }>
  setConversationPersona(
    id: string,
    personaId: string | null
  ): Promise<{ ok: true }>
  sendChat(input: {
    conversationId: string
    userMessageId: string
    assistantMessageId: string
    content: string
    stickerId?: string
  }): Promise<{ ok: true }>
  abortChat(conversationId: string): Promise<{ ok: true }>
  onChatDelta(
    cb: (payload: { conversationId: string; messageId: string; delta: string }) => void
  ): () => void
  onChatDone(
    cb: (payload: { conversationId: string; messageId: string; content: string }) => void
  ): () => void
  onChatError(
    cb: (payload: {
      conversationId: string
      messageId: string
      code: ErrorCode
      message: string
      content: string
    }) => void
  ): () => void
  generateImage(input: ImageGenerateInput): Promise<{ ok: true }>
  abortImage(conversationId: string): Promise<{ ok: true }>
  onImageProgress(cb: (payload: ImageProgressPayload) => void): () => void
  onImageDone(cb: (payload: ImageDonePayload) => void): () => void
  onImageError(cb: (payload: ImageErrorPayload) => void): () => void
  listMemory(input: MemoryQuery): Promise<MemoryListResult>
  addMemory(input: MemoryAddInput): Promise<MemoryMutationResult>
  updateMemory(input: MemoryUpdateInput): Promise<MemoryMutationResult>
  deleteMemory(input: MemoryDeleteInput): Promise<{ ok: true }>
  clearMemory(input: MemoryQuery): Promise<{ ok: true }>
  onMemoryUpdated(cb: (payload: MemoryUpdatedPayload) => void): () => void
  exportMemoryArchive(): Promise<MemoryArchiveResult>
  rebuildMemoryIndex(): Promise<MemoryRebuildResult>
  listDiaries(personaId: string | null): Promise<DiaryListResult>
  generateDiary(
    personaId: string | null,
    date: string
  ): Promise<DiaryGenerateResult | null>
  updateDiary(input: DiaryUpdateInput): Promise<DiaryEntry>
  deleteDiary(personaId: string | null, date: string): Promise<void>
  onDiaryUpdated(cb: (payload: DiaryUpdatedPayload) => void): () => void
  revealImage(conversationId: string, file: string): Promise<{ ok: true }>
  importWallpapers(): Promise<WallpaperImportResult>
  renameWallpaper(id: string, name: string): Promise<WallpaperAsset>
  deleteWallpaper(id: string): Promise<{ ok: true }>
  getWallpaperUsage(): Promise<Record<string, number>>
  setDefaultWallpaper(selection: WallpaperSelection | null): Promise<{ ok: true }>
  setConversationWallpaper(
    id: string,
    selection: WallpaperSelection | null
  ): Promise<{ ok: true }>
  saveWallpaperSettings(settings: WallpaperSettings): Promise<{ ok: true }>
  tintTitleBar(selection: WallpaperSelection | null): Promise<{ ok: true }>
  getQqStatus(): Promise<QqStatus>
  saveQqConfig(input: QqConfigInput): Promise<QqStatus>
  onQqStatus(cb: (payload: QqStatus) => void): () => void
  onConversationsChanged(cb: () => void): () => void
}
