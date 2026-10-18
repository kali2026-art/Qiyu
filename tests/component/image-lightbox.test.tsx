// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import ImageLightbox from '@renderer/components/ImageLightbox'

describe('ImageLightbox', () => {
  it('打开后焦点落在关闭按钮', () => {
    render(
      <ImageLightbox src="media://images/c1/a.png" alt="生成的图片" onClose={() => {}} />
    )

    expect(document.activeElement).toBe(screen.getByRole('button', { name: '关闭图片' }))
  })

  it('点击关闭按钮触发 onClose', () => {
    const onClose = vi.fn()
    render(<ImageLightbox src="media://images/c1/a.png" alt="生成的图片" onClose={onClose} />)

    fireEvent.click(screen.getByRole('button', { name: '关闭图片' }))

    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('按 Esc 触发 onClose', () => {
    const onClose = vi.fn()
    render(<ImageLightbox src="media://images/c1/a.png" alt="生成的图片" onClose={onClose} />)

    fireEvent.keyDown(screen.getByRole('dialog', { name: '查看图片' }), { key: 'Escape' })

    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
