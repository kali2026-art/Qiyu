import { useEffect, useRef, useState } from 'react'
import type { ChatMessage } from '@shared/types'
import MessageItem from './MessageItem'

export interface MessageListProps {
  messages: ChatMessage[]
  streamingMessageId: string | null
  onRegenerate: (messageId: string) => void
  onEditAndResend: (messageId: string, content: string) => void
  onSaveMemory?: (messageId: string) => Promise<string>
}

const BOTTOM_THRESHOLD = 80
const ANNOUNCE_INTERVAL = 500

export default function MessageList({
  messages,
  streamingMessageId,
  onRegenerate,
  onEditAndResend,
  onSaveMemory
}: MessageListProps): JSX.Element {
  const scrollRef = useRef<HTMLDivElement>(null)
  const messagesRef = useRef(messages)
  messagesRef.current = messages

  const [nearBottom, setNearBottom] = useState(true)
  const [announcement, setAnnouncement] = useState('')

  useEffect(() => {
    const element = scrollRef.current
    if (element && nearBottom) element.scrollTop = element.scrollHeight
  }, [messages, nearBottom])

  useEffect(() => {
    if (!streamingMessageId) {
      setAnnouncement('')
      return
    }

    const timer = window.setInterval(() => {
      const message = messagesRef.current.find((item) => item.id === streamingMessageId)
      setAnnouncement(message ? message.content.slice(-160) : '')
    }, ANNOUNCE_INTERVAL)

    return () => window.clearInterval(timer)
  }, [streamingMessageId])

  function handleScroll(): void {
    const element = scrollRef.current
    if (!element) return

    const distance = element.scrollHeight - element.scrollTop - element.clientHeight
    setNearBottom(distance < BOTTOM_THRESHOLD)
  }

  function scrollToBottom(): void {
    const element = scrollRef.current
    if (!element) return

    element.scrollTop = element.scrollHeight
    setNearBottom(true)
  }

  return (
    <div className="relative h-full">
      <div
        ref={scrollRef}
        role="log"
        aria-label="对话消息"
        onScroll={handleScroll}
        className="h-full overflow-y-auto"
      >
        <div className="mx-auto flex max-w-[760px] flex-col gap-6 px-6 pb-6 pt-8">
          {messages.map((message) => (
            <MessageItem
              key={message.id}
              message={message}
              streaming={message.id === streamingMessageId}
              onRegenerate={onRegenerate}
              onEditAndResend={onEditAndResend}
              onSaveMemory={onSaveMemory}
            />
          ))}
        </div>
      </div>

      <div aria-live="polite" aria-atomic="false" className="sr-only">
        {announcement}
      </div>

      {!nearBottom && (
        <button
          type="button"
          onClick={scrollToBottom}
          className="glass-strong interactive absolute bottom-4 left-1/2 -translate-x-1/2 rounded-full px-3.5 py-1 text-xs text-ink-secondary animate-fade-in"
        >
          回到底部
        </button>
      )}
    </div>
  )
}
