import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type {
  AppConfig,
  AppConfigView,
  ChatProfileSecret,
  ImageProfile,
  ImageProfileInput,
  ImageProfileSecret,
  ImageProfileView,
  ModelProfile,
  ModelProfileInput,
  ModelProfileView,
  Persona,
  PersonaInput,
  PersonaVoice,
  QqConfig,
  QqConfigInput,
  Sticker,
  StickerCaption,
  StickerCaptionConfig,
  StickerCaptionConfigInput,
  StickerCaptionConfigView,
  StickerCaptionSecret,
  VoiceConfig,
  VoiceConfigInput,
  VoiceConfigView,
  VoiceSecret,
  WallpaperAsset,
  WallpaperConfig,
  WallpaperPosition,
  WallpaperSelection,
  WallpaperSettings
} from '../../shared/types'
import {
  DEFAULT_QQ_CONFIG,
  DEFAULT_STICKER_CAPTION_CONFIG,
  DEFAULT_VOICE_CONFIG,
  DEFAULT_WALLPAPER_SETTINGS,
  isLocalBaseUrl,
  VOICE_MAX_CHARS_MAX,
  VOICE_MAX_CHARS_MIN,
  WALLPAPER_BLUR_MAX,
  WALLPAPER_POSITIONS,
  WALLPAPER_SCRIM_MAX,
  WALLPAPER_SCRIM_MIN
} from '../../shared/types'
import { findWallpaperPreset } from '../../shared/wallpapers'
import { KeyedQueue, atomicWriteJson, ensureDir, readJson } from './fs'
import { BUILTIN_PERSONAS } from '../personas/builtin'
import { validateImageProfileInput } from '../image/validate'
import {
  copyPersonaName,
  isBuiltinPersonaId,
  normalizePersonaVoice,
  validatePersonaInput
} from '../personas/validate'

export interface SafeStorageLike {
  isEncryptionAvailable(): boolean
  encryptString(plainText: string): Buffer
  decryptString(encrypted: Buffer): string
}

export function maskApiKey(plain: string): string {
  if (plain.length <= 8) return '****'
  return `${plain.slice(0, 3)}****${plain.slice(-4)}`
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, value))
}

function defaultConfig(): AppConfig {
  return {
    version: 1,
    profiles: [],
    activeProfileId: null,
    imageProfiles: [],
    activeImageProfileId: null,
    personas: [],
    personaVoices: {},
    stickers: [],
    stickerCaption: { ...DEFAULT_STICKER_CAPTION_CONFIG },
    stickerCaptions: {},
    voice: { ...DEFAULT_VOICE_CONFIG },
    sidebarCollapsed: false,
    wallpaper: {
      defaultSelection: null,
      settings: { ...DEFAULT_WALLPAPER_SETTINGS },
      assets: []
    },
    qq: { ...DEFAULT_QQ_CONFIG }
  }
}

function normalizeWallpaperAssets(raw: unknown): WallpaperAsset[] {
  if (!Array.isArray(raw)) return []
  return raw
    .filter(
      (asset): asset is WallpaperAsset =>
        !!asset &&
        typeof asset.id === 'string' &&
        typeof asset.name === 'string' &&
        typeof asset.file === 'string'
    )
    .map((asset) => ({
      id: asset.id,
      name: asset.name,
      file: asset.file,
      createdAt: typeof asset.createdAt === 'number' ? asset.createdAt : 0
    }))
}

export function normalizeWallpaperSelection(
  raw: unknown,
  assets: WallpaperAsset[]
): WallpaperSelection | null {
  if (!raw || typeof raw !== 'object') return null
  const value = raw as Partial<WallpaperSelection>
  if (typeof value.ref !== 'string' || value.ref.length === 0) return null
  if (value.source === 'preset') {
    return findWallpaperPreset(value.ref) ? { source: 'preset', ref: value.ref } : null
  }
  if (value.source === 'file') {
    return assets.some((asset) => asset.id === value.ref)
      ? { source: 'file', ref: value.ref }
      : null
  }
  return null
}

