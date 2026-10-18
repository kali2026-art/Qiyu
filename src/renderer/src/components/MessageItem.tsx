import { useRef, useState, type MouseEvent } from 'react'
import type { ChatMessage, ImageAttachment } from '@shared/types'
import { parseStickerTokens } from '@shared/sticker'
import { useChatStore } from '@renderer/stores/chatStore'
import Markdown from './Markdown'
import ImageLightbox from './ImageLightbox'
import { imageUrl } from '../lib/imageUrl'
import { stickerUrl } from '../lib/stickerUrl'

export interface MessageItemProps {
  message: ChatMessage
  streaming: boolean
  onRegenerate: (messageId: string) => void
  onEditAndResend: (messageId: string, content: string) => void
}

const ACTION_CLASS = 'rounded px-1.5 py-0.5 hover:bg-accent-soft/60 hover:text-ink'

export default function MessageItem({
  message,
  streaming,
  onRegenerate,
  onEditAndResend
}: MessageItemProps): JSX.Element {
  const [copied, setCopied] = useState(false)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(message.content)
  const [preview, setPreview] = useState<{ src: string; alt: string } | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const stickers = useChatStore((state) => state.stickers)
  const conversationId = useChatStore((state) => state.current?.id ?? '')

  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(message.content)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      setCopied(false)
    }
  }

  function startEditing(): void {
    setDraft(message.content)
    setEditing(true)
  }

  function submitEdit(): void {
    const text = draft.trim()
    if (!text) return

    setEditing(false)
    onEditAndResend(message.id, text)
  }

  function openPreview(event: MouseEvent<HTMLButtonElement>, image: ImageAttachment): void {
    triggerRef.current = event.currentTarget
    setPreview({
      src: imageUrl(conversationId, image),
      alt: image.prompt || '生成的图片'
    })
  }

  function closePreview(): void {
    setPreview(null)
    triggerRef.current?.focus()
  }

  if (message.role === 'user') {
    if (message.kind === 'sticker' && message.sticker) {
      return (
        <article data-role="user" aria-label="我的消息" className="flex justify-end">
          <img
            src={stickerUrl(message.sticker)}
            alt={message.sticker.name}
            className="max-h-[160px] max-w-[160px] rounded-lg"
          />
        </article>
      )
    }

    return (
      <article data-role="user" aria-label="我的消息" className="group flex justify-end">
        <div className="flex max-w-[80%] flex-col items-end gap-1">
          {editing ? (
            <div className="w-[420px] max-w-full rounded-lg border border-line-strong bg-elevated p-2">
              <textarea
                aria-label="编辑消息"
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                rows={3}
                className="w-full resize-none bg-transparent px-1 text-sm leading-7 outline-none"
              />
              <div className="mt-1 flex justify-end gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => setEditing(false)}
                  className="rounded-md border border-line-strong px-2 py-1 text-ink-secondary"
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={submitEdit}
                  disabled={!draft.trim()}
                  className="rounded-md bg-accent px-2 py-1 text-white disabled:opacity-40"
                >
                  重发
                </button>
              </div>
            </div>
          ) : (
            <div className="whitespace-pre-wrap break-words rounded-lg bg-accent-soft px-3.5 py-2 text-sm leading-7">
              {message.content}
            </div>
          )}

          {!editing && message.status !== 'streaming' && (
            <div className="flex gap-1 text-xs text-ink-tertiary opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
              <button
                type="button"
                onClick={() => void copy()}
                aria-label="复制消息"
                className={ACTION_CLASS}
              >
                {copied ? '已复制' : '复制'}
              </button>
              <button
                type="button"
                onClick={startEditing}
                aria-label="编辑并重发"
                className={ACTION_CLASS}
              >
                编辑并重发
              </button>
            </div>
          )}
        </div>
      </article>
    )
  }

  const segments = parseStickerTokens(message.content, { stickers, streaming })

  return (
    <article data-role="assistant" aria-label="助手消息" className="group serif text-sm leading-7">
      {message.images?.map((image) => (
        <button
          key={image.id}
          type="button"
          aria-label={`查看图片 ${image.prompt || image.file}`}
          onClick={(event) => openPreview(event, image)}
          className="mb-2 block max-w-full"
        >
          <img
            src={imageUrl(conversationId, image)}
            alt={image.prompt || '生成的图片'}
            className="max-h-[512px] max-w-[512px] rounded-lg border border-line"
          />
        </button>
      ))}

      {segments.map((segment, index) =>
        segment.type === 'text' ? (
          <Markdown key={`text-${index}`} content={segment.text} />
        ) : (
          <img
            key={`sticker-${index}`}
            src={stickerUrl(segment.sticker)}
            alt={`表情包 ${segment.sticker.name}`}
            className="inline-block max-h-[120px] max-w-[120px] align-middle"
          />
        )
      )}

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

      {!streaming && (
        <div className="mt-1 flex gap-1 text-xs text-ink-tertiary opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
          {message.content && (
            <button
              type="button"
              onClick={() => void copy()}
              aria-label="复制消息"
              className={ACTION_CLASS}
            >
              {copied ? '已复制' : '复制'}
            </button>
          )}
          <button
            type="button"
            onClick={() => onRegenerate(message.id)}
            aria-label="重新生成"
            className={ACTION_CLASS}
          >
            重新生成
          </button>
        </div>
      )}

      {preview && (
        <ImageLightbox src={preview.src} alt={preview.alt} onClose={closePreview} />
      )}
    </article>
  )
}
