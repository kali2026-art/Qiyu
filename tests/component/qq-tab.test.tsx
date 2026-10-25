// @vitest-environment jsdom
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import QqTab from '@renderer/components/settings/QqTab'
import { DEFAULT_QQ_CONFIG } from '@shared/types'
import type { Persona, QqStatus } from '@shared/types'

const personas: Persona[] = [
  {
    id: 'persona-1',
    name: 'QQ 助手',
    description: '简洁',
    systemPrompt: '你是一个 QQ 助手。',
    builtin: false
  }
]

const offline: QqStatus = {
  running: false,
  port: null,
  lastError: null,
  lastMessageAt: null,
  handled: 0,
  failed: 0
}

const online: QqStatus = {
  running: true,
  port: 6700,
  lastError: null,
  lastMessageAt: Date.now(),
  handled: 3,
  failed: 1
}

function setup(status: QqStatus = offline, onSave?: ReturnType<typeof vi.fn>) {
  const save =
    onSave ??
    vi.fn().mockResolvedValue({
      running: true,
      port: 6700,
      lastError: null,
      lastMessageAt: null,
      handled: 0,
      failed: 0
    })

  render(
    <QqTab
      config={DEFAULT_QQ_CONFIG}
      status={status}
      personas={personas}
      onSave={save}
    />
  )
  return save
}

describe('QqTab', () => {
  it('展示运行状态', () => {
    setup(online)

    expect(screen.getByText('运行中 · 127.0.0.1:6700')).not.toBeNull()
    expect(screen.getByText('3')).not.toBeNull()
    expect(screen.getByText('1')).not.toBeNull()
  })

  it('保存时提交表单字段', async () => {
    const user = userEvent.setup()
    const save = setup()

    await user.click(screen.getByRole('switch', { name: '启用 QQ 接入' }))
    const tokenInput = screen.getByLabelText('Access Token')
    await user.clear(tokenInput)
    await user.type(tokenInput, 'secret')
    const portInput = screen.getByLabelText('本地监听端口')
    await user.clear(portInput)
    await user.type(portInput, '6701')
    await user.selectOptions(screen.getByLabelText('使用人格'), 'persona-1')
    await user.click(screen.getByText('保存并应用'))

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    expect(save).toHaveBeenCalledWith({
      enabled: true,
      apiBaseUrl: 'http://127.0.0.1:3000',
      accessToken: 'secret',
      listenPort: 6701,
      personaId: 'persona-1'
    })
    expect(await screen.findByText('已保存，正在监听 127.0.0.1:6700')).not.toBeNull()
  })

  it('端口非法时提示且不提交', async () => {
    const user = userEvent.setup()
    const save = setup()

    const portInput = screen.getByLabelText('本地监听端口')
    await user.clear(portInput)
    await user.type(portInput, '70000')
    await user.click(screen.getByText('保存并应用'))

    expect(
      await screen.findByText('监听端口需为 1-65535 之间的整数')
    ).not.toBeNull()
    expect(save).not.toHaveBeenCalled()
  })

  it('保存失败时展示错误信息', async () => {
    const user = userEvent.setup()
    const save = setup(
      offline,
      vi.fn().mockRejectedValue(new Error('请填写正确的 NapCat API 地址'))
    )

    await user.click(screen.getByText('保存并应用'))

    expect(
      await screen.findByText('请填写正确的 NapCat API 地址')
    ).not.toBeNull()
    expect(save).toHaveBeenCalledTimes(1)
  })
})
