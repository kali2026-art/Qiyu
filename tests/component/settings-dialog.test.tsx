// @vitest-environment jsdom
import type { ComponentProps } from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import SettingsDialog from '@renderer/components/SettingsDialog'
import type { ModelProfileView } from '@shared/types'

const profiles: ModelProfileView[] = [
  {
    id: 'p1',
    name: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
    apiKeyMasked: 'sk-****abcd',
    temperature: 0.7
  },
  {
    id: 'p2',
    name: '本地模型',
    baseUrl: 'http://127.0.0.1:1234/v1',
    model: 'qwen2.5',
    apiKeyMasked: '',
    temperature: 0.5,
    maxTokens: 2048
  }
]

function setup(overrides: Partial<ComponentProps<typeof SettingsDialog>> = {}) {
  const props = {
    profiles,
    activeProfileId: 'p1',
    onSave: vi.fn().mockResolvedValue(profiles[0]),
    onDelete: vi.fn().mockResolvedValue(undefined),
    onSetDefault: vi.fn().mockResolvedValue(undefined),
    onTestConnection: vi.fn().mockResolvedValue({ ok: true, message: '连接成功' }),
    onClose: vi.fn(),
    ...overrides
  }
  render(<SettingsDialog {...props} />)
  return props
}

describe('SettingsDialog', () => {
  it('无配置时显示空态与新增表单', async () => {
    const user = userEvent.setup()
    setup({ profiles: [], activeProfileId: null })

    expect(screen.getByText('还没有模型配置')).not.toBeNull()
    expect((screen.getByLabelText('配置名称') as HTMLInputElement).value).toBe('')

    await user.click(screen.getByText('新增配置'))

    expect((screen.getByLabelText('配置名称') as HTMLInputElement).value).toBe('')
  })

  it('新增配置保存表单字段', async () => {
    const user = userEvent.setup()
    const props = setup({ profiles: [], activeProfileId: null })

    await user.type(screen.getByLabelText('配置名称'), 'DeepSeek')
    await user.type(screen.getByLabelText('Base URL'), 'https://api.deepseek.com/v1')
    await user.type(screen.getByLabelText('模型 ID'), 'deepseek-chat')
    await user.type(screen.getByLabelText('API Key'), 'sk-test-1234')
    fireEvent.change(screen.getByLabelText('温度'), { target: { value: '1.2' } })
    await user.type(screen.getByLabelText('最大 tokens'), '2048')
    await user.click(screen.getByText('保存配置'))

    await waitFor(() => expect(props.onSave).toHaveBeenCalledTimes(1))
    expect(props.onSave).toHaveBeenCalledWith({
      name: 'DeepSeek',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
      apiKey: 'sk-test-1234',
      temperature: 1.2,
      maxTokens: 2048
    })
    expect(await screen.findByText('已保存')).not.toBeNull()
  })

  it('编辑已有配置时 API Key 留空不提交', async () => {
    const user = userEvent.setup()
    const props = setup()

    await user.click(screen.getByText('DeepSeek'))

    const apiKeyInput = screen.getByLabelText('API Key') as HTMLInputElement
    expect(apiKeyInput.placeholder).toContain('sk-****abcd')
    expect(apiKeyInput.value).toBe('')

    await user.click(screen.getByText('保存配置'))

    await waitFor(() => expect(props.onSave).toHaveBeenCalledTimes(1))
    const payload = (props.onSave as ReturnType<typeof vi.fn>).mock.calls[0][0]
    expect(payload.id).toBe('p1')
    expect(payload.apiKey).toBeUndefined()
    expect(payload.temperature).toBe(0.7)
  })

  it('测试连接展示返回结果', async () => {
    const user = userEvent.setup()
    const props = setup({
      onTestConnection: vi
        .fn()
        .mockResolvedValue({ ok: false, message: '连接失败（HTTP 401）' })
    })

    await user.click(screen.getByText('DeepSeek'))
    await user.click(screen.getByText('测试连接'))

    expect(await screen.findByText('连接失败（HTTP 401）')).not.toBeNull()
    expect(props.onTestConnection).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'p1', baseUrl: 'https://api.deepseek.com/v1' })
    )
  })

  it('设为默认调用 onSetDefault', async () => {
    const user = userEvent.setup()
    const props = setup()

    await user.click(screen.getByText('本地模型'))
    await user.click(screen.getByText('设为默认'))

    await waitFor(() => expect(props.onSetDefault).toHaveBeenCalledWith('p2'))
  })

  it('删除配置需确认', async () => {
    const user = userEvent.setup()
    const props = setup()
    const confirm = vi.spyOn(window, 'confirm')

    await user.click(screen.getByText('DeepSeek'))

    confirm.mockReturnValue(false)
    await user.click(screen.getByText('删除配置'))
    expect(props.onDelete).not.toHaveBeenCalled()

    confirm.mockReturnValue(true)
    await user.click(screen.getByText('删除配置'))
    await waitFor(() => expect(props.onDelete).toHaveBeenCalledWith('p1'))

    confirm.mockRestore()
  })

  it('按 Esc 关闭弹窗', () => {
    const props = setup()

    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })

    expect(props.onClose).toHaveBeenCalledTimes(1)
  })

  it('顶部四个标签可切换', async () => {
    const user = userEvent.setup()
    setup()

    expect(screen.getAllByRole('tab')).toHaveLength(4)
    expect(
      screen.getByRole('tab', { name: '对话模型' }).getAttribute('aria-selected')
    ).toBe('true')

    await user.click(screen.getByRole('tab', { name: '生图服务' }))

    expect(
      screen.getByRole('tab', { name: '生图服务' }).getAttribute('aria-selected')
    ).toBe('true')
    expect(screen.getByText('生图服务将在后续任务中实现。')).not.toBeNull()
  })
})
