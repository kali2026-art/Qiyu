import { memo, useRef, useState, type MouseEvent } from 'react'
import type { ChatMessage, ImageAttachment } from '@shared/types'
import { parseStickerTokens } from '@shared/sticker'
import { useChatStore } from '@renderer/stores/chatStore'
import Markdown from './Markdown'
import ImageLightbox from './ImageLightbox'
import VoiceBar from './VoiceBar'
import { imageUrl } from '../lib/imageUrl'
import { stickerUrl } from '../lib/stickerUrl'
import { voiceUrl } from '../lib/voiceUrl'

export interface MessageItemProps {
  message: ChatMessage
  streaming: boolean
  onRegenerate: (messageId: string) => void
  onEditAndResend: (messageId: string, content: string) => void
  onSaveMemory?: (messageId: string) => Promise<string>
}

const ACTION_CLASS = 'interactive rounded-lg px-1.5 py-0.5 hover:bg-accent-soft hover:text-ink'

function MessageItem({
  message,
  streaming,
  onRegenerate,
  onEditAndResend,
  onSaveMemory
}: MessageItemProps): JSX.Element {
  const [copied, setCopied] = useState<'message' | 'prompt' | null>(null)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(message.content)
  const [preview, setPreview] = useState<{ src: string; alt: string } | null>(null)
  const [revealError, setRevealError] = useState<string | null>(null)
  const [memoryNotice, setMemoryNotice] = useState<string | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const stickers = useChatStore((state) => state.stickers)
  const conversationId = useChatStore((state) => state.current?.id ?? '')
  const activeImageProfile = useChatStore((state) => state.activeImageProfile)
  const imageProgress = useChatStore((state) =>
    state.current ? state.imageProgress[state.current.id] : undefined
  )
  const abortImage = useChatStore((state) => state.abortImage)
  const voicePending = useChatStore((state) => Boolean(state.voicePending[message.id]))

  const progress = imageProgress?.messageId === message.id ? imageProgress : null

  async function copyText(value: string, kind: 'message' | 'prompt'): Promise<void> {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(kind)
      window.setTimeout(() => setCopied(null), 1500)
    } catch {
      setCopied(null)
    }
  }

  async function revealImageFile(file: string): Promise<void> {
    try {
      setRevealError(null)
      await window.api.revealImage(conversationId, file)
    } catch {
      setRevealError('打开文件夹失败')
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

  async function saveMemory(): Promise<void> {
    if (!onSaveMemory) return

    const notice = await onSaveMemory(message.id)
    setMemoryNotice(notice)
    window.setTimeout(() => setMemoryNotice(null), 2000)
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
        <article
          data-role="user"
          aria-label="我的消息"
          className="message-enter flex justify-end"
        >
          <img
            src={stickerUrl(message.sticker)}
            alt={message.sticker.name}
            className="max-h-[160px] max-w-[160px] rounded-xl"
          />
        </article>
      )
    }

    return (
      <article data-role="user" aria-label="我的消息" className="message-enter group flex justify-end">
        <div className="flex max-w-[80%] flex-col items-end gap-1">
          {message.kind === 'image' && (
            <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[11px] text-ink-secondary">
              生图
            </span>
          )}

          {message.images && message.images.length > 0 && (
            <div className="flex max-w-full flex-wrap justify-end gap-2">
              {message.images.map((image) => (
                <button
                  key={image.id}
                  type="button"
                  aria-label={`查看图片 ${image.prompt || image.file}`}
                  onClick={(event) => openPreview(event, image)}
                  className="interactive block"
                >
                  <img
                    src={imageUrl(conversationId, image)}
                    alt={image.prompt || '发送的图片'}
                    className="max-h-[220px] max-w-[220px] rounded-xl object-cover shadow-[var(--nm-out-sm)]"
                  />
                </button>
              ))}
            </div>
          )}

          {editing ? (
            <div className="glass-strong w-[420px] max-w-full rounded-2xl p-2">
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
                  className="glass-field interactive rounded-lg px-2 py-1 text-ink-secondary"
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={submitEdit}
                  disabled={!draft.trim()}
                  className="interactive rounded-lg bg-accent px-2.5 py-1 text-white disabled:opacity-40"
                >
                  重发
                </button>
              </div>
            </div>
          ) : message.content.trim() ? (
            <div className="bubble-user whitespace-pre-wrap break-words rounded-2xl rounded-br-md px-4 py-2.5 text-sm leading-7">
              {message.content}
            </div>
          ) : null}

          {!editing && message.status !== 'streaming' && (
            <div className="flex gap-1 text-xs text-ink-tertiary opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
              <button
                type="button"
                onClick={() => void copyText(message.content, 'message')}
                aria-label="复制消息"
                className={ACTION_CLASS}
              >
                {copied === 'message' ? '已复制' : '复制'}
              </button>
              <button
                type="button"
                onClick={startEditing}
                aria-label="编辑并重发"
                className={ACTION_CLASS}
              >
                编辑并重发
              </button>
              {message.kind === 'text' && onSaveMemory && (
                <button
                  type="button"
                  onClick={() => void saveMemory()}
                  aria-label="存入记忆"
                  className={ACTION_CLASS}
                >
                  存入记忆
                </button>
              )}
            </div>
          )}

          {memoryNotice && (
            <span role="status" className="text-xs text-ink-secondary">
              {memoryNotice}
            </span>
          )}

          {preview && (
            <ImageLightbox src={preview.src} alt={preview.alt} onClose={closePreview} />
          )}
        </div>
      </article>
    )
  }

  if (message.kind === 'image') {
    const image = message.images?.[0]

    if (message.status === 'streaming') {
      const width = image?.width ?? activeImageProfile?.width
      const height = image?.height ?? activeImageProfile?.height
      const aspectRatio = width && height ? `${width} / ${height}` : '1 / 1'
      const percent = progress && progress.progress > 0 ? Math.round(progress.progress) : 0

      return (
        <article
          data-role="assistant"
          aria-label="助手消息"
          className="message-enter group serif text-sm leading-7"
        >
          <div
            data-testid="image-skeleton"
            role="status"
            aria-label="图片生成中"
            style={{ aspectRatio }}
            className="glass-sunken-lg flex w-full max-w-[512px] animate-pulse flex-col justify-end rounded-[22px] bg-[var(--surface-deep)] p-3"
          >
            <span className="text-xs text-ink-secondary">
              生成中…{percent > 0 ? ` ${percent}%` : ''}
            </span>

            {percent > 0 ? (
              <div
                role="progressbar"
                aria-label="生图进度"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={percent}
                className="mt-2 h-1 w-full overflow-hidden rounded-full bg-line"
              >
                <div className="h-full rounded-full bg-accent" style={{ width: `${percent}%` }} />
              </div>
            ) : (
              <div
                data-testid="image-progress-indeterminate"
                className="mt-2 h-1 w-1/3 rounded-full bg-[rgba(164,85,58,0.6)]"
              />
            )}

            <button
              type="button"
              onClick={() => void abortImage()}
              aria-label="停止生成"
              className="glass-field interactive mt-3 self-start rounded-xl px-3 py-1 text-xs text-ink-secondary hover:text-ink"
            >
              停止
            </button>
          </div>
        </article>
      )
    }

    if (message.status === 'done' && image) {
      return (
        <article
          data-role="assistant"
          aria-label="助手消息"
          className="message-enter group serif text-sm leading-7"
        >
          <button
            type="button"
            aria-label={`查看图片 ${image.prompt || image.file}`}
            onClick={(event) => openPreview(event, image)}
            className="mb-2 block max-w-full"
          >
            <img
              src={imageUrl(conversationId, image)}
              alt={image.prompt || '生成的图片'}
              className="max-h-[512px] max-w-[512px] rounded-[22px] shadow-[var(--nm-out-sm)]"
            />
          </button>

          <p className="text-xs text-ink-tertiary">
            {[image.provider, image.model, `${image.width}×${image.height}`]
              .filter(Boolean)
              .join(' · ')}
          </p>

          {revealError && (
            <p role="alert" className="mt-1 text-xs text-danger">
              {revealError}
            </p>
          )}

          <div className="mt-1 flex gap-1 text-xs text-ink-tertiary opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
            <button
              type="button"
              onClick={() => onRegenerate(message.id)}
              aria-label="重新生成"
              className={ACTION_CLASS}
            >
              重新生成
            </button>
            <button
              type="button"
              onClick={() => void copyText(image.prompt ?? '', 'prompt')}
              aria-label="复制提示词"
              className={ACTION_CLASS}
            >
              {copied === 'prompt' ? '已复制' : '复制提示词'}
            </button>
            <button
              type="button"
              onClick={() => void revealImageFile(image.file)}
              aria-label="打开所在文件夹"
              className={ACTION_CLASS}
            >
              打开所在文件夹
            </button>
          </div>

          {preview && (
            <ImageLightbox src={preview.src} alt={preview.alt} onClose={closePreview} />
          )}
        </article>
      )
    }

    if (message.status === 'aborted') {
      return (
        <article
          data-role="assistant"
          aria-label="助手消息"
          className="message-enter serif text-sm leading-7"
        >
          <p className="text-xs text-ink-tertiary">已停止</p>
          <button
            type="button"
            onClick={() => onRegenerate(message.id)}
            aria-label="重试"
            className={ACTION_CLASS}
          >
            重试
          </button>
        </article>
      )
    }

    return (
      <article
        data-role="assistant"
        aria-label="助手消息"
        className="message-enter serif text-sm leading-7"
      >
        <p role="alert" className="text-xs text-danger">
          {message.error?.message ?? '生图失败'}
        </p>
        <button
          type="button"
          onClick={() => onRegenerate(message.id)}
          aria-label="重试"
          className={ACTION_CLASS}
        >
          重试
        </button>
      </article>
    )
  }

  const segments = parseStickerTokens(message.content, { stickers, streaming })

  return (
    <article
      data-role="assistant"
      aria-label="助手消息"
      className="message-enter group serif text-sm leading-7"
    >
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
            className="max-h-[512px] max-w-[512px] rounded-[22px] shadow-[var(--nm-out-sm)]"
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

      {message.voice ? (
        <div className="mt-1">
          <VoiceBar src={voiceUrl(message.voice.file)} duration={message.voice.duration} />
        </div>
      ) : voicePending ? (
        <div className="mt-1">
          <VoiceBar pending />
        </div>
      ) : null}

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
              onClick={() => void copyText(message.content, 'message')}
              aria-label="复制消息"
              className={ACTION_CLASS}
            >
              {copied === 'message' ? '已复制' : '复制'}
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
          {message.kind === 'text' && message.content && onSaveMemory && (
            <button
              type="button"
              onClick={() => void saveMemory()}
              aria-label="存入记忆"
              className={ACTION_CLASS}
            >
              存入记忆
            </button>
          )}
        </div>
      )}

      {memoryNotice && (
        <span role="status" className="text-xs text-ink-secondary">
          {memoryNotice}
        </span>
      )}

      {preview && (
        <ImageLightbox src={preview.src} alt={preview.alt} onClose={closePreview} />
      )}
    </article>
  )
}

export default memo(MessageItem)
