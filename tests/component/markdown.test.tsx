// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import Markdown from '@renderer/components/Markdown'

describe('Markdown', () => {
  it('渲染 GFM 表格', () => {
    render(<Markdown content={'| 名称 | 数量 |\n| --- | --- |\n| 苹果 | 3 |'} />)

    expect(screen.getByRole('table')).not.toBeNull()
    expect(screen.getByText('苹果')).not.toBeNull()
  })

  it('渲染标题与链接', () => {
    render(<Markdown content={'# 标题\n\n[示例](https://example.com)'} />)

    expect(screen.getByRole('heading', { name: '标题' })).not.toBeNull()

    const link = screen.getByRole('link', { name: '示例' })
    expect(link.getAttribute('target')).toBe('_blank')
    expect(link.getAttribute('rel')).toBe('noreferrer')
  })

  it('代码块显示语言标签与复制按钮', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true
    })

    render(<Markdown content={'```ts\nconst a = 1\n```'} />)

    expect(screen.getByText('ts')).not.toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '复制代码' }))

    await vi.waitFor(() => {
      expect(writeText).toHaveBeenCalledWith('const a = 1')
    })
  })

  it('无语言的代码块显示 text 标签', () => {
    render(<Markdown content={'```\nhello\n```'} />)

    expect(screen.getByText('text')).not.toBeNull()
  })

  it('行内代码不显示复制按钮', () => {
    render(<Markdown content={'这是 `inline` 代码'} />)

    expect(screen.getByText('inline')).not.toBeNull()
    expect(screen.queryByRole('button', { name: '复制代码' })).toBeNull()
  })
})
