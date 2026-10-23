import type { Ref } from 'react'
import type { ModelProfileView, Persona } from '@shared/types'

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
  memoryCount,
  memoryDisabled,
  onOpenMemory,
  memoryButtonRef
}: ChatHeaderProps): JSX.Element {
  const personaMissing =
    !!currentPersonaId &&
    !personas.some((persona) => persona.id === currentPersonaId)

  return (
    <header className="flex h-12 shrink-0 items-center gap-3 border-b border-line bg-gradient-to-b from-white/35 to-transparent px-4">
      <button
        type="button"
        aria-label={collapsed ? '展开侧栏' : '收起侧栏'}
        onClick={onToggleSidebar}
        className="interactive rounded-lg px-1.5 py-0.5 text-ink-secondary hover:bg-accent-soft hover:text-ink"
      >
        <span aria-hidden="true">{collapsed ? '»' : '«'}</span>
      </button>

      <h1 className="serif min-w-0 flex-1 truncate text-base">{title}</h1>

      <select
        aria-label="选择人格"
        value={currentPersonaId ?? ''}
        onChange={(event) => onChangePersona(event.target.value || null)}
        className="glass-field max-w-[160px] rounded-lg px-2 py-1 text-xs"
      >
        <option value="">不使用人格</option>
        {personaMissing && <option value={currentPersonaId}>人格已删除</option>}
        <optgroup label="内置">
          {personas
            .filter((persona) => persona.builtin)
            .map((persona) => (
              <option key={persona.id} value={persona.id}>
                {persona.name}
              </option>
            ))}
        </optgroup>
        {personas.some((persona) => !persona.builtin) && (
          <optgroup label="我的">
            {personas
              .filter((persona) => !persona.builtin)
              .map((persona) => (
                <option key={persona.id} value={persona.id}>
                  {persona.name}
                </option>
              ))}
          </optgroup>
        )}
      </select>

      <button
        ref={memoryButtonRef}
        type="button"
        aria-label="打开记忆"
        onClick={onOpenMemory}
        disabled={memoryDisabled}
        className="glass-field interactive rounded-lg px-2 py-1 text-xs text-ink-secondary hover:text-ink disabled:opacity-40"
      >
        记忆 {memoryCount}
      </button>

      {profiles.length === 0 ? (
        <button
          type="button"
          onClick={onOpenSettings}
          className="glass-field interactive rounded-lg px-2 py-1 text-xs text-ink-secondary hover:text-ink"
        >
          添加模型
        </button>
      ) : (
        <select
          aria-label="选择模型"
          value={activeProfileId ?? ''}
          onChange={(event) => onChangeProfile(event.target.value)}
          className="glass-field max-w-[200px] rounded-lg px-2 py-1 text-xs"
        >
          {profiles.map((profile) => (
            <option key={profile.id} value={profile.id}>
              {profile.name}
            </option>
          ))}
        </select>
      )}
    </header>
  )
}
