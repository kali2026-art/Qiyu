import { useEffect, useRef, type KeyboardEvent } from 'react'

export interface ComposerProps {
  value: string
  disabled: boolean
  streaming: boolean
  onChange: (value: string) => void
  onSend: () => void
  onStop: () => void
}

const LINE_HEIGHT = 28
const MAX_ROWS = 6
const MAX_HEIGHT = LINE_HEIGHT * MAX_ROWS

export default function Composer({
  value,
  disabled,
  streaming,
  onChange,
  onSend,
  onStop
}: ComposerProps): JSX.Element {
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    const element = textareaRef.current
    if (!element) return

    element.style.height = 'auto'
    const height = Math.min(element.scrollHeight || LINE_HEIGHT, MAX_HEIGHT)
    element.style.height = `${height}px`
    element.style.overflowY = element.scrollHeight > MAX_HEIGHT ? 'auto' : 'hidden'
  }, [value])

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>): void {
    if (event.key !== 'Enter' || event.shiftKey) return
    // 输入法组词期间的 Enter 只用于确认候选词
    if (event.nativeEvent.isComposing || event.keyCode === 229) return

    event.preventDefault()
    if (disabled || streaming || !value.trim()) return
    onSend()
  }

  return (
    <div className="border-t border-line px-6 py-3">
      <div className="mx-auto flex max-w-[760px] items-end gap-2 rounded-lg border border-line-strong bg-elevated px-3 py-2">
        <textarea
          ref={textareaRef}
          aria-label="消息输入"
          rows={1}
          value={value}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={
            disabled ? '先添加模型配置' : '输入消息，Enter 发送，Shift+Enter 换行'
          }
          className="max-h-[168px] flex-1 resize-none bg-transparent text-sm leading-7 outline-none placeholder:text-ink-tertiary disabled:cursor-not-allowed"
        />

        {streaming ? (
          <button
            type="button"
            onClick={onStop}
            aria-label="停止生成"
            className="shrink-0 rounded-md border border-line-strong px-3 py-1 text-xs text-ink-secondary hover:text-ink"
          >
            停止
          </button>
        ) : (
          <button
            type="button"
            onClick={onSend}
            disabled={disabled || !value.trim()}
            aria-label="发送"
            className="shrink-0 rounded-md bg-accent px-3 py-1 text-xs text-white disabled:cursor-not-allowed disabled:opacity-40"
          >
            发送
          </button>
        )}
      </div>
    </div>
  )
}
