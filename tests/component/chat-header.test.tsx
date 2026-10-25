// @vitest-environment jsdom
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import ChatHeader from '@renderer/components/ChatHeader'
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
    temperature: 0.7
  }
]

function setup(overrides: Partial<React.ComponentProps<typeof ChatHeader>> = {}) {
  const props = {
    collapsed: false,
    title: '写周报',
    profiles,
    activeProfileId: 'p1',
    personas: [],
    currentPersonaId: null,
    onToggleSidebar: vi.fn(),
    onChangeProfile: vi.fn(),
    onChangePersona: vi.fn(),
    onOpenSettings: vi.fn(),
    onOpenAppearance: vi.fn(),
    wallpapers: [],
    wallpaperSelection: null,
    hasConversation: true,
    onApplyWallpaper: vi.fn().mockResolvedValue(undefined),
    memoryCount: 0,
    memoryDisabled: false,
    onOpenMemory: vi.fn(),
    ...overrides
  }
  render(<ChatHeader {...props} />)
  return props
}

describe('ChatHeader', () => {
  it('显示标题与当前模型', () => {
    setup()

    expect(screen.getByText('写周报')).not.toBeNull()
    expect(screen.getByLabelText('选择模型').textContent).toContain('DeepSeek')
  })

  it('切换模型触发 onChangeProfile', async () => {
    const user = userEvent.setup()
    const props = setup()

    await user.click(screen.getByLabelText('选择模型'))
    await user.click(screen.getByRole('option', { name: '本地模型' }))

    expect(props.onChangeProfile).toHaveBeenCalledWith('p2')
  })

  it('无模型配置时显示添加入口', async () => {
    const user = userEvent.setup()
    const props = setup({ profiles: [], activeProfileId: null })

    expect(screen.queryByLabelText('选择模型')).toBeNull()
    await user.click(screen.getByText('添加模型'))

    expect(props.onOpenSettings).toHaveBeenCalledTimes(1)
  })

  it('侧栏切换按钮文案随状态变化', async () => {
    const user = userEvent.setup()
    const props = setup()

    await user.click(screen.getByLabelText('收起侧栏'))
    expect(props.onToggleSidebar).toHaveBeenCalledTimes(1)
  })

  it('显示记忆入口并可打开', async () => {
    const user = userEvent.setup()
    const props = setup({ memoryCount: 3 })

    const button = screen.getByRole('button', { name: '打开记忆' })
    expect(button.textContent).toContain('3')

    await user.click(button)
    expect(props.onOpenMemory).toHaveBeenCalledTimes(1)
  })

  it('壁纸菜单可一键切换并跟随默认', async () => {
    const user = userEvent.setup()
    const props = setup({
      wallpapers: [{ id: 'w1', name: '海边', file: 'a.png', createdAt: 1 }],
      wallpaperSelection: { source: 'file', ref: 'w1' }
    })

    await user.click(screen.getByRole('button', { name: '更换壁纸' }))
    expect(screen.getByRole('menuitemradio', { name: '海边' }).getAttribute('aria-checked')).toBe(
      'true'
    )

    await user.click(screen.getByRole('menuitemradio', { name: '跟随全局默认' }))
    await waitFor(() => expect(props.onApplyWallpaper).toHaveBeenCalledWith(null))
  })

  it('壁纸菜单可打开外观设置', async () => {
    const user = userEvent.setup()
    const props = setup()

    await user.click(screen.getByRole('button', { name: '更换壁纸' }))
    await user.click(screen.getByRole('menuitem', { name: /打开外观设置/ }))

    expect(props.onOpenAppearance).toHaveBeenCalledTimes(1)
  })
})
