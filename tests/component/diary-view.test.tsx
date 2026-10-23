// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import DiaryView from '@renderer/components/DiaryView'
import type { DiaryEntry, Persona } from '@shared/types'

const personas: Persona[] = [
  {
    id: 'p1',
    name: '林深',
    description: '安静的朋友',
    systemPrompt: '你是林深。',
    builtin: false
  }
]

function today(): string {
  const now = new Date()
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

function entry(overrides: Partial<DiaryEntry> = {}): DiaryEntry {
  return {
    id: 'd1',
    personaId: null,
    date: '2026-10-20',
    title: '安静的下午',
    content: '今天聊了很多关于工作的事。\n也聊了一点天气。',
    conversationIds: ['c1'],
    messageCount: 4,
    lastMessageAt: 100,
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  }
}

function setup(overrides: Partial<React.ComponentProps<typeof DiaryView>> = {}) {
  const props = {
    personas,
    personaId: null,
    entries: [entry()],
    loading: false,
    error: null,
    onClose: vi.fn(),
    onChangePersona: vi.fn(),
    onGenerate: vi.fn(async () => null),
    onSave: vi.fn(async () => null),
    onDelete: vi.fn(async () => {}),
    ...overrides
  }
  render(<DiaryView {...props} />)
  return props
}

describe('DiaryView', () => {
  it('没有日记时显示空状态', () => {
    setup({ entries: [] })

    expect(
      screen.getByText('还没有日记。聊过天后，这里会出现属于这个人格的日记。')
    ).not.toBeNull()
    expect(screen.getByText('选择左侧的一篇日记查看。')).not.toBeNull()
  })

  it('加载中且无内容时显示加载文案', () => {
    setup({ entries: [], loading: true })

    expect(screen.getByText('正在加载日记…')).not.toBeNull()
    expect(
      screen.queryByText('还没有日记。聊过天后，这里会出现属于这个人格的日记。')
    ).toBeNull()
  })

  it('默认选中最新的日记并展示正文', () => {
    setup({
      entries: [
        entry({ id: 'd2', date: '2026-10-20', title: '今天的事', content: '第一段\n第二段' }),
        entry({ id: 'd1', date: '2026-10-19', title: '昨天的事', content: '昨天的正文' })
      ]
    })

    expect(screen.getByRole('heading', { name: '今天的事' })).not.toBeNull()
    expect(screen.getByText('第一段')).not.toBeNull()
    expect(screen.getByText('第二段')).not.toBeNull()
    expect(screen.queryByText('昨天的正文')).toBeNull()
  })

  it('点击日期切换选中的日记', async () => {
    const user = userEvent.setup()
    setup({
      entries: [
        entry({ id: 'd2', date: '2026-10-20', title: '今天的事', content: '今天的正文' }),
        entry({ id: 'd1', date: '2026-10-19', title: '昨天的事', content: '昨天的正文' })
      ]
    })

    await user.click(screen.getByText('昨天的事'))

    expect(screen.getByRole('heading', { name: '昨天的事' })).not.toBeNull()
    expect(screen.getByText('昨天的正文')).not.toBeNull()
  })

  it('点击写今天的日记按今天的日期生成', async () => {
    const user = userEvent.setup()
    const props = setup({ entries: [] })

    await user.click(screen.getByRole('button', { name: '写今天的日记' }))

    expect(props.onGenerate).toHaveBeenCalledWith(today())
  })

  it('生成失败时展示返回的提示', async () => {
    const user = userEvent.setup()
    setup({
      entries: [],
      onGenerate: vi.fn(async () => '这一天还没有足够的对话')
    })

    await user.click(screen.getByRole('button', { name: '写今天的日记' }))

    expect(await screen.findByText('这一天还没有足够的对话')).not.toBeNull()
  })

  it('错误信息以 alert 形式展示', () => {
    setup({ error: '日记加载失败' })

    expect(screen.getByRole('alert').textContent).toBe('日记加载失败')
  })

  it('编辑后保存写回标题、正文与心情', async () => {
    const user = userEvent.setup()
    const props = setup()

    await user.click(screen.getByRole('button', { name: '编辑' }))
    const title = screen.getByLabelText('日记标题')
    await user.clear(title)
    await user.type(title, '新的标题')
    const mood = screen.getByLabelText('日记心情')
    await user.type(mood, '平静')
    const content = screen.getByLabelText('日记正文')
    await user.clear(content)
    await user.type(content, '新的正文')
    await user.click(screen.getByRole('button', { name: '保存' }))

    expect(props.onSave).toHaveBeenCalledWith({
      date: '2026-10-20',
      title: '新的标题',
      content: '新的正文',
      mood: '平静'
    })
  })

  it('标题为空时不提交', async () => {
    const user = userEvent.setup()
    const props = setup()

    await user.click(screen.getByRole('button', { name: '编辑' }))
    await user.clear(screen.getByLabelText('日记标题'))
    await user.click(screen.getByRole('button', { name: '保存' }))

    expect(props.onSave).not.toHaveBeenCalled()
    expect(screen.getByRole('status').textContent).toBe('标题不能为空')
  })

  it('删除需要确认', async () => {
    const user = userEvent.setup()
    const props = setup()
    const confirm = vi.spyOn(window, 'confirm')

    confirm.mockReturnValue(false)
    await user.click(screen.getByRole('button', { name: '删除' }))
    expect(props.onDelete).not.toHaveBeenCalled()

    confirm.mockReturnValue(true)
    await user.click(screen.getByRole('button', { name: '删除' }))
    expect(props.onDelete).toHaveBeenCalledWith('2026-10-20')
    expect(confirm).toHaveBeenCalledWith('删除「安静的下午」这篇日记？此操作不可恢复。')

    confirm.mockRestore()
  })

  it('切换人格返回人格 id，默认助手返回 null', async () => {
    const user = userEvent.setup()
    const props = setup()

    await user.click(screen.getByLabelText('选择日记所属人格'))
    await user.click(screen.getByRole('option', { name: '林深' }))
    expect(props.onChangePersona).toHaveBeenLastCalledWith('p1')

    await user.click(screen.getByLabelText('选择日记所属人格'))
    await user.click(screen.getByRole('option', { name: '默认助手' }))
    expect(props.onChangePersona).toHaveBeenLastCalledWith(null)
  })

  it('显示人格名并可返回对话', async () => {
    const user = userEvent.setup()
    const props = setup({ personaId: 'p1' })

    expect(screen.getByText('林深 的第一人称日记')).not.toBeNull()
    await user.click(screen.getByRole('button', { name: '返回对话' }))

    expect(props.onClose).toHaveBeenCalledTimes(1)
  })
})
