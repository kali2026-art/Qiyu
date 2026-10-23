import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent } from 'react'
import { createPortal } from 'react-dom'

export interface GlassSelectOption {
  value: string
  label: string
  /** 连续同组选项会渲染为一个分组标题 */
  group?: string
  disabled?: boolean
}

export interface GlassSelectProps {
  ariaLabel: string
  value: string
  options: GlassSelectOption[]
  onChange: (value: string) => void
  className?: string
  size?: 'xs' | 'sm' | 'md'
  align?: 'start' | 'end'
  disabled?: boolean
}

const SIZE_CLASS: Record<NonNullable<GlassSelectProps['size']>, string> = {
  xs: 'gap-1 rounded-lg px-1.5 py-0.5 text-[11px]',
  sm: 'gap-1.5 rounded-lg px-2 py-1 text-xs',
  md: 'gap-2 rounded-lg px-3 py-1.5 text-sm'
}

interface MenuRect {
  top: number
  left: number
  width: number
}

export default function GlassSelect({
  ariaLabel,
  value,
  options,
  onChange,
  className = '',
  size = 'sm',
  align = 'start',
  disabled = false
}: GlassSelectProps): JSX.Element {
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const [rect, setRect] = useState<MenuRect | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const listId = useId()

  const currentIndex = options.findIndex((option) => option.value === value)
  const currentLabel = currentIndex >= 0 ? options[currentIndex].label : value

  useLayoutEffect(() => {
    if (!open) {
      setRect(null)
      return
    }
    const update = (): void => {
      const node = triggerRef.current
      if (!node) return
      const box = node.getBoundingClientRect()
      const width = Math.min(Math.max(box.width, 148), 288)
      const left =
        align === 'end' ? Math.max(8, box.right - width) : Math.min(box.left, window.innerWidth - width - 8)
      setRect({ top: box.bottom + 6, left, width })
    }
    update()
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => {
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
    }
  }, [open, align])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target as Node
      if (triggerRef.current?.contains(target)) return
      if (menuRef.current?.contains(target)) return
      setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => document.removeEventListener('pointerdown', onPointerDown, true)
  }, [open])

  function openMenu(): void {
    if (disabled) return
    setActive(currentIndex >= 0 ? currentIndex : firstEnabledIndex())
    setOpen(true)
  }

  function closeMenu(restoreFocus = false): void {
    setOpen(false)
    if (restoreFocus) triggerRef.current?.focus()
  }

  function firstEnabledIndex(): number {
    return options.findIndex((option) => !option.disabled)
  }

  function moveActive(step: 1 | -1): void {
    if (options.length === 0) return
    let next = active
    for (let guard = 0; guard < options.length; guard += 1) {
      next = (next + step + options.length) % options.length
      if (!options[next].disabled) {
        setActive(next)
        return
      }
    }
  }

  function commit(index: number): void {
    const option = options[index]
    if (!option || option.disabled) return
    onChange(option.value)
    closeMenu(true)
  }

  function handleKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>): void {
    if (disabled) return

    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault()
        if (!open) openMenu()
        else moveActive(1)
        break
      case 'ArrowUp':
        event.preventDefault()
        if (!open) openMenu()
        else moveActive(-1)
        break
      case 'Home':
        if (!open) break
        event.preventDefault()
        setActive(firstEnabledIndex())
        break
      case 'End':
        if (!open) break
        event.preventDefault()
        setActive(options.length - 1)
        break
      case 'Enter':
      case ' ':
        event.preventDefault()
        if (open) commit(active)
        else openMenu()
        break
      case 'Escape':
        if (!open) break
        event.preventDefault()
        closeMenu(true)
        break
      case 'Tab':
        if (open) closeMenu()
        break
    }
  }

  let lastGroup: string | null = null

  return (
    <div className={`relative ${className}`}>
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={
          open && active >= 0 ? `${listId}-${active}` : undefined
        }
        disabled={disabled}
        onClick={() => (open ? closeMenu() : openMenu())}
        onKeyDown={handleKeyDown}
        className={`glass-field interactive flex w-full items-center text-left text-ink-secondary hover:text-ink disabled:opacity-40 ${
          SIZE_CLASS[size]
        }`}
      >
        <span className="min-w-0 flex-1 truncate">{currentLabel}</span>
        <span
          aria-hidden="true"
          className={`shrink-0 text-[9px] text-ink-tertiary transition-transform duration-200 ${
            open ? 'rotate-180' : ''
          }`}
        >
          ▾
        </span>
      </button>

      {open &&
        rect &&
        createPortal(
          <div
            ref={menuRef}
            className="glass-strong animate-pop-in fixed z-[60] overflow-y-auto rounded-xl p-1 text-xs shadow-[0_28px_60px_-28px_rgba(70,50,32,0.5)]"
            style={{ top: rect.top, left: rect.left, width: rect.width, maxHeight: 292 }}
          >
            <ul role="listbox" id={listId} aria-label={ariaLabel}>
              {options.map((option, index) => {
                const group = option.group ?? null
                const heading = group && group !== lastGroup ? group : null
                lastGroup = group
                const selected = option.value === value
                const isActive = index === active

                return [
                  heading && (
                    <li
                      key={`group-${group}`}
                      role="presentation"
                      className="px-2 pb-0.5 pt-1.5 text-[10px] tracking-wide text-ink-tertiary first:pt-0.5"
                    >
                      {heading}
                    </li>
                  ),
                  <li
                    key={option.value}
                    id={`${listId}-${index}`}
                    role="option"
                    aria-selected={selected}
                    aria-disabled={option.disabled || undefined}
                    onClick={() => commit(index)}
                    onPointerEnter={() => {
                      if (!option.disabled) setActive(index)
                    }}
                    className={`flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 transition-colors ${
                      option.disabled
                        ? 'cursor-not-allowed text-ink-tertiary opacity-40'
                        : selected
                          ? 'bg-accent-soft text-ink'
                          : isActive
                            ? 'bg-[rgba(255,255,255,0.62)] text-ink'
                            : 'text-ink-secondary'
                    }`}
                  >
                    <span className="min-w-0 flex-1 truncate">{option.label}</span>
                    {selected && (
                      <span aria-hidden="true" className="text-[10px] text-accent">
                        ✓
                      </span>
                    )}
                  </li>
                ]
              })}
            </ul>
          </div>,
          document.body
        )}
    </div>
  )
}
