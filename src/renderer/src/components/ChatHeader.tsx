import type { Ref } from 'react'
import type { ModelProfileView, Persona, WallpaperAsset, WallpaperSelection } from '@shared/types'
import GlassSelect from './GlassSelect'
import WallpaperMenu from './WallpaperMenu'

export interface ChatHeaderProps {
  collapsed: boolean
  title: string
  profiles: ModelProfileView[]
  activeProfileId: string | null
  personas: Persona[]
  currentPersonaId: string | null
  onToggleSidebar: () => void
  onChangeProfile: (id: string) => void
  onChangePersona: (id: string | null) => void
  onOpenSettings: () => void
  onOpenAppearance: () => void
  wallpapers: WallpaperAsset[]
  wallpaperSelection: WallpaperSelection | null
  hasConversation: boolean
  onApplyWallpaper: (selection: WallpaperSelection | null) => Promise<void>
  memoryCount: number
  memoryDisabled: boolean
  onOpenMemory: () => void
  memoryButtonRef?: Ref<HTMLButtonElement>
}

export default function ChatHeader({
  collapsed,
  title,
  profiles,
  activeProfileId,
  personas,
  currentPersonaId,
  onToggleSidebar,
  onChangeProfile,
  onChangePersona,
  onOpenSettings,
  onOpenAppearance,
  wallpapers,
  wallpaperSelection,
  hasConversation,
  onApplyWallpaper,
  memoryCount,
  memoryDisabled,
  onOpenMemory,
  memoryButtonRef
}: ChatHeaderProps): JSX.Element {
  const personaMissing =
    !!currentPersonaId &&
    !personas.some((persona) => persona.id === currentPersonaId)

  return (
    <header className="flex h-[58px] shrink-0 items-center gap-3 border-b border-line px-4">
      <button
        type="button"
        aria-label={collapsed ? '展开侧栏' : '收起侧栏'}
        onClick={onToggleSidebar}
        className="interactive grid h-8 w-8 shrink-0 place-items-center rounded-[11px] bg-[var(--surface)] text-ink-secondary shadow-[var(--nm-out-xs)] hover:text-accent-deep"
      >
        <span aria-hidden="true">{collapsed ? '»' : '«'}</span>
      </button>

      <h1 className="serif min-w-0 flex-1 truncate text-base">{title}</h1>

      <GlassSelect
        ariaLabel="选择人格"
        value={currentPersonaId ?? ''}
        onChange={(value) => onChangePersona(value || null)}
        className="max-w-[160px] shrink-0"
        options={[
          { value: '', label: '不使用人格' },
          ...(personaMissing && currentPersonaId
            ? [{ value: currentPersonaId, label: '人格已删除' }]
            : []),
          ...personas.map((persona) => ({
            value: persona.id,
            label: persona.name,
            group: persona.builtin ? '内置' : '我的'
          }))
        ]}
      />

      <button
        ref={memoryButtonRef}
        type="button"
        aria-label="打开记忆"
        onClick={onOpenMemory}
        disabled={memoryDisabled}
        className="glass-field interactive rounded-[11px] px-2.5 py-1 text-xs text-ink-secondary hover:text-ink disabled:opacity-40"
      >
        记忆 {memoryCount}
      </button>

      <WallpaperMenu
        assets={wallpapers}
        selection={wallpaperSelection}
        hasConversation={hasConversation}
        onApply={onApplyWallpaper}
        onOpenAppearance={onOpenAppearance}
      />

      {profiles.length === 0 ? (
        <button
          type="button"
          onClick={onOpenSettings}
          className="glass-field interactive rounded-[11px] px-2.5 py-1 text-xs text-ink-secondary hover:text-ink"
        >
          添加模型
        </button>
      ) : (
        <GlassSelect
          ariaLabel="选择模型"
          value={activeProfileId ?? ''}
          onChange={onChangeProfile}
          className="max-w-[200px] shrink-0"
          options={profiles.map((profile) => ({
            value: profile.id,
            label: profile.name
          }))}
        />
      )}
    </header>
  )
}
