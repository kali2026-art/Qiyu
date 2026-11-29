// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import MessageItem from '@renderer/components/MessageItem'
import { useChatStore } from '@renderer/stores/chatStore'
import type { ChatMessage, Sticker } from '@shared/types'

const sticker: Sticker = {
  id: 'builtin:smile',
  name: '微笑',
  source: 'builtin',
  file: 'smile.png'
}

const noop = (): void => {}

function message(overrides: Partial<ChatMessage> = {}): ChatMessage {
  return {
    id: 'm1',
    role: 'assistant',
    kind: 'text',
    content: '你好',
    status: 'done',
    createdAt: 1,
    ...overrides
  }
}

function renderMessage(overrides: Partial<ChatMessage> = {}): ReturnType<typeof render> {
  return render(
    <MessageItem
      message={message(overrides)}
      streaming={false}
      onRegenerate={noop}
      onEditAndResend={noop}
    />
  )
}

beforeEach(() => {
  useChatStore.setState({
    stickers: [sticker],
    current: {
      id: 'c1',
      title: '测试会话',
      createdAt: 1,
      updatedAt: 1,
      profileId: 'p1',
      personaId: null,
      messages: []
    }
  })
})

describe('MessageItem 表情包与图片', () => {
  it('用户表情包消息不渲染气泡', () => {
    const { container } = renderMessage({
      role: 'user',
      kind: 'sticker',
      content: sticker.name,
      sticker
    })

    expect(container.querySelector('.bg-accent-soft')).toBeNull()

    const image = screen.getByRole('img', { name: '微笑' })
    expect(image.getAttribute('src')).toBe('media://stickers/builtin/smile.png')
    expect(image.className).toContain('max-h-[160px]')
    expect(image.className).toContain('max-w-[160px]')
  })

  it('表情包消息不显示复制与编辑', () => {
    renderMessage({
      role: 'user',
      kind: 'sticker',
      content: sticker.name,
      sticker
    })

    expect(screen.queryByRole('button', { name: '复制消息' })).toBeNull()
    expect(screen.queryByRole('button', { name: '编辑并重发' })).toBeNull()
  })

  it('助手消息把已知标记渲染为表情包', () => {
    renderMessage({ content: '好的[sticker:微笑]' })

    expect(screen.getByText('好的')).not.toBeNull()

    const image = screen.getByRole('img', { name: '表情包 微笑' })
    expect(image.getAttribute('src')).toBe('media://stickers/builtin/smile.png')
    expect(image.className).toContain('max-h-[120px]')
    expect(image.className).toContain('max-w-[120px]')
  })

  it('助手消息剔除未知标记', () => {
    renderMessage({ content: '看这个[sticker:未知]' })

    expect(screen.getByText('看这个')).not.toBeNull()
    expect(screen.queryByText(/sticker:未知/)).toBeNull()
    expect(screen.queryByRole('img')).toBeNull()
  })

  it('助手图片消息渲染缩略图', () => {
    renderMessage({
      kind: 'image',
      content: '',
      images: [
        {
          id: 'img1',
          file: 'img1.png',
          width: 512,
          height: 512,
          prompt: '一只猫',
          provider: 'openai'
        }
      ]
    })

    const image = screen.getByRole('img', { name: '一只猫' })
    expect(image.getAttribute('src')).toBe('media://images/c1/img1.png')
    expect(image.className).toContain('max-h-[512px]')
    expect(image.className).toContain('max-w-[512px]')
  })

  it('点击图片打开灯箱', () => {
    renderMessage({
      kind: 'image',
      content: '',
      images: [
        {
          id: 'img1',
          file: 'img1.png',
          width: 512,
          height: 512,
          prompt: '一只猫',
          provider: 'openai'
        }
      ]
    })

    fireEvent.click(screen.getByRole('button', { name: '查看图片 一只猫' }))

    expect(screen.getByRole('dialog', { name: '查看图片' })).not.toBeNull()
  })

  it('Esc 关闭灯箱并把焦点还给图片', () => {
    renderMessage({
      kind: 'image',
      content: '',
      images: [
        {
          id: 'img1',
          file: 'img1.png',
          width: 512,
          height: 512,
          prompt: '一只猫',
          provider: 'openai'
        }
      ]
    })

    const trigger = screen.getByRole('button', { name: '查看图片 一只猫' })
    fireEvent.click(trigger)
    fireEvent.keyDown(screen.getByRole('button', { name: '关闭图片' }), { key: 'Escape' })

    expect(screen.queryByRole('dialog', { name: '查看图片' })).toBeNull()
    expect(document.activeElement).toBe(trigger)
  })
})
