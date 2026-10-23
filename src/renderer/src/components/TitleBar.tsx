const isMac =
  typeof navigator !== 'undefined' && /mac/i.test(navigator.userAgent)

/**
 * 自定义标题条：替代系统原生标题栏与菜单栏。
 * 整条为拖拽区，右侧预留窗口控制按钮（Windows titleBarOverlay）的空间。
 */
export default function TitleBar(): JSX.Element {
  return (
    <header
      aria-hidden="true"
      className={`titlebar relative z-20 flex h-10 shrink-0 items-center gap-2 px-4 ${
        isMac ? 'pl-[78px]' : 'pr-[150px]'
      }`}
    >
      <span className="titlebar-mark" />
      <span className="text-[10px] font-medium uppercase tracking-[0.22em] text-ink-tertiary">
        AI Chat
      </span>
      <span className="titlebar-rule" />
    </header>
  )
}
