// @vitest-environment jsdom
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import StickersTab from '@renderer/components/settings/StickersTab'
import type {
  Sticker,
  StickerCaptionConfigView,
  StickerImportResult
} from '@shared/types'

const stickers: Sticker[] = [
  { id: 'user-1', name: '开心', source: 'user', file: 'happy.png' }
]

const EMPTY: StickerImportResult = { imported: [], errors: [] }

const CAPTION_CONFIG: StickerCaptionConfigView = {
  enabled: true,
  baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
  model: 'qwen3-vl-plus',
  apiKeyMasked: '',
  configured: false
}

function setup(overrides: Partial<React.ComponentProps<typeof StickersTab>> = {}) {
  const props = {
    stickers,
    captionConfig: CAPTION_CONFIG,
    captionProgress: null,
    onImport: vi.fn().mockResolvedValue(EMPTY),
    onImportFolder: vi.fn().mockResolvedValue(EMPTY),
    onRename: vi.fn().mockResolvedValue({ ...stickers[0], name: '开心2' }),
    onDelete: vi.fn().mockResolvedValue(undefined),
    onCaption: vi.fn().mockResolvedValue(stickers[0]),
    onCaptionAll: vi.fn().mockResolvedValue({ total: 0, done: 0, failed: 0, errors: [] }),
    onUpdateCaption: vi.fn().mockResolvedValue(stickers[0]),
    onSaveCaptionConfig: vi.fn().mockResolvedValue(CAPTION_CONFIG),
    onTestCaption: vi.fn().mockResolvedValue({ ok: true, message: '连接成功' }),
    ...overrides
  }
  render(<StickersTab {...props} />)
  return props
}

function renameFormSave(): HTMLElement {
  const form = screen.getByLabelText('表情包名称').closest('form')
  if (!form) throw new Error('改名表单未渲染')
  return within(form).getByRole('button', { name: '保存' })
}

describe('StickersTab', () => {
  it('只展示我的表情', () => {
    setup()

    expect(screen.getByText('我的表情')).not.toBeNull()
    expect(screen.queryByText('内置表情')).toBeNull()
    expect(screen.getAllByRole('img')).toHaveLength(1)
  })

  it('用 media 协议加载用户表情包', () => {
    setup()

    expect(screen.getByAltText('开心').getAttribute('src')).toBe('media://stickers/user/happy.png')
  })

  it('导入成功后显示数量', async () => {
    const user = userEvent.setup()
    const props = setup({
      onImport: vi.fn().mockResolvedValue({
        imported: [{ id: 'user-2', name: '新表情', source: 'user', file: 'new.png' }],
        errors: []
      })
    })

    await user.click(screen.getByRole('button', { name: '导入表情包' }))

    await waitFor(() => {
      expect(screen.getByText('已导入 1 个表情包')).not.toBeNull()
    })
    expect(props.onImport).toHaveBeenCalledTimes(1)
  })

  it('可以从文件夹批量导入', async () => {
    const user = userEvent.setup()
    const props = setup({
      onImportFolder: vi.fn().mockResolvedValue({
        imported: [
          { id: 'user-2', name: '表情2', source: 'user', file: '2.png' },
          { id: 'user-3', name: '表情3', source: 'user', file: '3.png' }
        ],
        errors: []
      })
    })

    await user.click(screen.getByRole('button', { name: '导入文件夹' }))

    await waitFor(() => {
      expect(screen.getByText('已导入 2 个表情包')).not.toBeNull()
    })
    expect(props.onImportFolder).toHaveBeenCalledTimes(1)
  })

  it('导入失败时逐条展示错误', async () => {
    const user = userEvent.setup()
    setup({
      onImport: vi.fn().mockResolvedValue({
        imported: [],
        errors: [
          { file: 'big.png', message: '文件超过 5MB 限制' },
          { file: 'a.bmp', message: '仅支持 PNG / JPG / GIF / WebP' }
        ]
      })
    })

    await user.click(screen.getByRole('button', { name: '导入表情包' }))

    await waitFor(() => {
      expect(screen.getByText('big.png：文件超过 5MB 限制')).not.toBeNull()
    })
    expect(screen.getByText('a.bmp：仅支持 PNG / JPG / GIF / WebP')).not.toBeNull()
  })

  it('取消选择文件时不显示提示', async () => {
    const user = userEvent.setup()
    setup({ onImport: vi.fn().mockResolvedValue(EMPTY) })

    await user.click(screen.getByRole('button', { name: '导入表情包' }))

    await waitFor(() => {
      expect(screen.queryByRole('status')).toBeNull()
    })
  })

  it('改名提交后关闭表单并显示提示', async () => {
    const user = userEvent.setup()
    const props = setup()

    await user.click(screen.getByLabelText('改名 开心'))
    const input = screen.getByLabelText('表情包名称')
    await user.clear(input)
    await user.type(input, '开心2')
    await user.click(renameFormSave())

    await waitFor(() => {
      expect(props.onRename).toHaveBeenCalledWith('user-1', '开心2')
    })
    await waitFor(() => {
      expect(screen.queryByLabelText('表情包名称')).toBeNull()
    })
    expect(screen.getByText('已把表情包重命名为「开心2」')).not.toBeNull()
  })

  it('改名失败时就地提示且保留表单', async () => {
    const user = userEvent.setup()
    setup({
      onRename: vi.fn().mockRejectedValue(new Error('名称已存在'))
    })

    await user.click(screen.getByLabelText('改名 开心'))
    await user.click(renameFormSave())

    await waitFor(() => {
      expect(screen.getByText('名称已存在')).not.toBeNull()
    })
    expect(screen.getByLabelText('表情包名称')).not.toBeNull()
  })

  it('删除需要二次确认', async () => {
    const user = userEvent.setup()
    const props = setup()

    await user.click(screen.getByLabelText('删除 开心'))
    expect(props.onDelete).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: '确认删除' }))

    await waitFor(() => {
      expect(props.onDelete).toHaveBeenCalledWith('user-1')
    })
  })

  it('取消删除不调用删除动作', async () => {
    const user = userEvent.setup()
    const props = setup()

    await user.click(screen.getByLabelText('删除 开心'))
    await user.click(screen.getByRole('button', { name: '取消' }))

    expect(props.onDelete).not.toHaveBeenCalled()
    expect(screen.getByLabelText('删除 开心')).not.toBeNull()
  })

  it('没有表情包时显示空态', () => {
    setup({ stickers: [] })

    expect(screen.getByText('还没有导入表情包')).not.toBeNull()
    expect(screen.queryByText('开心')).toBeNull()
  })
})
