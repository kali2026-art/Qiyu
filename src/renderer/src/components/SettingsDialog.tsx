import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import type {
  ImageProfileInput,
  ImageProfileView,
  ModelProfileInput,
  ModelProfileView,
  Persona,
  PersonaInput,
  PersonaVoice,
  QqConfig,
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
import type { SettingsTab } from '../stores/chatStore'
import AppearanceTab from './settings/AppearanceTab'
import ImageTab from './settings/ImageTab'
import ModelsTab from './settings/ModelsTab'
import PersonasTab from './settings/PersonasTab'
import QqTab from './settings/QqTab'
import StickersTab from './settings/StickersTab'
import VoiceTab from './settings/VoiceTab'

export interface SettingsDialogProps {
  profiles: ModelProfileView[]
  activeProfileId: string | null
  onSave: (input: ModelProfileInput) => Promise<ModelProfileView>
  onDelete: (id: string) => Promise<void>
  onSetDefault: (id: string) => Promise<void>
  onTestConnection: (
    input: ModelProfileInput
  ) => Promise<{ ok: boolean; message: string }>

  imageProfiles: ImageProfileView[]
  activeImageProfileId: string | null
  onSaveImageProfile: (input: ImageProfileInput) => Promise<ImageProfileView>
  onDeleteImageProfile: (id: string) => Promise<void>
  onSetDefaultImageProfile: (id: string) => Promise<void>
  onTestImageConnection: (
    input: ImageProfileInput
  ) => Promise<{ ok: boolean; message: string }>
  onListComfyCheckpoints: (
    input: ImageProfileInput
  ) => Promise<{ ok: boolean; checkpoints: string[]; message?: string }>

  personas: Persona[]
  onSavePersona: (input: PersonaInput) => Promise<Persona>
  onDeletePersona: (id: string) => Promise<void>
  onDuplicatePersona: (id: string) => Promise<Persona>
  onSavePersonaVoice: (personaId: string, input: PersonaVoice) => Promise<Persona>

  voiceConfig: VoiceConfigView
  onSaveVoiceConfig: (input: VoiceConfigInput) => Promise<VoiceConfigView>
  onTestVoice: (
    input?: VoiceConfigInput
  ) => Promise<{ ok: boolean; message: string; sampleUrl?: string }>
  onPreviewVoice: (
    input: PersonaVoice
  ) => Promise<{ ok: boolean; message: string; sampleUrl?: string }>

  stickers: Sticker[]
  stickerCaption: StickerCaptionConfigView
  stickerCaptionProgress: StickerCaptionProgress | null
  onImportStickers: () => Promise<StickerImportResult>
  onImportStickersFolder: () => Promise<StickerImportResult>
  onRenameSticker: (id: string, name: string) => Promise<Sticker>
  onDeleteSticker: (id: string) => Promise<void>
  onCaptionSticker: (id: string) => Promise<Sticker>
  onCaptionAllStickers: (force?: boolean) => Promise<StickerCaptionBatchResult>
  onUpdateStickerCaption: (
    id: string,
    input: StickerCaptionInput
  ) => Promise<Sticker>
  onSaveStickerCaptionConfig: (
    input: StickerCaptionConfigInput
  ) => Promise<StickerCaptionConfigView>
  onTestStickerCaption: (
    input?: StickerCaptionConfigInput
  ) => Promise<{ ok: boolean; message: string }>

  wallpaperAssets: WallpaperAsset[]
  wallpaperSettings: WallpaperSettings
  wallpaperDefault: WallpaperSelection | null
  wallpaperConversation: WallpaperSelection | null
  wallpaperUsage: Record<string, number>
  hasConversation: boolean
  onImportWallpapers: () => Promise<WallpaperImportResult>
  onRenameWallpaper: (id: string, name: string) => Promise<WallpaperAsset>
  onDeleteWallpaper: (id: string) => Promise<void>
  onApplyConversationWallpaper: (
    selection: WallpaperSelection | null
  ) => Promise<void>
  onSetDefaultWallpaper: (selection: WallpaperSelection | null) => Promise<void>
  onChangeWallpaperSettings: (patch: Partial<WallpaperSettings>) => void
  onResetWallpaperSettings: () => void

  qqConfig: QqConfig
  qqStatus: QqStatus
  onSaveQqConfig: (input: QqConfigInput) => Promise<QqStatus>

  initialTab: SettingsTab
  onClose: () => void
}

type TabId = SettingsTab

const TABS: { id: TabId; label: string }[] = [
  { id: 'models', label: '对话模型' },
  { id: 'image', label: '生图服务' },
  { id: 'personas', label: '预设人格' },
  { id: 'stickers', label: '表情包' },
  { id: 'voice', label: '语音朗读' },
  { id: 'appearance', label: '外观壁纸' },
  { id: 'qq', label: 'QQ 接入' }
]

export default function SettingsDialog({
  profiles,
  activeProfileId,
  onSave,
  onDelete,
  onSetDefault,
  onTestConnection,
  imageProfiles,
  activeImageProfileId,
  onSaveImageProfile,
  onDeleteImageProfile,
  onSetDefaultImageProfile,
  onTestImageConnection,
  onListComfyCheckpoints,
  personas,
  onSavePersona,
  onDeletePersona,
  onDuplicatePersona,
  onSavePersonaVoice,
  voiceConfig,
  onSaveVoiceConfig,
  onTestVoice,
  onPreviewVoice,
  stickers,
  stickerCaption,
  stickerCaptionProgress,
  onImportStickers,
  onImportStickersFolder,
  onRenameSticker,
  onDeleteSticker,
  onCaptionSticker,
  onCaptionAllStickers,
  onUpdateStickerCaption,
  onSaveStickerCaptionConfig,
  onTestStickerCaption,
  wallpaperAssets,
  wallpaperSettings,
  wallpaperDefault,
  wallpaperConversation,
  wallpaperUsage,
  hasConversation,
  onImportWallpapers,
  onRenameWallpaper,
  onDeleteWallpaper,
  onApplyConversationWallpaper,
  onSetDefaultWallpaper,
  onChangeWallpaperSettings,
  onResetWallpaperSettings,
  qqConfig,
  qqStatus,
  onSaveQqConfig,
  initialTab,
  onClose
}: SettingsDialogProps): JSX.Element {
  const [activeTab, setActiveTab] = useState<TabId>(initialTab)
  const dialogRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const first = dialogRef.current?.querySelector<HTMLElement>(
      'button, input, select, textarea'
    )
    first?.focus()
  }, [])

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key === 'Escape') {
      event.stopPropagation()
      onClose()
      return
    }
    if (event.key !== 'Tab') return

    const nodes = dialogRef.current?.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )
    if (!nodes || nodes.length === 0) return

    const list = Array.from(nodes)
    const first = list[0]
    const last = list[list.length - 1]

    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  }

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label="设置"
      onKeyDown={handleKeyDown}
      className="fixed inset-0 z-20 flex animate-fade-in items-center justify-center bg-[rgba(74,58,44,0.20)] backdrop-blur-[3px]"
    >
      <div className="glass-strong animate-pop-in flex h-[560px] w-[860px] flex-col rounded-[26px]">
        <header className="flex items-center justify-between border-b border-line px-5 py-3">
          <h2 className="serif text-lg">设置</h2>
          <button
            type="button"
            aria-label="关闭设置"
            onClick={onClose}
            className="interactive rounded-lg px-2 py-0.5 text-lg leading-none text-ink-secondary hover:bg-accent-soft hover:text-ink"
          >
            ×
          </button>
        </header>

        <div
          role="tablist"
          aria-label="设置分类"
          className="flex shrink-0 gap-[5px] px-4 pt-3"
        >
          {TABS.map((tab) => (
            <button
              key={tab.id}
              role="tab"
              type="button"
              aria-selected={activeTab === tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`interactive rounded-[11px] px-3.5 py-2 text-xs font-semibold ${
                activeTab === tab.id
                  ? 'bg-[var(--surface-raised)] text-accent-deep shadow-[var(--nm-out-xs)]'
                  : 'text-ink-tertiary hover:text-ink-secondary'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {activeTab === 'models' && (
          <ModelsTab
            profiles={profiles}
            activeProfileId={activeProfileId}
            onSave={onSave}
            onDelete={onDelete}
            onSetDefault={onSetDefault}
            onTestConnection={onTestConnection}
          />
        )}

        {activeTab === 'image' && (
          <ImageTab
            profiles={imageProfiles}
            activeProfileId={activeImageProfileId}
            onSave={onSaveImageProfile}
            onDelete={onDeleteImageProfile}
            onSetDefault={onSetDefaultImageProfile}
            onTestConnection={onTestImageConnection}
            onListCheckpoints={onListComfyCheckpoints}
          />
        )}

        {activeTab === 'personas' && (
          <PersonasTab
            personas={personas}
            onSave={onSavePersona}
            onDelete={onDeletePersona}
            onDuplicate={onDuplicatePersona}
            onSaveVoice={onSavePersonaVoice}
            onPreviewVoice={onPreviewVoice}
            voiceModel={voiceConfig.model}
            voiceReady={voiceConfig.enabled && voiceConfig.configured}
          />
        )}

        {activeTab === 'stickers' && (
          <StickersTab
            stickers={stickers}
            captionConfig={stickerCaption}
            captionProgress={stickerCaptionProgress}
            onImport={onImportStickers}
            onImportFolder={onImportStickersFolder}
            onRename={onRenameSticker}
            onDelete={onDeleteSticker}
            onCaption={onCaptionSticker}
            onCaptionAll={onCaptionAllStickers}
            onUpdateCaption={onUpdateStickerCaption}
            onSaveCaptionConfig={onSaveStickerCaptionConfig}
            onTestCaption={onTestStickerCaption}
          />
        )}

        {activeTab === 'voice' && (
          <VoiceTab
            config={voiceConfig}
            onSave={onSaveVoiceConfig}
            onTest={onTestVoice}
          />
        )}

        {activeTab === 'appearance' && (
          <AppearanceTab
            assets={wallpaperAssets}
            settings={wallpaperSettings}
            defaultSelection={wallpaperDefault}
            conversationSelection={wallpaperConversation}
            usage={wallpaperUsage}
            hasConversation={hasConversation}
            onImport={onImportWallpapers}
            onRename={onRenameWallpaper}
            onDelete={onDeleteWallpaper}
            onApplyToConversation={onApplyConversationWallpaper}
            onSetDefault={onSetDefaultWallpaper}
            onChangeSettings={onChangeWallpaperSettings}
            onResetSettings={onResetWallpaperSettings}
          />
        )}

        {activeTab === 'qq' && (
          <QqTab
            config={qqConfig}
            status={qqStatus}
            personas={personas}
            onSave={onSaveQqConfig}
          />
        )}
      </div>
    </div>
  )
}