export function normalizeWallpaperSettings(raw: unknown): WallpaperSettings {
  const value = (raw && typeof raw === 'object' ? raw : {}) as Partial<WallpaperSettings>
  return {
    blur: clamp(value.blur ?? DEFAULT_WALLPAPER_SETTINGS.blur, 0, WALLPAPER_BLUR_MAX),
    scrim: clamp(
      value.scrim ?? DEFAULT_WALLPAPER_SETTINGS.scrim,
      WALLPAPER_SCRIM_MIN,
      WALLPAPER_SCRIM_MAX
    ),
    fit: value.fit === 'contain' ? 'contain' : 'cover',
    position: WALLPAPER_POSITIONS.includes(value.position as WallpaperPosition)
      ? (value.position as WallpaperPosition)
      : DEFAULT_WALLPAPER_SETTINGS.position
  }
}

function normalizeWallpaperConfig(raw: unknown): WallpaperConfig {
  const value = (raw && typeof raw === 'object' ? raw : {}) as Partial<WallpaperConfig>
  const assets = normalizeWallpaperAssets(value.assets)
  return {
    defaultSelection: normalizeWallpaperSelection(value.defaultSelection, assets),
    settings: normalizeWallpaperSettings(value.settings),
    assets
  }
}

function normalizeQqConfig(raw: unknown, personaIds: string[]): QqConfig {
  const value = (raw && typeof raw === 'object' ? raw : {}) as Partial<QqConfig>
  const apiBaseUrl =
    typeof value.apiBaseUrl === 'string' && /^https?:\/\//i.test(value.apiBaseUrl.trim())
      ? value.apiBaseUrl.trim().replace(/\/+$/, '')
      : DEFAULT_QQ_CONFIG.apiBaseUrl
  const port =
    typeof value.listenPort === 'number' && Number.isFinite(value.listenPort)
      ? Math.min(65535, Math.max(1, Math.floor(value.listenPort)))
      : DEFAULT_QQ_CONFIG.listenPort
  const personaId =
    typeof value.personaId === 'string' && personaIds.includes(value.personaId)
      ? value.personaId
      : null
  return {
    enabled: value.enabled === true,
    apiBaseUrl,
    accessToken: typeof value.accessToken === 'string' ? value.accessToken.trim() : '',
    listenPort: port,
    personaId
  }
}

