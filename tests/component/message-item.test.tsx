// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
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

describe('MessageItem', () => {
  it('用户消息右对齐并显示气泡内容', () => {
    const { container } = render(
      <MessageItem
        message={message({ role: 'user', content: '问题' })}
        streaming={false}
        onRegenerate={noop}
        onEditAndResend={noop}
      />
    )

    const article = container.querySelector('[data-role="user"]')
    expect(article?.className).toContain('justify-end')
    expect(screen.getByText('问题')).not.toBeNull()
  })

  it('助手消息渲染 Markdown 且不使用气泡', () => {
    const { container } = render(
      <MessageItem
        message={message({ content: '## 小节' })}
        streaming={false}
        onRegenerate={noop}
        onEditAndResend={noop}
      />
    )

    expect(screen.getByRole('heading', { name: '小节' })).not.toBeNull()
    expect(container.querySelector('.bg-accent-soft')).toBeNull()
  })

  it('流式时显示光标', () => {
    const { container } = render(
      <MessageItem
        message={message({ status: 'streaming', content: '你' })}
        streaming
        onRegenerate={noop}
        onEditAndResend={noop}
      />
    )

    expect(container.querySelector('[data-testid="stream-cursor"]')).not.toBeNull()
  })

  it('停止后显示已停止', () => {
    render(
      <MessageItem
        message={message({ status: 'aborted', content: '半句话' })}
        streaming={false}
        onRegenerate={noop}
        onEditAndResend={noop}
      />
    )

    expect(screen.getByText('已停止')).not.toBeNull()
  })

  it('失败时显示错误提示', () => {
    render(
      <MessageItem
        message={message({
          status: 'error',
          error: { code: 'network', message: '无法连接模型服务，请检查网络或 baseURL' }
        })}
        streaming={false}
        onRegenerate={noop}
        onEditAndResend={noop}
      />
    )

    expect(screen.getByRole('alert').textContent).toContain('无法连接模型服务')
  })

  it('流式空内容时只显示光标', () => {
    const { container } = render(
      <MessageItem
        message={message({ status: 'streaming', content: '' })}
        streaming
        onRegenerate={noop}
        onEditAndResend={noop}
      />
    )

    expect(container.textContent).toBe('')
    expect(container.querySelector('[data-testid="stream-cursor"]')).not.toBeNull()
  })
})
