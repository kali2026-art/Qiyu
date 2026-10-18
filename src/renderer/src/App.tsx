import { useEffect } from 'react'
import ChatHeader from './components/ChatHeader'
import Composer from './components/Composer'
import EmptyState from './components/EmptyState'
import MessageList from './components/MessageList'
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

        <main aria-label="消息区" className="min-h-0 flex-1">
          {current && current.messages.length > 0 ? (
            <MessageList
              messages={current.messages}
              streamingMessageId={store.streams[current.id]?.messageId ?? null}
              onRegenerate={(id) => void store.regenerate(id)}
              onEditAndResend={(id, content) => void store.editAndResend(id, content)}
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
          disabled={!store.activeProfile}
          streaming={Boolean(current && store.streams[current.id])}
          onChange={store.setDraft}
          onSend={() => void store.sendMessage(store.draft)}
          onStop={() => void store.stopGenerating()}
        />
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
