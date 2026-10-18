// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import MessageItem from '@renderer/components/MessageItem'
import type { ChatMessage } from '@shared/types'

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

describe('消息操作', () => {
  it('助手消息可以重新生成', () => {
    const onRegenerate = vi.fn()

    render(
      <MessageItem
        message={message()}
        streaming={false}
        onRegenerate={onRegenerate}
        onEditAndResend={noop}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: '重新生成' }))

    expect(onRegenerate).toHaveBeenCalledWith('m1')
  })

  it('流式消息不显示操作', () => {
    render(
      <MessageItem
        message={message({ status: 'streaming', content: '生成中' })}
        streaming
        onRegenerate={noop}
        onEditAndResend={noop}
      />
    )

    expect(screen.queryByRole('button', { name: '重新生成' })).toBeNull()
    expect(screen.queryByRole('button', { name: '复制消息' })).toBeNull()
  })

  it('用户消息可以编辑并重发', () => {
    const onEditAndResend = vi.fn()

    render(
      <MessageItem
        message={message({ role: 'user', content: '旧内容' })}
        streaming={false}
        onRegenerate={noop}
        onEditAndResend={onEditAndResend}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: '编辑并重发' }))
    fireEvent.change(screen.getByRole('textbox', { name: '编辑消息' }), {
      target: { value: '新内容' }
    })
    fireEvent.click(screen.getByRole('button', { name: '重发' }))

    expect(onEditAndResend).toHaveBeenCalledWith('m1', '新内容')
  })

  it('编辑后取消恢复原文', () => {
    render(
      <MessageItem
        message={message({ role: 'user', content: '旧内容' })}
        streaming={false}
        onRegenerate={noop}
        onEditAndResend={noop}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: '编辑并重发' }))
    fireEvent.change(screen.getByRole('textbox', { name: '编辑消息' }), {
      target: { value: '改了' }
    })
    fireEvent.click(screen.getByRole('button', { name: '取消' }))

    expect(screen.getByText('旧内容')).not.toBeNull()
    expect(screen.queryByRole('textbox', { name: '编辑消息' })).toBeNull()
  })

  it('复制消息写入剪贴板', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true
    })

    render(
      <MessageItem
        message={message()}
        streaming={false}
        onRegenerate={noop}
        onEditAndResend={noop}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: '复制消息' }))

    await vi.waitFor(() => {
      expect(writeText).toHaveBeenCalledWith('你好')
    })
  })

  it('助手消息不显示编辑并重发', () => {
    render(
      <MessageItem
        message={message()}
        streaming={false}
        onRegenerate={noop}
        onEditAndResend={noop}
      />
    )

    expect(screen.queryByRole('button', { name: '编辑并重发' })).toBeNull()
  })
})
