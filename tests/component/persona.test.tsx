// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import ChatHeader from '@renderer/components/ChatHeader'
import type { Persona } from '@shared/types'

const personas: Persona[] = [
  {
    id: 'builtin:general',
    name: '通用助手',
    description: '',
    systemPrompt: '你是助手',
    builtin: true
  },
  {
    id: 'p1',
    name: '我的写手',
    description: '',
    systemPrompt: '你是写手',
    builtin: false
  }
]

describe('ChatHeader 人格下拉', () => {
  it('展示不使用人格与全部人格', async () => {
    const user = userEvent.setup()
    render(
      <ChatHeader
        collapsed={false}
        title="新对话"
        profiles={[]}
        activeProfileId={null}
        personas={personas}
        currentPersonaId={null}
        onToggleSidebar={vi.fn()}
        onChangeProfile={vi.fn()}
        onChangePersona={vi.fn()}
        onOpenSettings={vi.fn()}
        onOpenAppearance={vi.fn()}
        wallpapers={[]}
        wallpaperSelection={null}
        hasConversation
        onApplyWallpaper={vi.fn()}
        memoryCount={0}
        memoryDisabled={false}
        onOpenMemory={vi.fn()}
      />
    )

    const trigger = screen.getByLabelText('选择人格')
    expect(trigger.textContent).toContain('不使用人格')

    await user.click(trigger)

    expect(screen.getByRole('option', { name: '不使用人格' })).toBeTruthy()
    expect(screen.getByRole('option', { name: '通用助手' })).toBeTruthy()
    expect(screen.getByRole('option', { name: '我的写手' })).toBeTruthy()
  })

  it('选择人格后回调 id，选择不使用人格回调 null', async () => {
    const user = userEvent.setup()
    const onChangePersona = vi.fn()

    render(
      <ChatHeader
        collapsed={false}
        title="新对话"
        profiles={[]}
        activeProfileId={null}
        personas={personas}
        currentPersonaId="p1"
        onToggleSidebar={vi.fn()}
        onChangeProfile={vi.fn()}
        onChangePersona={onChangePersona}
        onOpenSettings={vi.fn()}
        onOpenAppearance={vi.fn()}
        wallpapers={[]}
        wallpaperSelection={null}
        hasConversation
        onApplyWallpaper={vi.fn()}
        memoryCount={0}
        memoryDisabled={false}
        onOpenMemory={vi.fn()}
      />
    )

    await user.click(screen.getByLabelText('选择人格'))
    await user.click(screen.getByRole('option', { name: '通用助手' }))
    expect(onChangePersona).toHaveBeenCalledWith('builtin:general')

    await user.click(screen.getByLabelText('选择人格'))
    await user.click(screen.getByRole('option', { name: '不使用人格' }))
    expect(onChangePersona).toHaveBeenCalledWith(null)
  })

  it('人格被删除时显示占位项', async () => {
    const user = userEvent.setup()
    render(
      <ChatHeader
        collapsed={false}
        title="新对话"
        profiles={[]}
        activeProfileId={null}
        personas={personas}
        currentPersonaId="gone"
        onToggleSidebar={vi.fn()}
        onChangeProfile={vi.fn()}
        onChangePersona={vi.fn()}
        onOpenSettings={vi.fn()}
        onOpenAppearance={vi.fn()}
        wallpapers={[]}
        wallpaperSelection={null}
        hasConversation
        onApplyWallpaper={vi.fn()}
        memoryCount={0}
        memoryDisabled={false}
        onOpenMemory={vi.fn()}
      />
    )

    expect(screen.getByLabelText('选择人格').textContent).toContain('人格已删除')

    await user.click(screen.getByLabelText('选择人格'))
    expect(screen.getByRole('option', { name: '人格已删除' })).toBeTruthy()
  })
})
