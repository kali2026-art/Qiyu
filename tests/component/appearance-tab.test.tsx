// @vitest-environment jsdom
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import AppearanceTab from '@renderer/components/settings/AppearanceTab'
import type { WallpaperAsset } from '@shared/types'
import { DEFAULT_WALLPAPER_SETTINGS, WALLPAPER_BLUR_MAX } from '@shared/types'
import { WALLPAPER_PRESETS } from '@shared/wallpapers'

const assets: WallpaperAsset[] = [
  { id: 'asset-1', name: '暖色', file: 'a.png', createdAt: 1 },
  { id: 'asset-2', name: '海边', file: 'b.png', createdAt: 2 }
]

const EMPTY = { imported: [], errors: [] }

function setup(overrides: Partial<React.ComponentProps<typeof AppearanceTab>> = {}) {
  const props = {
    assets,
    settings: DEFAULT_WALLPAPER_SETTINGS,
    defaultSelection: null,
    conversationSelection: null,
    usage: {},
    hasConversation: true,
    onImport: vi.fn().mockResolvedValue(EMPTY),
    onRename: vi.fn().mockResolvedValue(assets[0]),
    onDelete: vi.fn().mockResolvedValue(undefined),
    onApplyToConversation: vi.fn().mockResolvedValue(undefined),
    onSetDefault: vi.fn().mockResolvedValue(undefined),
    onChangeSettings: vi.fn(),
    onResetSettings: vi.fn(),
    ...overrides
  }
  render(<AppearanceTab {...props} />)
  return props
}

