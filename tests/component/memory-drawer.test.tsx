// @vitest-environment jsdom
import type { ComponentProps } from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import MemoryDrawer from '@renderer/components/MemoryDrawer'
import type { MemoryItem, MemoryListResult } from '@shared/types'

const items: MemoryItem[] = [
  {
    id: 'm1',
    kind: 'core',
    content: '用户叫小林',
    source: 'auto',
    enabled: true,
    createdAt: 1,
    updatedAt: 2
  },
  {
    id: 'm2',
    kind: 'detail',
    content: '用户每周五写周报',
    source: 'manual',
    enabled: false,
    createdAt: 1,
    updatedAt: 1
  }
]

function memory(overrides: Partial<MemoryListResult> = {}): MemoryListResult {
  return { items, limits: { core: 60, detail: 300 }, corrupted: false, ...overrides }
}

function setup(overrides: Partial<ComponentProps<typeof MemoryDrawer>> = {}) {
  const props = {
    open: true,
    personaName: '编程搭子',
    memory: memory(),
    error: null,
    onClose: vi.fn(),
    onAdd: vi.fn(async () => null),
    onUpdate: vi.fn(async () => null),
    onDelete: vi.fn(async () => {}),
    onClear: vi.fn(async () => {}),
    onExport: vi.fn(async () => '已导出 1 条记忆到 /tmp/memory-archive'),
    onRebuild: vi.fn(async () => '已按档案同步：新增 1 · 更新 0 · 删除 0'),
    ...overrides
  }
  render(<MemoryDrawer {...props} />)
  return props
}

describe('MemoryDrawer', () => {
  it('显示标题、分组计数与来源标记', () => {
    setup()

    expect(
      screen.getByRole('dialog', { name: '本会话当前人格的记忆' })
    ).not.toBeNull()
    expect(screen.getByText('记忆 · 编程搭子')).not.toBeNull()
    expect(screen.getByText('1/60')).not.toBeNull()
    expect(screen.getByText('1/300')).not.toBeNull()
    expect(screen.getByText('自动整理')).not.toBeNull()
    expect(screen.getByText('手动添加')).not.toBeNull()
  })

  it('无人格时标题显示不使用人格', () => {
    setup({ personaName: null, memory: memory({ items: [] }) })

    expect(screen.getByText('记忆 · 不使用人格')).not.toBeNull()
    expect(
      screen.getByText('每轮对话结束后，值得留下的内容会自动整理到这里。')
    ).not.toBeNull()
  })

  it('损坏时显示提示并可清空重建', async () => {
    const user = userEvent.setup()
    const props = setup({ memory: memory({ items: [], corrupted: true }) })

    expect(screen.getByText('记忆文件损坏，已按空记忆加载')).not.toBeNull()
    await user.click(screen.getByText('清空并重建'))

    expect(props.onClear).toHaveBeenCalledTimes(1)
  })

  it('超限时即时提示并禁用添加', () => {
    setup()

    const input = screen.getByLabelText('添加一条记忆') as HTMLInputElement
    fireEvent.change(input, { target: { value: '一'.repeat(121) } })

    expect(screen.getByText('核心记忆最多 120 字')).not.toBeNull()
    const button = screen.getByRole('button', { name: '添加' }) as HTMLButtonElement
    expect(button.disabled).toBe(true)
  })

  it('添加成功后清空输入', async () => {
    const user = userEvent.setup()
    const props = setup()

    await user.type(screen.getByLabelText('添加一条记忆'), '用户喜欢喝咖啡')
    await user.click(screen.getByRole('button', { name: '添加' }))

    await waitFor(() =>
      expect(props.onAdd).toHaveBeenCalledWith('core', '用户喜欢喝咖啡')
    )
    expect((screen.getByLabelText('添加一条记忆') as HTMLInputElement).value).toBe('')
  })

  it('开关、编辑与删除调用 onUpdate / onDelete', async () => {
    const user = userEvent.setup()
    const props = setup()

    await user.click(screen.getByLabelText('停用记忆：用户叫小林'))
    expect(props.onUpdate).toHaveBeenCalledWith('m1', {
      kind: 'core',
      content: '用户叫小林',
      enabled: false
    })

    await user.click(screen.getByLabelText('编辑记忆：用户叫小林'))
    fireEvent.change(screen.getByLabelText('编辑记忆内容'), {
      target: { value: '用户叫林一' }
    })
    await user.click(screen.getByRole('button', { name: '保存' }))
    expect(props.onUpdate).toHaveBeenLastCalledWith('m1', {
      kind: 'core',
      content: '用户叫林一',
      enabled: true
    })

    await user.click(screen.getByLabelText('删除记忆：用户叫小林'))
    expect(props.onDelete).toHaveBeenCalledWith('m1')
  })

  it('导出档案调用 onExport 并展示结果', async () => {
    const user = userEvent.setup()
    const props = setup()

    await user.click(screen.getByRole('button', { name: '导出档案' }))

    await waitFor(() => expect(props.onExport).toHaveBeenCalledTimes(1))
    expect(
      await screen.findByText('已导出 1 条记忆到 /tmp/memory-archive')
    ).not.toBeNull()
  })

  it('重建索引需要二次确认并展示同步结果', async () => {
    const user = userEvent.setup()
    const props = setup()

    await user.click(screen.getByRole('button', { name: '重建索引' }))
    expect(props.onRebuild).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: '确认重建' }))
    await waitFor(() => expect(props.onRebuild).toHaveBeenCalledTimes(1))
    expect(
      await screen.findByText('已按档案同步：新增 1 · 更新 0 · 删除 0')
    ).not.toBeNull()
  })

  it('清空需要二次确认，Esc 关闭', async () => {
    const user = userEvent.setup()
    const props = setup()

    await user.click(screen.getByRole('button', { name: '清空记忆' }))
    expect(props.onClear).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: '确认清空' }))
    expect(props.onClear).toHaveBeenCalledTimes(1)

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(props.onClose).toHaveBeenCalledTimes(1)
  })
})
