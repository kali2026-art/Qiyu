import { useEffect } from 'react'
import ChatHeader from './components/ChatHeader'
import EmptyState from './components/EmptyState'
import Sidebar from './components/Sidebar'
import { useChatStore } from './stores/chatStore'

export default function App(): JSX.Element {
  const store = useChatStore()

  useEffect(() => {
    void store.init()
  }, [store.init])

  const current = store.current
  const profiles = store.config?.profiles ?? []

  return (
    <div className="flex h-screen overflow-hidden bg-bg text-ink">
      <Sidebar
        collapsed={store.sidebarCollapsed}
        conversations={store.conversations}
        currentId={current?.id ?? null}
        onCreate={() => void store.createConversation()}
        onSelect={(id) => void store.selectConversation(id)}
        onRename={(id, value) => void store.renameConversation(id, value)}
        onDelete={(id) => void store.deleteConversation(id)}
        onOpenSettings={store.openSettings}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <ChatHeader
          collapsed={store.sidebarCollapsed}
          title={current?.title ?? '新对话'}
          profiles={profiles}
          activeProfileId={current?.profileId ?? store.activeProfile?.id ?? null}
          onToggleSidebar={() => void store.toggleSidebar()}
          onChangeProfile={(id) => void store.setProfile(id)}
          onOpenSettings={store.openSettings}
        />

        <main aria-label="消息区" className="min-h-0 flex-1 overflow-y-auto">
          {current && current.messages.length > 0 ? (
            <div className="mx-auto max-w-[760px] px-6 py-6 text-sm text-ink-secondary">
              已载入 {current.messages.length} 条消息
            </div>
          ) : (
            <EmptyState
              hasProfile={Boolean(store.activeProfile)}
              onPick={store.setDraft}
              onOpenSettings={store.openSettings}
            />
          )}
        </main>

        <div className="border-t border-line px-6 py-3 text-sm text-ink-tertiary">
          输入区加载中…
        </div>
      </div>

      {store.settingsOpen && (
        <div
          role="dialog"
          aria-label="设置"
          className="fixed inset-0 z-20 flex items-center justify-center bg-black/20"
        >
          <div className="w-[520px] rounded-lg border border-line bg-elevated p-6 shadow-lg">
            <h2 className="serif text-lg">设置</h2>
            <p className="mt-2 text-sm text-ink-secondary">设置面板加载中…</p>
            <div className="mt-6 flex justify-end">
              <button
                type="button"
                onClick={store.closeSettings}
                className="rounded-md border border-line-strong px-3 py-1.5 text-sm"
              >
                关闭
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
