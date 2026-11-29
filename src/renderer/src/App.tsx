import { useEffect, useRef } from 'react'
import {
  DEFAULT_QQ_CONFIG,
  DEFAULT_STICKER_CAPTION_CONFIG,
  DEFAULT_VOICE_CONFIG,
  DEFAULT_WALLPAPER_SETTINGS
} from '@shared/types'
import type { StickerCaptionConfigView, VoiceConfigView } from '@shared/types'
import AmbientBackground from './components/AmbientBackground'
import ChatHeader from './components/ChatHeader'
import Composer from './components/Composer'
import DiaryView from './components/DiaryView'
import EmptyState from './components/EmptyState'
import MemoryDrawer from './components/MemoryDrawer'
import MessageList from './components/MessageList'
import SettingsDialog from './components/SettingsDialog'
import Sidebar from './components/Sidebar'
import TitleBar from './components/TitleBar'
import MemoryGraphView from './components/graph/MemoryGraphView'
import {
  effectiveWallpaperSelection,
  resolveWallpaper
} from './lib/wallpaper'
import { useChatStore } from './stores/chatStore'

const FALLBACK_CAPTION_VIEW: StickerCaptionConfigView = {
  enabled: DEFAULT_STICKER_CAPTION_CONFIG.enabled,
  baseUrl: DEFAULT_STICKER_CAPTION_CONFIG.baseUrl,
  model: DEFAULT_STICKER_CAPTION_CONFIG.model,
  apiKeyMasked: '',
  configured: false
}

const FALLBACK_VOICE_VIEW: VoiceConfigView = {
  enabled: DEFAULT_VOICE_CONFIG.enabled,
  baseUrl: DEFAULT_VOICE_CONFIG.baseUrl,
  model: DEFAULT_VOICE_CONFIG.model,
  qqEnabled: DEFAULT_VOICE_CONFIG.qqEnabled,
  maxChars: DEFAULT_VOICE_CONFIG.maxChars,
  apiKeyMasked: '',
  configured: false
}

