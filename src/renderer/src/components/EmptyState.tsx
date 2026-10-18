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
    <div className="flex h-full flex-col items-center justify-center px-6 text-center">
      <p className="serif text-2xl">今天想聊点什么？</p>
      <p className="mt-2 text-sm text-ink-secondary">所有对话都保存在本机。</p>

      <div className="mt-8 grid w-full max-w-[560px] gap-2">
        {EXAMPLES.map((example) => (
          <button
            key={example}
            type="button"
            onClick={() => onPick(example)}
            className="rounded-md border border-line bg-elevated px-4 py-2 text-left text-sm text-ink-secondary hover:border-line-strong hover:text-ink"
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
