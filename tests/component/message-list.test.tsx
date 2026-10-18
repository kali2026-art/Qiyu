// @vitest-environment jsdom
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import MessageList from '@renderer/components/MessageList'
import type { ChatMessage } from '@shared/types'

const noop = (): void => {}

function message(
  id: string,
  content: string,
  status: ChatMessage['status'] = 'done'
): ChatMessage {
  return { id, role: 'assistant', kind: 'text', content, status, createdAt: 1 }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('MessageList', () => {
  it('渲染所有消息', () => {
    render(
      <MessageList
        messages={[message('a', '第一条'), message('b', '第二条')]}
        streamingMessageId={null}
        onRegenerate={noop}
        onEditAndResend={noop}
      />
    )

    expect(screen.getByText('第一条')).not.toBeNull()
    expect(screen.getByText('第二条')).not.toBeNull()
  })

  it('贴底时不显示回到底部', () => {
    render(
      <MessageList
        messages={[message('a', '内容')]}
        streamingMessageId={null}
        onRegenerate={noop}
        onEditAndResend={noop}
      />
    )

    expect(screen.queryByRole('button', { name: '回到底部' })).toBeNull()
  })

  it('上滑后显示回到底部，点击后隐藏', () => {
    render(
      <MessageList
        messages={[message('a', '内容')]}
        streamingMessageId={null}
        onRegenerate={noop}
        onEditAndResend={noop}
      />
    )

    const log = screen.getByRole('log')

    Object.defineProperty(log, 'scrollHeight', { value: 1000, configurable: true })
    Object.defineProperty(log, 'clientHeight', { value: 400, configurable: true })
    Object.defineProperty(log, 'scrollTop', { value: 0, writable: true, configurable: true })

    fireEvent.scroll(log)

    const button = screen.getByRole('button', { name: '回到底部' })
    fireEvent.click(button)

    expect(screen.queryByRole('button', { name: '回到底部' })).toBeNull()
  })

  it('流式内容每 500ms 合并播报一次', () => {
    vi.useFakeTimers()

    render(
      <MessageList
        messages={[message('a', '正在生成', 'streaming')]}
        streamingMessageId="a"
        onRegenerate={noop}
        onEditAndResend={noop}
      />
    )

    const live = document.querySelector('[aria-live="polite"]')
    expect(live?.textContent).toBe('')

    act(() => {
      vi.advanceTimersByTime(500)
    })

    expect(live?.textContent).toBe('正在生成')
  })
})