export default function App(): JSX.Element {
  const store = useChatStore()

  useEffect(() => {
    if (!window.api) return
    void store.init()
  }, [store.init])

  const current = store.current
  const profiles = store.config?.profiles ?? []
  const wallpaperSettings =
    store.config?.wallpaper.settings ?? DEFAULT_WALLPAPER_SETTINGS
  const wallpaperSelection = effectiveWallpaperSelection(current, store.config)
  const wallpaper = resolveWallpaper(
    wallpaperSelection,
    store.config?.wallpaper.assets ?? []
  )
  const wallpaperKey = wallpaperSelection
    ? `${wallpaperSelection.source}:${wallpaperSelection.ref}`
    : ''

  useEffect(() => {
    void window.api?.tintTitleBar(wallpaperSelection)
  }, [wallpaperKey, wallpaperSettings.scrim])
  const memoryButtonRef = useRef<HTMLButtonElement | null>(null)
  const personas = [...store.builtinPersonas, ...(store.config?.personas ?? [])]
  const memoryPersonaName =
    personas.find((persona) => persona.id === current?.personaId)?.name ?? null

  const busy =
    Object.keys(store.streams).length > 0 ||
    Object.keys(store.imageProgress).length > 0
  const streaming = Boolean(
    current && (store.streams[current.id] || store.imageProgress[current.id])
  )
  const canSend =
    store.imageMode === 'image'
      ? Boolean(store.activeImageProfile)
      : Boolean(store.activeProfile)
  // 对话可能单独指定模型，图片开关以当前对话实际使用的配置为准
  const conversationProfile =
    (current
      ? profiles.find((profile) => profile.id === current.profileId)
      : null) ?? store.activeProfile

  if (!window.api) {
    return (
      <div className="flex h-screen items-center justify-center p-8 text-center text-sm text-ink-secondary">
        当前页面没有连接到桌面进程，无法读写配置。请通过 npm run dev 或安装后的 AI Chat
        桌面应用打开，而不要用浏览器直接访问页面。
      </div>
    )
  }

  return (
    <div
      className="relative flex h-screen flex-col overflow-hidden text-ink"
      style={{ ['--panel-alpha' as string]: wallpaper ? '0.92' : '1' }}
    >
      <AmbientBackground wallpaper={wallpaper} settings={wallpaperSettings} />
      <TitleBar />
      <div className="relative z-10 flex min-h-0 flex-1 gap-2.5 p-2.5 pt-1">
        <Sidebar
          collapsed={store.sidebarCollapsed}
          conversations={store.conversations}
          currentId={current?.id ?? null}
          onCreate={() => void store.createConversation()}
          onSelect={(id) => void store.selectConversation(id)}
          onRename={(id, value) => void store.renameConversation(id, value)}
          onDelete={(id) => void store.deleteConversation(id)}
          diaryOpen={store.diaryOpen}
          onOpenDiary={store.openDiary}
          graphOpen={store.graphOpen}
          onOpenGraph={store.openGraph}
          onOpenSettings={store.openSettings}
        />

        <div className="glass glass-veil glass-sheen relative z-10 flex min-w-0 flex-1 flex-col overflow-hidden rounded-[30px]">
          {store.graphOpen ? (
            <MemoryGraphView onClose={store.closeGraph} />
          ) : store.diaryOpen ? (
            <DiaryView
              personas={personas}
              personaId={store.diaryPersonaId}
              entries={store.diaries}
              loading={store.diaryLoading}
              error={store.diaryError}
              onClose={store.closeDiary}
              onChangePersona={(id) => void store.setDiaryPersona(id)}
              onGenerate={store.generateDiary}
              onSave={store.updateDiary}
              onDelete={store.deleteDiary}
            />
          ) : (
            <>
              <ChatHeader
                collapsed={store.sidebarCollapsed}
                title={current?.title ?? '新对话'}
                profiles={profiles}
                activeProfileId={current?.profileId ?? store.activeProfile?.id ?? null}
                personas={personas}
                currentPersonaId={current?.personaId ?? null}
                onToggleSidebar={() => void store.toggleSidebar()}
                onChangeProfile={(id) => void store.setProfile(id)}
                onChangePersona={(id) => void store.setPersona(id)}
                onOpenSettings={store.openSettings}
                onOpenAppearance={store.openAppearanceSettings}
                wallpapers={store.config?.wallpaper.assets ?? []}
                wallpaperSelection={wallpaperSelection}
                hasConversation={Boolean(current)}
                onApplyWallpaper={async (selection) => {
                  if (current) await store.applyConversationWallpaper(selection)
                  else await store.setDefaultWallpaper(selection)
                }}
                memoryCount={store.memory?.items.length ?? 0}
                memoryDisabled={!current}
                onOpenMemory={store.openMemory}
                memoryButtonRef={memoryButtonRef}
              />

              <main aria-label="消息区" className="min-h-0 flex-1">
                {current && current.messages.length > 0 ? (
                  <MessageList
                    messages={current.messages}
                    streamingMessageId={store.streams[current.id]?.messageId ?? null}
                    onRegenerate={store.regenerate}
                    onEditAndResend={store.editAndResend}
                    onSaveMemory={store.saveMemoryFromMessage}
                  />
                ) : (
                  <EmptyState
                    hasProfile={Boolean(store.activeProfile)}
                    onPick={store.setDraft}
                    onOpenSettings={store.openSettings}
                  />
                )}
              </main>

              <Composer
                value={store.draft}
                disabled={!canSend}
                busy={busy}
                streaming={streaming}
                mode={store.imageMode}
                imageProfileName={store.activeImageProfile?.name ?? null}
                stickers={store.stickers}
                conversationId={store.current?.id}
                images={store.draftImages}
                imagesEnabled={Boolean(conversationProfile?.vision)}
                onChange={store.setDraft}
                onSend={() => void store.sendMessage(store.draft)}
                onStop={() => void store.stopGenerating()}
                onSendSticker={(sticker) => void store.sendSticker(sticker)}
                onPickImages={() => void store.pickDraftImages()}
                onRemoveImage={store.removeDraftImage}
                onModeChange={store.setImageMode}
                onOpenSettings={store.openSettings}
              />
            </>
          )}
        </div>
      </div>

      <MemoryDrawer
        open={store.memoryOpen}
        personaName={memoryPersonaName}
        memory={store.memory}
        error={store.memoryError}
        onClose={() => {
          store.closeMemory()
          memoryButtonRef.current?.focus()
        }}
        onAdd={store.addMemory}
        onUpdate={store.updateMemory}
        onDelete={store.deleteMemory}
        onClear={store.clearMemory}
        onExport={store.exportArchive}
        onRebuild={store.rebuildIndex}
      />

      {store.settingsOpen && (
        <SettingsDialog
          profiles={profiles}
          activeProfileId={store.activeProfile?.id ?? null}
          onSave={store.saveProfile}
          onDelete={store.deleteProfile}
          onSetDefault={store.setDefaultProfile}
          onTestConnection={store.testConnection}
          imageProfiles={store.config?.imageProfiles ?? []}
          activeImageProfileId={store.activeImageProfile?.id ?? null}
          onSaveImageProfile={store.saveImageProfile}
          onDeleteImageProfile={store.deleteImageProfile}
          onSetDefaultImageProfile={store.setActiveImageProfile}
          onTestImageConnection={store.testImageConnection}
          onListComfyCheckpoints={store.listComfyCheckpoints}
          personas={personas}
          onSavePersona={store.savePersona}
          onDeletePersona={store.deletePersona}
          onDuplicatePersona={store.duplicatePersona}
          onSavePersonaVoice={store.savePersonaVoice}
          voiceConfig={store.config?.voice ?? FALLBACK_VOICE_VIEW}
          onSaveVoiceConfig={store.saveVoiceConfig}
          onTestVoice={store.testVoice}
          onPreviewVoice={store.previewVoice}
          stickers={store.stickers}
          stickerCaption={store.config?.stickerCaption ?? FALLBACK_CAPTION_VIEW}
          stickerCaptionProgress={store.captionProgress}
          onImportStickers={store.importStickers}
          onImportStickersFolder={store.importStickerFolder}
          onRenameSticker={store.renameSticker}
          onDeleteSticker={store.deleteSticker}
          onCaptionSticker={store.captionSticker}
          onCaptionAllStickers={store.captionAllStickers}
          onUpdateStickerCaption={store.updateStickerCaption}
          onSaveStickerCaptionConfig={store.saveStickerCaptionConfig}
          onTestStickerCaption={store.testStickerCaptionConnection}
          wallpaperAssets={store.config?.wallpaper.assets ?? []}
          wallpaperSettings={wallpaperSettings}
          wallpaperDefault={store.config?.wallpaper.defaultSelection ?? null}
          wallpaperConversation={current?.wallpaper ?? null}
          wallpaperUsage={store.wallpaperUsage}
          hasConversation={Boolean(current)}
          onImportWallpapers={store.importWallpapers}
          onRenameWallpaper={store.renameWallpaper}
          onDeleteWallpaper={store.deleteWallpaper}
          onApplyConversationWallpaper={store.applyConversationWallpaper}
          onSetDefaultWallpaper={store.setDefaultWallpaper}
          onChangeWallpaperSettings={store.changeWallpaperSettings}
          onResetWallpaperSettings={store.resetWallpaperSettings}
          qqConfig={store.config?.qq ?? DEFAULT_QQ_CONFIG}
          qqStatus={store.qqStatus}
          onSaveQqConfig={store.saveQqConfig}
          initialTab={store.settingsTab}
          onClose={store.closeSettings}
        />
      )}
    </div>
  )
}
