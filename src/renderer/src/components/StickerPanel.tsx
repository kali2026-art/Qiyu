import type { Sticker } from '@shared/types'
import { stickerUrl } from '../lib/stickerUrl'

export interface StickerPanelProps {
  stickers: Sticker[]
  onSend: (sticker: Sticker) => void
}

export default function StickerPanel({
  stickers,
  onSend
}: StickerPanelProps): JSX.Element {
  const stickersOfUser = stickers.filter((sticker) => sticker.source === 'user')

  if (stickersOfUser.length === 0) {
    return (
      <p className="px-2 py-8 text-center text-xs text-ink-tertiary">
        还没有可用的表情包
      </p>
    )
  }

  return (
    <div className="max-h-[260px] overflow-y-auto p-2">
      <section aria-label="我的表情包">
        <h3 className="mb-1 px-1 text-xs text-ink-tertiary">我的</h3>
        <div className="grid grid-cols-5 gap-2">
          {stickersOfUser.map((sticker) => (
            <button
              key={sticker.id}
              type="button"
              onClick={() => onSend(sticker)}
              aria-label={`发送表情包 ${sticker.name}`}
              title={sticker.name}
              className="flex flex-col items-center gap-1 rounded-xl border border-transparent p-1 transition-colors hover:border-line hover:bg-accent-soft"
            >
              <img
                src={stickerUrl(sticker)}
                alt={sticker.name}
                className="h-14 w-14 object-contain"
              />
            </button>
          ))}
        </div>
      </section>
    </div>
  )
}
