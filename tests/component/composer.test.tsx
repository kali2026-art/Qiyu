// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { describe, expect, it, vi } from 'vitest'
import Composer from '@renderer/components/Composer'

function setup(overrides: Partial<ComponentProps<typeof Composer>> = {}): {
  onSend: ReturnType<typeof vi.fn>
  onStop: ReturnType<typeof vi.fn>
  onChange: ReturnType<typeof vi.fn>
} {
  const onSend = vi.fn()
  const onStop = vi.fn()
  const onChange = vi.fn()

  render(
    <Composer
      value=""
      disabled={false}
      streaming={false}
      onChange={onChange}
      onSend={onSend}
      onStop={onStop}
      {...overrides}
    />
  )

  return { onSend, onStop, onChange }
}

describe('Composer', () => {
  it('Enter 发送', () => {
    const { onSend } = setup({ value: '你好' })

    fireEvent.keyDown(screen.getByRole('textbox', { name: '消息输入' }), { key: 'Enter' })

    expect(onSend).toHaveBeenCalledTimes(1)
  })

  it('Shift+Enter 不发送', () => {
    const { onSend } = setup({ value: '你好' })

    fireEvent.keyDown(screen.getByRole('textbox', { name: '消息输入' }), {
      key: 'Enter',
      shiftKey: true
    })

    expect(onSend).not.toHaveBeenCalled()
  })

  it('输入法组词期间 Enter 不发送', () => {
    const { onSend } = setup({ value: '你好' })

    fireEvent.keyDown(screen.getByRole('textbox', { name: '消息输入' }), {
      key: 'Enter',
      isComposing: true
    })

    expect(onSend).not.toHaveBeenCalled()
  })

  it('输入时回调新值', () => {
    const { onChange } = setup()

    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '在吗' }
    })

    expect(onChange).toHaveBeenCalledWith('在吗')
  })

  it('流式中显示停止按钮', () => {
    const { onStop } = setup({ streaming: true, value: '生成中' })

    fireEvent.click(screen.getByRole('button', { name: '停止生成' }))

    expect(onStop).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('button', { name: '发送' })).toBeNull()
  })

  it('无配置时禁用并提示', () => {
    setup({ disabled: true })

    const textbox = screen.getByRole('textbox', { name: '消息输入' }) as HTMLTextAreaElement

    expect(textbox.disabled).toBe(true)
    expect(textbox.getAttribute('placeholder')).toContain('先添加模型配置')
  })

  it('空白内容不触发发送', () => {
    const { onSend } = setup({ value: '   ' })

    fireEvent.click(screen.getByRole('button', { name: '发送' }))

    expect(onSend).not.toHaveBeenCalled()
  })
})