/** 旧版内置的境外默认值，未填 Key 时迁移到国内默认模型 */
const LEGACY_CAPTION_DEFAULTS: Array<{ baseUrl: string; model: string }> = [
  { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o' },
  {
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    model: 'gemini-2.5-pro'
  }
]

function normalizeStickerCaptionConfig(raw: unknown): StickerCaptionConfig {
  const value = (raw && typeof raw === 'object' ? raw : {}) as Partial<StickerCaptionConfig>
  const baseUrl =
    typeof value.baseUrl === 'string' && /^https?:\/\//i.test(value.baseUrl.trim())
      ? value.baseUrl.trim().replace(/\/+$/, '')
      : DEFAULT_STICKER_CAPTION_CONFIG.baseUrl
  const model =
    typeof value.model === 'string' && value.model.trim()
      ? value.model.trim()
      : DEFAULT_STICKER_CAPTION_CONFIG.model
  const apiKeyEnc =
    typeof value.apiKeyEnc === 'string' && value.apiKeyEnc ? value.apiKeyEnc : undefined
  const legacyDefault =
    !apiKeyEnc &&
    LEGACY_CAPTION_DEFAULTS.some(
      (item) => item.baseUrl === baseUrl && item.model === model
    )
  return {
    enabled: value.enabled !== false,
    baseUrl: legacyDefault ? DEFAULT_STICKER_CAPTION_CONFIG.baseUrl : baseUrl,
    model: legacyDefault ? DEFAULT_STICKER_CAPTION_CONFIG.model : model,
    apiKeyEnc
  }
}

function normalizeStickerCaptions(raw: unknown): Record<string, StickerCaption> {
  if (!raw || typeof raw !== 'object') return {}
  const result: Record<string, StickerCaption> = {}
  for (const [id, item] of Object.entries(raw as Record<string, unknown>)) {
    if (!id || !item || typeof item !== 'object') continue
    const caption = item as Partial<StickerCaption>
    if (typeof caption.description !== 'string') continue
    result[id] = {
      description: caption.description,
      emotion: Array.isArray(caption.emotion)
        ? caption.emotion.filter((entry): entry is string => typeof entry === 'string')
        : [],
      scene: typeof caption.scene === 'string' ? caption.scene : '',
      captionedAt: typeof caption.captionedAt === 'number' ? caption.captionedAt : 0
    }
  }
  return result
}

function normalizeVoiceConfig(raw: unknown): VoiceConfig {
  const value = (raw && typeof raw === 'object' ? raw : {}) as Partial<VoiceConfig>
  const baseUrl =
    typeof value.baseUrl === 'string' && /^https?:\/\//i.test(value.baseUrl.trim())
      ? value.baseUrl.trim().replace(/\/+$/, '')
      : DEFAULT_VOICE_CONFIG.baseUrl
  const model =
    typeof value.model === 'string' && value.model.trim()
      ? value.model.trim()
      : DEFAULT_VOICE_CONFIG.model
  const apiKeyEnc =
    typeof value.apiKeyEnc === 'string' && value.apiKeyEnc ? value.apiKeyEnc : undefined
  const maxChars =
    typeof value.maxChars === 'number' && Number.isFinite(value.maxChars)
      ? Math.round(value.maxChars)
      : DEFAULT_VOICE_CONFIG.maxChars
  return {
    enabled: value.enabled === true,
    baseUrl,
    model,
    apiKeyEnc,
    qqEnabled: value.qqEnabled !== false,
    maxChars: clamp(maxChars, VOICE_MAX_CHARS_MIN, VOICE_MAX_CHARS_MAX)
  }
}

function normalizePersonaVoices(raw: unknown): Record<string, PersonaVoice> {
  if (!raw || typeof raw !== 'object') return {}
  const result: Record<string, PersonaVoice> = {}
  for (const [id, item] of Object.entries(raw as Record<string, unknown>)) {
    if (!id) continue
    const voice = normalizePersonaVoice(item)
    if (voice) result[id] = voice
  }
  return result
}

function normalizePersonas(raw: unknown): Persona[] {
  if (!Array.isArray(raw)) return []
  return raw
    .filter(
      (persona): persona is Persona =>
        !!persona &&
        typeof persona.id === 'string' &&
        typeof persona.name === 'string' &&
        typeof persona.systemPrompt === 'string'
    )
    .map((persona) => {
      const voice = normalizePersonaVoice(persona.voice)
      const result: Persona = {
        id: persona.id,
        name: persona.name,
        description:
          typeof persona.description === 'string' ? persona.description : '',
        systemPrompt: persona.systemPrompt,
        builtin: false
      }
      if (voice) result.voice = voice
      return result
    })
}

function normalizeConfig(raw: unknown): AppConfig {
  const base = defaultConfig()
  if (!raw || typeof raw !== 'object') return base
  const data = raw as Partial<AppConfig>
  const profiles = Array.isArray(data.profiles)
    ? (data.profiles as ModelProfile[]).filter(
        (profile) =>
          !!profile &&
          typeof profile.id === 'string' &&
          typeof profile.apiKeyEnc === 'string'
      )
    : []
  const imageProfiles = Array.isArray(data.imageProfiles)
    ? (data.imageProfiles as ImageProfile[])
    : []
  const personas = normalizePersonas(data.personas)
  const activeProfileId = profiles.some(
    (profile) => profile.id === data.activeProfileId
  )
    ? (data.activeProfileId as string)
    : profiles[0]?.id ?? null
  const activeImageProfileId = imageProfiles.some(
    (profile) => profile.id === data.activeImageProfileId
  )
    ? (data.activeImageProfileId as string)
    : imageProfiles[0]?.id ?? null

  return {
    version: 1,
    profiles,
    activeProfileId,
    imageProfiles,
    activeImageProfileId,
    personas,
    personaVoices: normalizePersonaVoices(data.personaVoices),
    stickers: Array.isArray(data.stickers) ? data.stickers : [],
    stickerCaption: normalizeStickerCaptionConfig(data.stickerCaption),
    stickerCaptions: normalizeStickerCaptions(data.stickerCaptions),
    voice: normalizeVoiceConfig(data.voice),
    sidebarCollapsed: data.sidebarCollapsed === true,
    wallpaper: normalizeWallpaperConfig(data.wallpaper),
    qq: normalizeQqConfig(
      data.qq,
      [...BUILTIN_PERSONAS, ...personas].map((persona) => persona.id)
    )
  }
}

export class ConfigStore {
  private config: AppConfig = defaultConfig()
  private readonly file: string
  private readonly queue = new KeyedQueue()

  constructor(
    private readonly dataDir: string,
    private readonly safeStorage: SafeStorageLike
  ) {
    this.file = join(dataDir, 'config.json')
  }

  async load(): Promise<void> {
    await ensureDir(this.dataDir)
    let raw: unknown = null
    try {
      raw = await readJson<unknown>(this.file)
    } catch {
      const { rename } = await import('node:fs/promises')
      await rename(this.file, `${this.file}.broken-${Date.now()}`).catch(
        () => undefined
      )
      raw = null
    }
    this.config = raw === null ? defaultConfig() : normalizeConfig(raw)
    await this.persist()
  }

  getConfig(): AppConfig {
    return this.config
  }

  getView(): AppConfigView {
    return {
      ...this.config,
      profiles: this.config.profiles.map((profile) => this.toView(profile)),
      imageProfiles: this.config.imageProfiles.map((profile) =>
        this.toImageView(profile)
      ),
      stickerCaption: this.getStickerCaptionView(),
      voice: this.getVoiceView()
    }
  }

  getActiveProfileView(): ModelProfileView | null {
    const profile = this.config.profiles.find(
      (item) => item.id === this.config.activeProfileId
    )
    return profile ? this.toView(profile) : null
  }

  getProfileSecret(id: string): ChatProfileSecret | null {
    const profile = this.config.profiles.find((item) => item.id === id)
    if (!profile) return null
    try {
      return {
        baseUrl: profile.baseUrl,
        model: profile.model,
        // 本地服务允许不配置密钥，空密文按空字符串处理
        apiKey: profile.apiKeyEnc
          ? this.safeStorage.decryptString(
              Buffer.from(profile.apiKeyEnc, 'base64')
            )
          : '',
        temperature: profile.temperature,
        maxTokens: profile.maxTokens,
        vision: profile.vision === true
      }
    } catch {
      return null
    }
  }

  async saveProfile(input: ModelProfileInput): Promise<ModelProfileView> {
    const name = input.name.trim()
    const baseUrl = input.baseUrl.trim().replace(/\/+$/, '')
    const model = input.model.trim()
    if (!name) throw new Error('请填写配置名称')
    if (!baseUrl) throw new Error('请填写 Base URL')
    if (!model) throw new Error('请填写模型 ID')

    const existing = input.id
      ? this.config.profiles.find((item) => item.id === input.id)
      : undefined
    const apiKey = (input.apiKey ?? '').trim()
    let apiKeyEnc: string
    if (apiKey) {
      if (!this.safeStorage.isEncryptionAvailable()) {
        throw new Error('当前系统不支持安全存储，无法保存密钥')
      }
      apiKeyEnc = this.safeStorage.encryptString(apiKey).toString('base64')
    } else if (existing) {
      apiKeyEnc = existing.apiKeyEnc
    } else if (isLocalBaseUrl(baseUrl)) {
      // 本地推理服务不校验密钥，允许留空
      apiKeyEnc = ''
    } else {
      throw new Error('请填写 API Key')
    }

    const profile: ModelProfile = {
      id: existing?.id ?? randomUUID(),
      name,
      baseUrl,
      model,
      apiKeyEnc,
      temperature: clamp(input.temperature, 0, 2),
      maxTokens:
        input.maxTokens && input.maxTokens > 0
          ? Math.floor(input.maxTokens)
          : undefined,
      vision: input.vision === true
    }

    if (existing) {
      const index = this.config.profiles.indexOf(existing)
      this.config.profiles[index] = profile
    } else {
      this.config.profiles.push(profile)
      if (!this.config.activeProfileId) this.config.activeProfileId = profile.id
    }
    await this.persist()
    return this.toView(profile)
  }

  async deleteProfile(id: string): Promise<void> {
    this.config.profiles = this.config.profiles.filter(
      (item) => item.id !== id
    )
    if (this.config.activeProfileId === id) {
      this.config.activeProfileId = this.config.profiles[0]?.id ?? null
    }
    await this.persist()
  }

  async setActiveProfile(id: string): Promise<void> {
    if (!this.config.profiles.some((item) => item.id === id)) {
      throw new Error('配置不存在')
    }
    this.config.activeProfileId = id
    await this.persist()
  }

  getActiveImageProfileView(): ImageProfileView | null {
    const profile = this.config.imageProfiles.find(
      (item) => item.id === this.config.activeImageProfileId
    )
    return profile ? this.toImageView(profile) : null
  }

  getImageProfileSecret(id: string): ImageProfileSecret | null {
    const profile = this.config.imageProfiles.find((item) => item.id === id)
    if (!profile) return null

    let apiKey = ''
    if (profile.apiKeyEnc) {
      try {
        apiKey = this.safeStorage.decryptString(
          Buffer.from(profile.apiKeyEnc, 'base64')
        )
      } catch {
        apiKey = ''
      }
    }

    return {
      provider: profile.provider,
      baseUrl: profile.baseUrl,
      model: profile.model,
      apiKey,
      width: profile.width,
      height: profile.height,
      steps: profile.steps,
      sampler: profile.sampler,
      negativePrompt: profile.negativePrompt
    }
  }

  async saveImageProfile(input: ImageProfileInput): Promise<ImageProfileView> {
    const clean = validateImageProfileInput(input)
    const existing = clean.id
      ? this.config.imageProfiles.find((item) => item.id === clean.id)
      : undefined

    if (clean.id && !existing) {
      throw new Error('生图配置不存在')
    }

    const apiKey = (input.apiKey ?? '').trim()
    let apiKeyEnc: string | undefined

    if (apiKey) {
      if (!this.safeStorage.isEncryptionAvailable()) {
        throw new Error('当前系统不支持安全存储，无法保存密钥')
      }
      apiKeyEnc = this.safeStorage.encryptString(apiKey).toString('base64')
    } else if (existing) {
      apiKeyEnc = existing.apiKeyEnc
    } else if (clean.provider === 'openai' || clean.provider === 'ark') {
      throw new Error('请填写 API Key')
    }

    const profile: ImageProfile = {
      id: existing?.id ?? randomUUID(),
      name: clean.name,
      provider: clean.provider,
      baseUrl: clean.baseUrl,
      model: clean.model,
      apiKeyEnc,
      width: clean.width,
      height: clean.height,
      steps: clean.steps,
      sampler: clean.sampler,
      negativePrompt: clean.negativePrompt
    }

    if (existing) {
      this.config.imageProfiles[this.config.imageProfiles.indexOf(existing)] =
        profile
    } else {
      this.config.imageProfiles.push(profile)
      if (!this.config.activeImageProfileId) {
        this.config.activeImageProfileId = profile.id
      }
    }

    await this.persist()
    return this.toImageView(profile)
  }

  async deleteImageProfile(id: string): Promise<void> {
    this.config.imageProfiles = this.config.imageProfiles.filter(
      (item) => item.id !== id
    )
    if (this.config.activeImageProfileId === id) {
      this.config.activeImageProfileId = this.config.imageProfiles[0]?.id ?? null
    }
    await this.persist()
  }

  async setActiveImageProfile(id: string): Promise<void> {
    if (!this.config.imageProfiles.some((item) => item.id === id)) {
      throw new Error('生图配置不存在')
    }
    this.config.activeImageProfileId = id
    await this.persist()
  }

  async setSidebarCollapsed(collapsed: boolean): Promise<void> {
    this.config.sidebarCollapsed = collapsed
    await this.persist()
  }

  getStickers(): Sticker[] {
    return this.config.stickers.map((sticker) => ({ ...sticker }))
  }

  async saveStickers(stickers: Sticker[]): Promise<void> {
    this.config.stickers = stickers.map((sticker) => ({ ...sticker }))
    await this.persist()
  }

  getStickerCaptions(): Record<string, StickerCaption> {
    return Object.fromEntries(
      Object.entries(this.config.stickerCaptions).map(([id, caption]) => [
        id,
        { ...caption, emotion: [...caption.emotion] }
      ])
    )
  }

  getStickerCaption(id: string): StickerCaption | null {
    const caption = this.config.stickerCaptions[id]
    return caption ? { ...caption, emotion: [...caption.emotion] } : null
  }

  async saveStickerCaption(id: string, caption: StickerCaption): Promise<void> {
    this.config.stickerCaptions[id] = {
      ...caption,
      emotion: [...caption.emotion]
    }
    await this.persist()
  }

  async deleteStickerCaption(id: string): Promise<void> {
    if (!(id in this.config.stickerCaptions)) return
    delete this.config.stickerCaptions[id]
    await this.persist()
  }

  getStickerCaptionConfig(): StickerCaptionConfig {
    return { ...this.config.stickerCaption }
  }

  getStickerCaptionSecret(): StickerCaptionSecret | null {
    const config = this.config.stickerCaption
    if (!config.apiKeyEnc) return null
    try {
      return {
        baseUrl: config.baseUrl,
        model: config.model,
        apiKey: this.safeStorage.decryptString(
          Buffer.from(config.apiKeyEnc, 'base64')
        )
      }
    } catch {
      return null
    }
  }

  getStickerCaptionView(): StickerCaptionConfigView {
    const config = this.config.stickerCaption
    return {
      enabled: config.enabled,
      baseUrl: config.baseUrl,
      model: config.model,
      apiKeyMasked: this.mask(config.apiKeyEnc),
      configured: !!config.apiKeyEnc
    }
  }

  async saveStickerCaptionConfig(
    input: StickerCaptionConfigInput
  ): Promise<StickerCaptionConfigView> {
    const baseUrl = input.baseUrl.trim().replace(/\/+$/, '')
    if (!/^https?:\/\//i.test(baseUrl)) {
      throw new Error('请填写正确的视觉模型 Base URL')
    }
    const model = input.model.trim()
    if (!model) throw new Error('请填写视觉模型 ID')

    const apiKey = (input.apiKey ?? '').trim()
    let apiKeyEnc = this.config.stickerCaption.apiKeyEnc
    if (apiKey) {
      if (!this.safeStorage.isEncryptionAvailable()) {
        throw new Error('当前系统不支持安全存储，无法保存密钥')
      }
      apiKeyEnc = this.safeStorage.encryptString(apiKey).toString('base64')
    }

    this.config.stickerCaption = {
      enabled: input.enabled,
      baseUrl,
      model,
      apiKeyEnc
    }
    await this.persist()
    return this.getStickerCaptionView()
  }

  getWallpaperConfig(): WallpaperConfig {
    const wallpaper = this.config.wallpaper
    return {
      defaultSelection: wallpaper.defaultSelection
        ? { ...wallpaper.defaultSelection }
        : null,
      settings: { ...wallpaper.settings },
      assets: wallpaper.assets.map((asset) => ({ ...asset }))
    }
  }

  getWallpaperAssets(): WallpaperAsset[] {
    return this.config.wallpaper.assets.map((asset) => ({ ...asset }))
  }

  async saveWallpaperAssets(assets: WallpaperAsset[]): Promise<void> {
    this.config.wallpaper.assets = assets.map((asset) => ({ ...asset }))
    await this.persist()
  }

  async setDefaultWallpaper(selection: WallpaperSelection | null): Promise<void> {
    const normalized = normalizeWallpaperSelection(
      selection,
      this.config.wallpaper.assets
    )
    if (selection && !normalized) throw new Error('壁纸不存在')
    this.config.wallpaper.defaultSelection = normalized
    await this.persist()
  }

  async saveWallpaperSettings(settings: WallpaperSettings): Promise<void> {
    this.config.wallpaper.settings = normalizeWallpaperSettings(settings)
    await this.persist()
  }

  getQqConfig(): QqConfig {
    return { ...this.config.qq }
  }

  async saveQqConfig(input: QqConfigInput): Promise<QqConfig> {
    const apiBaseUrl = input.apiBaseUrl.trim().replace(/\/+$/, '')
    if (!/^https?:\/\//i.test(apiBaseUrl)) {
      throw new Error('请填写正确的 NapCat API 地址')
    }
    const port = Math.floor(input.listenPort)
    if (!Number.isFinite(port) || port < 1 || port > 65535) {
      throw new Error('监听端口需在 1-65535 之间')
    }
    if (input.personaId && !this.getPersona(input.personaId)) {
      throw new Error('人格不存在')
    }

    this.config.qq = {
      enabled: input.enabled,
      apiBaseUrl,
      accessToken: input.accessToken.trim(),
      listenPort: port,
      personaId: input.personaId || null
    }
    await this.persist()
    return { ...this.config.qq }
  }

  getVoiceConfig(): VoiceConfig {
    return { ...this.config.voice }
  }

  getVoiceSecret(): VoiceSecret | null {
    const config = this.config.voice
    if (!config.apiKeyEnc) return null
    try {
      return {
        baseUrl: config.baseUrl,
        model: config.model,
        apiKey: this.safeStorage.decryptString(
          Buffer.from(config.apiKeyEnc, 'base64')
        )
      }
    } catch {
      return null
    }
  }

  getVoiceView(): VoiceConfigView {
    const config = this.config.voice
    return {
      enabled: config.enabled,
      baseUrl: config.baseUrl,
      model: config.model,
      qqEnabled: config.qqEnabled,
      maxChars: config.maxChars,
      apiKeyMasked: this.mask(config.apiKeyEnc),
      configured: !!config.apiKeyEnc
    }
  }

  async saveVoiceConfig(input: VoiceConfigInput): Promise<VoiceConfigView> {
    const baseUrl = input.baseUrl.trim().replace(/\/+$/, '')
    if (!/^https?:\/\//i.test(baseUrl)) {
      throw new Error('请填写正确的语音服务 Base URL')
    }
    const model = input.model.trim()
    if (!model) throw new Error('请填写语音模型 ID')
    const maxChars = Math.round(input.maxChars)
    if (
      !Number.isFinite(maxChars) ||
      maxChars < VOICE_MAX_CHARS_MIN ||
      maxChars > VOICE_MAX_CHARS_MAX
    ) {
      throw new Error(
        `语音字数阈值需在 ${VOICE_MAX_CHARS_MIN}-${VOICE_MAX_CHARS_MAX} 之间`
      )
    }

    const apiKey = (input.apiKey ?? '').trim()
    let apiKeyEnc = this.config.voice.apiKeyEnc
    if (apiKey) {
      if (!this.safeStorage.isEncryptionAvailable()) {
        throw new Error('当前系统不支持安全存储，无法保存密钥')
      }
      apiKeyEnc = this.safeStorage.encryptString(apiKey).toString('base64')
    }

    this.config.voice = {
      enabled: input.enabled === true,
      baseUrl,
      model,
      apiKeyEnc,
      qqEnabled: input.qqEnabled !== false,
      maxChars
    }
    await this.persist()
    return this.getVoiceView()
  }

  async savePersonaVoice(
    personaId: string,
    input: PersonaVoice
  ): Promise<Persona> {
    if (!this.getPersona(personaId)) throw new Error('人格不存在')
    const voice = normalizePersonaVoice(input)

    if (isBuiltinPersonaId(personaId)) {
      if (voice) this.config.personaVoices[personaId] = voice
      else delete this.config.personaVoices[personaId]
    } else {
      const index = this.config.personas.findIndex(
        (persona) => persona.id === personaId
      )
      const persona = this.config.personas[index]
      if (voice) persona.voice = voice
      else delete persona.voice
    }

    await this.persist()
    return this.getPersona(personaId) as Persona
  }

  getAllPersonas(): Persona[] {
    const overrides = this.config.personaVoices
    return [...BUILTIN_PERSONAS, ...this.config.personas].map((persona) => {
      const voice = overrides[persona.id] ?? persona.voice
      return voice ? { ...persona, voice: { ...voice } } : { ...persona }
    })
  }

  getPersona(id: string | null | undefined): Persona | null {
    if (!id) return null
    return this.getAllPersonas().find((persona) => persona.id === id) ?? null
  }

  async savePersona(input: PersonaInput): Promise<Persona> {
    const clean = validatePersonaInput(input)

    if (isBuiltinPersonaId(clean.id)) {
      throw new Error('内置人格不可修改')
    }

    const existing = clean.id
      ? this.config.personas.find((persona) => persona.id === clean.id)
      : undefined

    if (clean.id && !existing) {
      throw new Error('人格不存在')
    }

    const persona: Persona = {
      id: existing?.id ?? randomUUID(),
      name: clean.name,
      description: clean.description,
      systemPrompt: clean.systemPrompt,
      builtin: false
    }
    const voice = clean.voice
    if (voice) persona.voice = { ...voice }

    if (existing) {
      this.config.personas[this.config.personas.indexOf(existing)] = persona
    } else {
      this.config.personas.push(persona)
    }

    await this.persist()
    return persona
  }

  async deletePersona(id: string): Promise<void> {
    if (isBuiltinPersonaId(id)) {
      throw new Error('内置人格不可删除')
    }
    this.config.personas = this.config.personas.filter(
      (persona) => persona.id !== id
    )
    if (this.config.qq.personaId === id) this.config.qq.personaId = null
    delete this.config.personaVoices[id]
    await this.persist()
  }

  async duplicatePersona(id: string): Promise<Persona> {
    const source = this.getPersona(id)
    if (!source) throw new Error('人格不存在')

    return this.savePersona({
      name: copyPersonaName(source.name),
      description: source.description,
      systemPrompt: source.systemPrompt,
      voice: source.voice ? { ...source.voice } : undefined
    })
  }

  private toView(profile: ModelProfile): ModelProfileView {
    const { apiKeyEnc, ...rest } = profile
    return { ...rest, apiKeyMasked: this.mask(apiKeyEnc) }
  }

  private toImageView(profile: ImageProfile): ImageProfileView {
    const { apiKeyEnc, ...rest } = profile
    return { ...rest, apiKeyMasked: this.mask(apiKeyEnc) }
  }

  private mask(encrypted?: string): string {
    if (!encrypted) return ''
    try {
      return maskApiKey(
        this.safeStorage.decryptString(Buffer.from(encrypted, 'base64'))
      )
    } catch {
      return '****'
    }
  }

  private async persist(): Promise<void> {
    await this.queue.run('config', () =>
      atomicWriteJson(this.file, this.config)
    )
  }
}
