export interface EmptyStateProps {
  hasProfile: boolean
  onPick: (prompt: string) => void
  onOpenSettings: () => void
}

const EXAMPLES = [
  '帮我写一份本周工作周报',
  '解释这段代码的作用',
  '把下面这段文字翻译成英文'
]

export default function EmptyState({
  hasProfile,
  onPick,
  onOpenSettings
}: EmptyStateProps): JSX.Element {
  return (
    <div className="animate-fade-in flex h-full flex-col items-center justify-center px-6 text-center">
      <div
        aria-hidden="true"
        className="glass glass-sheen mb-6 flex h-16 w-16 items-center justify-center rounded-[22px] text-2xl text-accent"
      >
        ✧
      </div>
      <p className="serif text-2xl">今天想聊点什么？</p>
      <p className="mt-2 text-sm text-ink-secondary">所有对话都保存在本机。</p>

      <div className="mt-8 grid w-full max-w-[560px] gap-2.5">
        {EXAMPLES.map((example, index) => (
          <button
            key={example}
            type="button"
            onClick={() => onPick(example)}
            style={{ animationDelay: `${index * 50}ms` }}
            className="glass-soft interactive animate-rise rounded-2xl px-4 py-2.5 text-left text-sm text-ink-secondary hover:text-ink"
          >
            {example}
          </button>
        ))}
      </div>

      {!hasProfile && (
        <button
          type="button"
          onClick={onOpenSettings}
          className="mt-6 text-sm text-accent underline"
        >
          先添加模型配置
        </button>
      )}
    </div>
  )
}
