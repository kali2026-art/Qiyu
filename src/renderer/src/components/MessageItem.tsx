import type { ChatMessage } from '@shared/types'
import Markdown from './Markdown'

export interface MessageItemProps {
  message: ChatMessage
  streaming: boolean
}

export default function MessageItem({ message, streaming }: MessageItemProps): JSX.Element {
  if (message.role === 'user') {
    return (
      <article data-role="user" aria-label="我的消息" className="flex justify-end">
        <div className="max-w-[80%] whitespace-pre-wrap break-words rounded-lg bg-accent-soft px-3.5 py-2 text-sm leading-7">
          {message.content}
        </div>
      </article>
    )
  }

  return (
    <article data-role="assistant" aria-label="助手消息" className="serif text-sm leading-7">
      <Markdown content={message.content} />

      {streaming && (
        <span data-testid="stream-cursor" aria-hidden="true" className="stream-cursor" />
      )}

      {message.status === 'aborted' && (
        <p className="mt-1 text-xs text-ink-tertiary">已停止</p>
      )}

      {message.status === 'error' && message.error && (
        <p role="alert" className="mt-1 text-xs text-danger">
          {message.error.message}
        </p>
      )}
    </article>
  )
}
