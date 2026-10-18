// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { describe, expect, it, vi } from 'vitest'
import Composer from '@renderer/components/Composer'
import type { Sticker } from '@shared/types'

const stickers: Sticker[] = [
  { id: 'b1', name: '微笑', source: 'builtin', file: 'smile.png' }
]

function setup(overrides: Partial<ComponentProps<typeof Composer>> = {}): {
  onSend: ReturnType<typeof vi.fn>
  onStop: ReturnType<typeof vi.fn>
  onChange: ReturnType<typeof vi.fn>
  onSendSticker: ReturnType<typeof vi.fn>
} {
  const onSend = vi.fn()
  const onStop = vi.fn()
  const onChange = vi.fn()
  const onSendSticker = vi.fn()

  render(
    <Composer
      value=""
      disabled={false}
      streaming={false}
      stickers={stickers}
      onChange={onChange}
      onSend={onSend}
      onStop={onStop}
      onSendSticker={onSendSticker}
      {...overrides}
    />
  )

  return { onSend, onStop, onChange, onSendSticker }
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

  it('点击 emoji 插入到光标处', () => {
    const { onChange } = setup({ value: '你好' })
    const textbox = screen.getByRole('textbox', { name: '消息输入' }) as HTMLTextAreaElement

    textbox.focus()
    textbox.setSelectionRange(1, 1)
    fireEvent.click(screen.getByRole('button', { name: '表情与表情包' }))
    fireEvent.click(screen.getAllByRole('gridcell', { name: '😄' })[0])

    expect(onChange).toHaveBeenCalledWith('你😄好')
  })

  it('点击表情包立即发送并关闭浮层', () => {
    const { onSendSticker } = setup()

    fireEvent.click(screen.getByRole('button', { name: '表情与表情包' }))
    fireEvent.click(screen.getByRole('tab', { name: '表情包' }))
    fireEvent.click(screen.getByRole('button', { name: '发送表情包 微笑' }))

    expect(onSendSticker).toHaveBeenCalledWith(stickers[0])
    expect(screen.queryByRole('dialog', { name: '表情与表情包' })).toBeNull()
  })

  it('Esc 关闭表情浮层', () => {
    setup()

    fireEvent.click(screen.getByRole('button', { name: '表情与表情包' }))
    fireEvent.keyDown(screen.getByRole('dialog', { name: '表情与表情包' }), { key: 'Escape' })

    expect(screen.queryByRole('dialog', { name: '表情与表情包' })).toBeNull()
  })
})
