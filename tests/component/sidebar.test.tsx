// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import Sidebar from '@renderer/components/Sidebar'
import type { ConversationSummary } from '@shared/types'

const conversations: ConversationSummary[] = [
  { id: 'c1', title: '写周报', updatedAt: 2, profileId: 'p1', personaId: null },
  { id: 'c2', title: '解释代码', updatedAt: 1, profileId: 'p1', personaId: null }
]

function setup(overrides: Partial<React.ComponentProps<typeof Sidebar>> = {}) {
  const props = {
    collapsed: false,
    conversations,
    currentId: 'c1',
    onCreate: vi.fn(),
    onSelect: vi.fn(),
    onRename: vi.fn(),
    onDelete: vi.fn(),
    diaryOpen: false,
    onOpenDiary: vi.fn(),
    graphOpen: false,
    onOpenGraph: vi.fn(),
    onOpenSettings: vi.fn(),
    ...overrides
  }
  render(<Sidebar {...props} />)
  return props
}

describe('Sidebar', () => {
  it('渲染会话标题与选中态', () => {
    setup()

    expect(screen.getByText('写周报')).not.toBeNull()
    expect(screen.getByText('解释代码')).not.toBeNull()
    expect(
      screen.getByText('写周报').closest('button')?.getAttribute('aria-current')
    ).toBe('page')
  })

  it('收起时只显示首字', () => {
    setup({ collapsed: true })

    expect(screen.queryByText('写周报')).toBeNull()
    expect(screen.getByText('写')).not.toBeNull()
  })

  it('点击会话触发 onSelect', async () => {
    const user = userEvent.setup()
    const props = setup()

    await user.click(screen.getByText('解释代码'))

    expect(props.onSelect).toHaveBeenCalledWith('c2')
  })

  it('点击新建对话触发 onCreate', async () => {
    const user = userEvent.setup()
    const props = setup()

    await user.click(screen.getByLabelText('新建对话'))

    expect(props.onCreate).toHaveBeenCalledTimes(1)
  })

  it('通过更多菜单重命名会话', async () => {
    const user = userEvent.setup()
    const props = setup()

    await user.click(screen.getByLabelText('会话操作：写周报'))
    await user.click(screen.getByText('重命名'))
    const input = screen.getByLabelText('重命名会话')
    await user.clear(input)
    await user.type(input, '新标题{Enter}')

    expect(props.onRename).toHaveBeenCalledWith('c1', '新标题')
  })

  it('删除会话需确认', async () => {
    const user = userEvent.setup()
    const props = setup()
    const confirm = vi.spyOn(window, 'confirm')

    confirm.mockReturnValue(false)
    await user.click(screen.getByLabelText('会话操作：写周报'))
    await user.click(screen.getByText('删除'))
    expect(props.onDelete).not.toHaveBeenCalled()

    confirm.mockReturnValue(true)
    await user.click(screen.getByLabelText('会话操作：写周报'))
    await user.click(screen.getByText('删除'))
    expect(props.onDelete).toHaveBeenCalledWith('c1')

    confirm.mockRestore()
  })

  it('点击设置触发 onOpenSettings', async () => {
    const user = userEvent.setup()
    const props = setup()

    await user.click(screen.getByLabelText('打开设置'))

    expect(props.onOpenSettings).toHaveBeenCalledTimes(1)
  })
})
