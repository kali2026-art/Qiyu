import type { ModelProfileView } from '@shared/types'

export interface ChatHeaderProps {
  collapsed: boolean
  title: string
  profiles: ModelProfileView[]
  activeProfileId: string | null
  onToggleSidebar: () => void
  onChangeProfile: (id: string) => void
  onOpenSettings: () => void
}

export default function ChatHeader({
  collapsed,
  title,
  profiles,
  activeProfileId,
  onToggleSidebar,
  onChangeProfile,
  onOpenSettings
}: ChatHeaderProps): JSX.Element {
  return (
    <header className="flex h-12 shrink-0 items-center gap-3 border-b border-line px-4">
      <button
        type="button"
        aria-label={collapsed ? '展开侧栏' : '收起侧栏'}
        onClick={onToggleSidebar}
        className="rounded px-1 text-ink-secondary hover:text-ink"
      >
        <span aria-hidden="true">{collapsed ? '»' : '«'}</span>
      </button>

      <h1 className="serif min-w-0 flex-1 truncate text-base">{title}</h1>

      {profiles.length === 0 ? (
        <button
          type="button"
          onClick={onOpenSettings}
          className="rounded-md border border-line-strong px-2 py-1 text-xs text-ink-secondary hover:text-ink"
        >
          添加模型
        </button>
      ) : (
        <select
          aria-label="选择模型"
          value={activeProfileId ?? ''}
          onChange={(event) => onChangeProfile(event.target.value)}
          className="max-w-[220px] rounded-md border border-line-strong bg-elevated px-2 py-1 text-xs"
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
