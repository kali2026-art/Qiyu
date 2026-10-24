import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import type { Sticker } from '@shared/types'
import {
  EMOJI_GROUPS,
  loadRecentEmoji,
  pushRecentEmoji,
  type EmojiItem
} from '../lib/emoji'
import StickerPanel from './StickerPanel'

export interface EmojiPickerProps {
  stickers: Sticker[]
  hideStickers?: boolean
  onPickEmoji: (char: string) => void
  onSendSticker: (sticker: Sticker) => void
  onClose: () => void
}

const COLUMNS = 8

interface Section {
  name: string
  items: EmojiItem[]
}

export default function EmojiPicker({
  stickers,
  hideStickers = false,
  onPickEmoji,
  onSendSticker,
  onClose
}: EmojiPickerProps): JSX.Element {
  const [tab, setTab] = useState<'emoji' | 'sticker'>('emoji')
  const [recent, setRecent] = useState<string[]>(() => loadRecentEmoji())
  const cellRefs = useRef<(HTMLButtonElement | null)[]>([])

  const activeTab = hideStickers ? 'emoji' : tab

  useEffect(() => {
    if (hideStickers) setTab('emoji')
  }, [hideStickers])

  const sections = useMemo<Section[]>(() => {
    const recentItems: EmojiItem[] = recent.map((char) => ({ char, keywords: [] }))
    return recentItems.length > 0
      ? [{ name: '最近', items: recentItems }, ...EMOJI_GROUPS]
      : [...EMOJI_GROUPS]
  }, [recent])

  const flatItems = useMemo(
    () => sections.flatMap((section) => section.items),
    [sections]
  )

  const offsets: number[] = []
  let running = 0
  for (const section of sections) {
    offsets.push(running)
    running += section.items.length
  }

  function pickEmoji(char: string): void {
    setRecent(pushRecentEmoji(char))
    onPickEmoji(char)
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key === 'Escape') {
      event.stopPropagation()
      onClose()
      return
    }

    if (activeTab !== 'emoji') return

    const target = (event.target as HTMLElement).closest('button')
    const index = cellRefs.current.findIndex((node) => node === target)
    if (index === -1) return

    let next = -1
    if (event.key === 'ArrowRight') next = index + 1
    else if (event.key === 'ArrowLeft') next = index - 1
    else if (event.key === 'ArrowDown') next = index + COLUMNS
    else if (event.key === 'ArrowUp') next = index - COLUMNS
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = flatItems.length - 1

    if (next < 0 || next >= flatItems.length) return
    event.preventDefault()
    cellRefs.current[next]?.focus()
  }

  return (
    <div
      role="dialog"
      aria-label="表情与表情包"
      onKeyDown={handleKeyDown}
      className="glass-strong animate-pop-in w-[336px] rounded-[22px] p-2"
    >
      <div className="mb-2 flex items-center gap-2">
        <div
          role="tablist"
          aria-label="表情面板"
          className="inline-flex items-center gap-[3px] rounded-[12px] bg-[var(--surface-deep)] p-[3px] shadow-[var(--nm-in)]"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'emoji'}
            onClick={() => setTab('emoji')}
            className={`interactive rounded-[9px] px-2.5 py-1 text-xs font-semibold ${
              activeTab === 'emoji'
                ? 'bg-[var(--surface-raised)] text-accent-deep shadow-[var(--nm-out-xs)]'
                : 'text-ink-tertiary hover:text-ink-secondary'
            }`}
          >
            Emoji
          </button>
          {!hideStickers && (
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'sticker'}
              onClick={() => setTab('sticker')}
              className={`interactive rounded-[9px] px-2.5 py-1 text-xs font-semibold ${
                activeTab === 'sticker'
                  ? 'bg-[var(--surface-raised)] text-accent-deep shadow-[var(--nm-out-xs)]'
                  : 'text-ink-tertiary hover:text-ink-secondary'
              }`}
            >
              表情包
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭表情面板"
          className="interactive ml-auto rounded px-1 text-xs text-ink-tertiary hover:text-ink"
        >
          ×
        </button>
      </div>

      {activeTab === 'emoji' ? (
        <div role="tabpanel" aria-label="Emoji" className="max-h-[280px] overflow-y-auto p-1">
          {sections.map((section, sectionIndex) => (
            <section key={section.name} className="mb-2">
              <h3 className="mb-1 px-1 text-xs text-ink-tertiary">{section.name}</h3>
              <div
                role="grid"
                aria-label={`${section.name} Emoji`}
                className="grid grid-cols-8 gap-1"
              >
                {section.items.map((item, itemIndex) => (
                  <button
                    key={`${section.name}-${item.char}`}
                    ref={(node) => {
                      cellRefs.current[offsets[sectionIndex] + itemIndex] = node
                    }}
                    type="button"
                    role="gridcell"
                    aria-label={item.char}
                    onClick={() => pickEmoji(item.char)}
                    className="rounded-lg py-1 text-lg leading-6 hover:bg-accent-soft focus:bg-accent-soft focus:outline-none"
                  >
                    {item.char}
                  </button>
                ))}
              </div>
            </section>
          ))}
        </div>
      ) : (
        <div role="tabpanel" aria-label="表情包">
          <StickerPanel stickers={stickers} onSend={onSendSticker} />
        </div>
      )}
    </div>
  )
}