describe('AppearanceTab', () => {
  it('有对话时默认作用于当前对话并提示跟随全局默认', () => {
    setup()

    expect(screen.getByText('背景壁纸')).not.toBeNull()
    expect(
      screen.getByRole('button', { name: '当前对话' }).getAttribute('aria-pressed')
    ).toBe('true')
    expect(screen.getByText('当前对话跟随全局默认')).not.toBeNull()
  })

  it('没有对话时只提供全局默认', () => {
    setup({ hasConversation: false, defaultSelection: { source: 'preset', ref: 'dawn' } })

    expect(screen.queryByRole('button', { name: '当前对话' })).toBeNull()
    expect(screen.getByText('新对话默认使用此壁纸')).not.toBeNull()
  })

  it('选择内置渐变时应用到当前对话', async () => {
    const user = userEvent.setup()
    const props = setup()
    const preset = WALLPAPER_PRESETS[0]

    await user.click(screen.getByRole('button', { name: preset.name }))

    await waitFor(() =>
      expect(props.onApplyToConversation).toHaveBeenCalledWith({
        source: 'preset',
        ref: preset.id
      })
    )
    expect(props.onSetDefault).not.toHaveBeenCalled()
  })

  it('切换到全局默认后选择图片写入默认值', async () => {
    const user = userEvent.setup()
    const props = setup()

    await user.click(screen.getByRole('button', { name: '全局默认' }))
    await user.click(screen.getByRole('button', { name: '暖色' }))

    await waitFor(() =>
      expect(props.onSetDefault).toHaveBeenCalledWith({
        source: 'file',
        ref: 'asset-1'
      })
    )
    expect(props.onApplyToConversation).not.toHaveBeenCalled()
  })

  it('当前对话选择「跟随默认」时清空独立壁纸', async () => {
    const user = userEvent.setup()
    const props = setup({
      conversationSelection: { source: 'preset', ref: 'dawn' }
    })

    await user.click(screen.getByRole('button', { name: '跟随默认' }))

    await waitFor(() => expect(props.onApplyToConversation).toHaveBeenCalledWith(null))
  })

  it('导入成功后自动选用第一张并提示', async () => {
    const user = userEvent.setup()
    const props = setup({
      onImport: vi.fn().mockResolvedValue({
        imported: [{ id: 'asset-3', name: '新壁纸', file: 'c.png', createdAt: 3 }],
        errors: []
      })
    })

    await user.click(screen.getByRole('button', { name: '导入图片' }))

    await waitFor(() =>
      expect(props.onApplyToConversation).toHaveBeenCalledWith({
        source: 'file',
        ref: 'asset-3'
      })
    )
    const status = await screen.findByRole('status')
    expect(status.textContent).toContain('已导入并选用「新壁纸」')
  })

  it('导入失败时展示错误文案', async () => {
    const user = userEvent.setup()
    setup({
      onImport: vi.fn().mockResolvedValue({
        imported: [],
        errors: [{ file: 'a.bmp', message: '仅支持 PNG、JPG、WebP 格式' }]
      })
    })

    await user.click(screen.getByRole('button', { name: '导入图片' }))

    const status = await screen.findByRole('status')
    expect(status.textContent).toContain('a.bmp：仅支持 PNG、JPG、WebP 格式')
  })

  it('删除壁纸需要二次确认', async () => {
    const user = userEvent.setup()
    const props = setup()

    await user.click(screen.getByRole('button', { name: '删除 暖色' }))
    expect(props.onDelete).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: '确认删除' }))

    await waitFor(() => expect(props.onDelete).toHaveBeenCalledWith('asset-1'))
    const status = await screen.findByRole('status')
    expect(status.textContent).toContain('已删除壁纸「暖色」')
  })

  it('删除被引用的壁纸时展示错误', async () => {
    const user = userEvent.setup()
    setup({
      onDelete: vi.fn().mockRejectedValue(new Error('该壁纸正被 2 个对话使用，请先解除引用'))
    })

    await user.click(screen.getByRole('button', { name: '删除 暖色' }))
    await user.click(screen.getByRole('button', { name: '确认删除' }))

    const status = await screen.findByRole('status')
    expect(status.textContent).toContain('该壁纸正被 2 个对话使用，请先解除引用')
  })

  it('空壁纸库展示占位文案', () => {
    setup({ assets: [] })
    expect(screen.getByText('还没有导入壁纸')).not.toBeNull()
  })

  it('展示壁纸被引用次数', () => {
    setup({ usage: { 'asset-1': 2 } })

    expect(screen.getByText('被 2 处使用')).not.toBeNull()
    expect(screen.getAllByText(/处使用/)).toHaveLength(1)
  })

  it('重命名壁纸后提示新名称', async () => {
    const user = userEvent.setup()
    const props = setup({
      onRename: vi
        .fn()
        .mockResolvedValue({ id: 'asset-1', name: '新暖色', file: 'a.png', createdAt: 1 })
    })

    await user.click(screen.getByRole('button', { name: '改名 暖色' }))
    const input = screen.getByLabelText('壁纸名称 暖色')
    await user.clear(input)
    await user.type(input, '新暖色')
    await user.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(props.onRename).toHaveBeenCalledWith('asset-1', '新暖色'))
    const status = await screen.findByRole('status')
    expect(status.textContent).toContain('已把壁纸重命名为「新暖色」')
  })

  it('重命名失败时就地提示错误', async () => {
    const user = userEvent.setup()
    const props = setup({
      onRename: vi.fn().mockRejectedValue(new Error('名称不能为空'))
    })

    await user.click(screen.getByRole('button', { name: '改名 暖色' }))
    await user.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(props.onRename).toHaveBeenCalledWith('asset-1', '暖色'))
    const status = await screen.findByRole('status')
    expect(status.textContent).toContain('名称不能为空')
  })

  it('调整模糊、填充与焦点时回传参数', async () => {
    const user = userEvent.setup()
    const props = setup()

    expect(screen.getByText(`${DEFAULT_WALLPAPER_SETTINGS.blur}px`)).not.toBeNull()

    await user.click(screen.getByRole('button', { name: '适应' }))
    expect(props.onChangeSettings).toHaveBeenCalledWith({ fit: 'contain' })

    await user.click(screen.getByRole('button', { name: '右上' }))
    expect(props.onChangeSettings).toHaveBeenCalledWith({ position: 'top-right' })

    const blur = screen.getByLabelText('模糊强度')
    expect(blur.getAttribute('max')).toBe(String(WALLPAPER_BLUR_MAX))
  })

  it('恢复默认参数按钮触发重置', async () => {
    const user = userEvent.setup()
    const props = setup()

    await user.click(screen.getByRole('button', { name: '恢复默认参数' }))

    expect(props.onResetSettings).toHaveBeenCalledTimes(1)
  })
})
