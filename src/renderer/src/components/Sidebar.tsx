import { useEffect, useRef, useState } from 'react'
import type { ConversationSummary } from '@shared/types'

export interface SidebarProps {
  collapsed: boolean
  conversations: ConversationSummary[]
  currentId: string | null
  onCreate: () => void
  onSelect: (id: string) => void
  onRename: (id: string, title: string) => void
  onDelete: (id: string) => void
  diaryOpen: boolean
  onOpenDiary: () => void
  graphOpen: boolean
  onOpenGraph: () => void
  onOpenSettings: () => void
}

export default function Sidebar({
  collapsed,
  conversations,
  currentId,
  onCreate,
  onSelect,
  onRename,
  onDelete,
  diaryOpen,
  onOpenDiary,
  graphOpen,
  onOpenGraph,
  onOpenSettings
}: SidebarProps): JSX.Element {
  const [menuId, setMenuId] = useState<string | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (editingId) inputRef.current?.focus()
  }, [editingId])

  function startRename(conversation: ConversationSummary): void {
    setMenuId(null)
    setEditingId(conversation.id)
    setDraft(conversation.title)
  }

  function commitRename(id: string): void {
    const title = draft.trim()
    setEditingId(null)
    if (title) onRename(id, title)
  }

  function handleDelete(conversation: ConversationSummary): void {
    setMenuId(null)
    if (window.confirm(`删除会话「${conversation.title}」？此操作不可恢复。`)) {
      onDelete(conversation.id)
    }
  }

  return (
    <aside
      aria-label="会话列表"
      className="glass glass-veil glass-sheen relative z-10 flex shrink-0 flex-col overflow-hidden rounded-[26px] transition-[width] duration-150"
      style={{ width: collapsed ? 64 : 266 }}
    >
      <div className="flex h-12 items-center px-3">
        <button
          type="button"
          aria-label="新建对话"
          title="新建对话"
          onClick={onCreate}
          className="glass-field interactive flex h-9 w-full items-center justify-center gap-2 rounded-2xl text-sm font-semibold text-accent-deep"
        >
          <span aria-hidden="true">＋</span>
          {!collapsed && <span>新建对话</span>}
        </button>
      </div>

      <nav className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        <ul className="space-y-1">
          {conversations.map((conversation) => {
            const selected = conversation.id === currentId

            return (
              <li key={conversation.id} className="relative">
                {editingId === conversation.id ? (
                  <input
                    ref={inputRef}
                    aria-label="重命名会话"
                    value={draft}
                    onChange={(event) => setDraft(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') commitRename(conversation.id)
                      if (event.key === 'Escape') setEditingId(null)
                    }}
                    className="glass-sunken w-full rounded-lg px-2 py-1.5 text-sm outline-none"
                  />
                ) : (
                  <div className="flex items-center">
                    <button
                      type="button"
                      onClick={() => onSelect(conversation.id)}
                      aria-current={selected ? 'page' : undefined}
                      title={conversation.title}
                      className={`relative flex min-w-0 flex-1 items-center gap-2 rounded-xl px-2 py-1.5 text-left text-sm transition-colors duration-150 ${
                        selected
                          ? 'bg-[var(--surface-raised)] text-ink shadow-[var(--nm-out-xs)] before:absolute before:left-0 before:top-1/2 before:h-4 before:w-[3px] before:-translate-y-1/2 before:rounded before:bg-accent before:opacity-85'
                          : 'text-ink-secondary hover:bg-accent-soft hover:text-ink'
                      } ${collapsed ? 'justify-center' : ''}`}
                    >
                      <span
                        aria-hidden="true"
                        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[9px] bg-[linear-gradient(140deg,#f8ddc8,#ecc3a7)] text-xs font-bold text-[#8a4a2e] shadow-[var(--nm-out-xs)]"
                      >
                        {Array.from(conversation.title)[0] ?? '新'}
                      </span>
                      {!collapsed && <span className="truncate">{conversation.title}</span>}
                    </button>

                    {!collapsed && (
                      <button
                        type="button"
                        aria-label={`会话操作：${conversation.title}`}
                        onClick={() =>
                          setMenuId(menuId === conversation.id ? null : conversation.id)
                        }
                        className="ml-1 rounded px-1 text-ink-tertiary hover:text-ink"
                      >
                        <span aria-hidden="true">⋯</span>
                      </button>
                    )}
                  </div>
                )}

                {!collapsed && menuId === conversation.id && (
                  <div className="glass-strong absolute right-0 top-full z-10 mt-1 w-28 rounded-xl py-1">
                    <button
                      type="button"
                      onClick={() => startRename(conversation)}
                      className="block w-full px-3 py-1.5 text-left text-sm hover:bg-accent-soft"
                    >
                      重命名
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(conversation)}
                      className="block w-full px-3 py-1.5 text-left text-sm text-danger hover:bg-accent-soft"
                    >
                      删除
                    </button>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      </nav>

      <div className="mt-auto border-t border-line p-2">
        <button
          type="button"
          aria-label="打开记忆图谱"
          title="记忆图谱"
          aria-current={graphOpen ? 'page' : undefined}
          onClick={onOpenGraph}
          className={`interactive flex h-9 w-full items-center justify-center gap-2 rounded-xl text-sm hover:bg-accent-soft hover:text-ink ${
            graphOpen ? 'bg-accent-soft text-ink' : 'text-ink-secondary'
          }`}
        >
          <span aria-hidden="true">◈</span>
          {!collapsed && <span>记忆图谱</span>}
        </button>
        <button
          type="button"
          aria-label="打开日记"
          title="日记"
          aria-current={diaryOpen ? 'page' : undefined}
          onClick={onOpenDiary}
          className={`interactive flex h-9 w-full items-center justify-center gap-2 rounded-xl text-sm hover:bg-accent-soft hover:text-ink ${
            diaryOpen ? 'bg-accent-soft text-ink' : 'text-ink-secondary'
          }`}
        >
          <span aria-hidden="true">✎</span>
          {!collapsed && <span>日记</span>}
        </button>
        <button
          type="button"
          aria-label="打开设置"
          title="设置"
          onClick={onOpenSettings}
          className="interactive flex h-9 w-full items-center justify-center gap-2 rounded-xl text-sm text-ink-secondary hover:bg-accent-soft hover:text-ink"
        >
          <span aria-hidden="true">⚙</span>
          {!collapsed && <span>设置</span>}
        </button>
      </div>
    </aside>
  )
}
