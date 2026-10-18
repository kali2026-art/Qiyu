// @vitest-environment jsdom
import { fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import EmojiPicker from '@renderer/components/EmojiPicker'
import { RECENT_EMOJI_KEY } from '@renderer/lib/emoji'
import type { Sticker } from '@shared/types'

const stickers: Sticker[] = [
  { id: 'b1', name: '微笑', source: 'builtin', file: 'smile.png' },
  { id: 'u1', name: '猫猫', source: 'user', file: 'cat.png' }
]

function setup(overrides: Partial<Parameters<typeof EmojiPicker>[0]> = {}): {
  onPickEmoji: ReturnType<typeof vi.fn>
  onSendSticker: ReturnType<typeof vi.fn>
  onClose: ReturnType<typeof vi.fn>
} {
  const onPickEmoji = vi.fn()
  const onSendSticker = vi.fn()
  const onClose = vi.fn()

  render(
    <EmojiPicker
      stickers={stickers}
      onPickEmoji={onPickEmoji}
      onSendSticker={onSendSticker}
      onClose={onClose}
      {...overrides}
    />
  )

  return { onPickEmoji, onSendSticker, onClose }
}

beforeEach(() => {
  window.localStorage.clear()
})

describe('EmojiPicker', () => {
  it('默认展示 Emoji 标签', () => {
    setup()

    expect(screen.getByRole('tab', { name: 'Emoji' }).getAttribute('aria-selected')).toBe('true')
    expect(screen.getByRole('grid', { name: '常用 Emoji' })).not.toBeNull()
  })

  it('点击 emoji 回调并写入最近使用', () => {
    const { onPickEmoji } = setup()

    fireEvent.click(screen.getAllByRole('gridcell', { name: '😄' })[0])

    expect(onPickEmoji).toHaveBeenCalledWith('😄')
    expect(JSON.parse(window.localStorage.getItem(RECENT_EMOJI_KEY) ?? '[]')).toContain('😄')
  })

  it('展示最近使用分组', () => {
    window.localStorage.setItem(RECENT_EMOJI_KEY, JSON.stringify(['🎉']))
    setup()

    const grid = screen.getByRole('grid', { name: '最近 Emoji' })
    expect(within(grid).getByRole('gridcell', { name: '🎉' })).not.toBeNull()
  })

  it('方向键在 emoji 之间移动焦点', () => {
    setup()

    const cells = within(screen.getByRole('grid', { name: '常用 Emoji' })).getAllByRole(
      'gridcell'
    )
    fireEvent.keyDown(cells[0], { key: 'ArrowRight' })

    expect(document.activeElement).toBe(cells[1])
  })

  it('切换到表情包并点击发送', () => {
    const { onSendSticker } = setup()

    fireEvent.click(screen.getByRole('tab', { name: '表情包' }))
    fireEvent.click(screen.getByRole('button', { name: '发送表情包 微笑' }))

    expect(onSendSticker).toHaveBeenCalledWith(stickers[0])
  })

  it('表情包按内置与我的分组', () => {
    setup()

    fireEvent.click(screen.getByRole('tab', { name: '表情包' }))

    expect(screen.getByRole('region', { name: '内置表情包' })).not.toBeNull()
    expect(screen.getByRole('region', { name: '我的表情包' })).not.toBeNull()
  })

  it('Esc 关闭浮层', () => {
    const { onClose } = setup()

    fireEvent.keyDown(screen.getByRole('dialog', { name: '表情与表情包' }), { key: 'Escape' })

    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
