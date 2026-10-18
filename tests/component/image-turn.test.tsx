// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppApi, ChatMessage, Conversation, ImageAttachment, Sticker } from '@shared/types'
import Composer from '@renderer/components/Composer'
import MessageItem from '@renderer/components/MessageItem'
import { useChatStore } from '@renderer/stores/chatStore'

const stickers: Sticker[] = [{ id: 'b1', name: '微笑', source: 'builtin', file: 'smile.png' }]

const imageProfile = {
  id: 'i1',
  name: '本地 SD',
  provider: 'sdwebui' as const,
  baseUrl: 'http://127.0.0.1:7860',
  width: 1024,
  height: 1024,
  steps: 20,
  apiKeyMasked: ''
}

const image: ImageAttachment = {
  id: 'img1',
  file: 'img1.png',
  width: 1024,
  height: 1024,
  prompt: '一只白猫',
  provider: 'sdwebui',
  model: 'sdxl'
}

function conversation(): Conversation {
  return {
    id: 'c1',
    title: '新对话',
    createdAt: 1,
    updatedAt: 1,
    profileId: 'm1',
    personaId: null,
    messages: []
  }
}

function renderComposer(overrides: Partial<ComponentProps<typeof Composer>> = {}) {
  const props = {
    value: '',
    disabled: false,
    streaming: false,
    stickers,
    onChange: vi.fn(),
    onSend: vi.fn(),
    onStop: vi.fn(),
    onSendSticker: vi.fn(),
    onModeChange: vi.fn(),
    onOpenSettings: vi.fn(),
    ...overrides
  }

  render(<Composer {...props} />)
  return props
}

function renderItem(
  message: ChatMessage,
  overrides: Partial<ComponentProps<typeof MessageItem>> = {}
) {
  const props = {
    message,
    streaming: false,
    onRegenerate: vi.fn(),
    onEditAndResend: vi.fn(),
    ...overrides
  }

  render(<MessageItem {...props} />)
  return props
}

let api: {
  revealImage: ReturnType<typeof vi.fn>
  abortImage: ReturnType<typeof vi.fn>
}

beforeEach(() => {
  api = {
    revealImage: vi.fn(async () => ({ ok: true as const })),
    abortImage: vi.fn(async () => ({ ok: true as const }))
  }

  Object.defineProperty(window, 'api', {
    value: api as unknown as AppApi,
    configurable: true
  })

  useChatStore.setState({
    current: conversation(),
    streams: {},
    imageProgress: {},
    activeImageProfile: imageProfile,
    stickers: []
  })
})

afterEach(() => {
  cleanup()
})

describe('生图输入区', () => {
  it('生图模式显示当前生图服务并可切回对话', () => {
    const props = renderComposer({ mode: 'image', imageProfileName: '本地 SD' })

    expect(screen.getByText('生图服务：本地 SD')).not.toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '生图配置' }))
    expect(props.onOpenSettings).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: '对话' }))
    expect(props.onModeChange).toHaveBeenCalledWith('chat')
  })

  it('生图模式的表情面板只显示 Emoji', () => {
    renderComposer({ mode: 'image' })

    fireEvent.click(screen.getByRole('button', { name: '表情与表情包' }))

    expect(screen.getByRole('tab', { name: 'Emoji' })).not.toBeNull()
    expect(screen.queryByRole('tab', { name: '表情包' })).toBeNull()
  })

  it('没有生图配置时禁用输入并可打开设置', () => {
    const props = renderComposer({ mode: 'image', disabled: true, imageProfileName: null })

    const textbox = screen.getByRole('textbox', { name: '消息输入' })
    expect((textbox as HTMLTextAreaElement).disabled).toBe(true)
    expect(textbox.getAttribute('placeholder')).toContain('先添加生图配置')

    fireEvent.click(screen.getByRole('button', { name: '生图配置' }))
    expect(props.onOpenSettings).toHaveBeenCalledTimes(1)
  })
})

describe('生图消息', () => {
  it('生成中显示骨架、进度与停止按钮', () => {
    const message: ChatMessage = {
      id: 'a1',
      role: 'assistant',
      kind: 'image',
      content: '',
      images: [],
      status: 'streaming',
      createdAt: 2
    }

    useChatStore.setState({
      imageProgress: { c1: { messageId: 'a1', progress: 42, phase: '采样中' } }
    })

    renderItem(message)

    expect(screen.getByTestId('image-skeleton')).not.toBeNull()
    expect(screen.getByText('生成中… 42%')).not.toBeNull()

    const bar = screen.getByRole('progressbar', { name: '生图进度' })
    expect(bar.getAttribute('aria-valuenow')).toBe('42')

    fireEvent.click(screen.getByRole('button', { name: '停止生成' }))
    expect(api.abortImage).toHaveBeenCalledWith('c1')
  })

  it('完成后显示元信息与三个操作', async () => {
    const message: ChatMessage = {
      id: 'a1',
      role: 'assistant',
      kind: 'image',
      content: '',
      images: [image],
      status: 'done',
      createdAt: 2
    }

    renderItem(message)

    expect(screen.getByText('sdwebui · sdxl · 1024×1024')).not.toBeNull()
    expect(screen.getByRole('button', { name: '重新生成' })).not.toBeNull()
    expect(screen.getByRole('button', { name: '复制提示词' })).not.toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '打开所在文件夹' }))
    await waitFor(() => expect(api.revealImage).toHaveBeenCalledWith('c1', 'img1.png'))
  })

  it('失败时显示错误与重试', () => {
    const message: ChatMessage = {
      id: 'a1',
      role: 'assistant',
      kind: 'image',
      content: '',
      images: [],
      status: 'error',
      error: { code: 'server', message: '生图服务不可用' },
      createdAt: 2
    }

    const props = renderItem(message)

    expect(screen.getByRole('alert').textContent).toBe('生图服务不可用')

    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(props.onRegenerate).toHaveBeenCalledWith('a1')
  })

  it('停止后显示已停止与重试', () => {
    const message: ChatMessage = {
      id: 'a1',
      role: 'assistant',
      kind: 'image',
      content: '',
      images: [],
      status: 'aborted',
      createdAt: 2
    }

    const props = renderItem(message)

    expect(screen.getByText('已停止')).not.toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(props.onRegenerate).toHaveBeenCalledWith('a1')
  })

  it('用户生图消息显示标签并可编辑重发', () => {
    const message: ChatMessage = {
      id: 'u1',
      role: 'user',
      kind: 'image',
      content: '一只黑猫',
      status: 'done',
      createdAt: 1
    }

    const props = renderItem(message)

    expect(screen.getByText('生图')).not.toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '编辑并重发' }))
    const textbox = screen.getByRole('textbox', { name: '编辑消息' })
    fireEvent.change(textbox, { target: { value: '一只黑猫' } })
    fireEvent.click(screen.getByRole('button', { name: '重发' }))

    expect(props.onEditAndResend).toHaveBeenCalledWith('u1', '一只黑猫')
  })
})
