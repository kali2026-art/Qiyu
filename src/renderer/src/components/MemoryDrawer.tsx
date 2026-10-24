import { useEffect, useRef, useState } from 'react'
import {
  MEMORY_CONTENT_LIMITS,
  MEMORY_LIMITS,
  type MemoryItem,
  type MemoryItemInput,
  type MemoryKind,
  type MemoryListResult
} from '@shared/types'
import {
  countOfKind,
  memoryContentError,
  memoryContentLength,
  memoryKindLabel
} from '@shared/memory'
import GlassSelect from './GlassSelect'

export interface MemoryDrawerProps {
  open: boolean
  personaName: string | null
  memory: MemoryListResult | null
  error: string | null
  onClose: () => void
  onAdd: (kind: MemoryKind, content: string) => Promise<string | null>
  onUpdate: (id: string, patch: MemoryItemInput) => Promise<string | null>
  onDelete: (id: string) => Promise<void>
  onClear: () => Promise<void>
  onExport: () => Promise<string>
  onRebuild: () => Promise<string>
}

const GROUP_ORDER: MemoryKind[] = ['core', 'detail']

export default function MemoryDrawer({
  open,
  personaName,
  memory,
  error,
  onClose,
  onAdd,
  onUpdate,
  onDelete,
  onClear,
  onExport,
  onRebuild
}: MemoryDrawerProps): JSX.Element | null {
  const closeRef = useRef<HTMLButtonElement | null>(null)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const [kind, setKind] = useState<MemoryKind>('core')
  const [draft, setDraft] = useState('')
  const [addError, setAddError] = useState<string | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editDraft, setEditDraft] = useState('')
  const [editKind, setEditKind] = useState<MemoryKind>('core')
  const [editError, setEditError] = useState<string | null>(null)
  const [confirmClear, setConfirmClear] = useState(false)
  const [confirmRebuild, setConfirmRebuild] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [rebuilding, setRebuilding] = useState(false)
  const [archiveStatus, setArchiveStatus] = useState<string | null>(null)

  async function handleExport(): Promise<void> {
    if (exporting) return
    setExporting(true)
    setArchiveStatus(null)
    try {
      setArchiveStatus(await onExport())
    } finally {
      setExporting(false)
    }
  }

  async function handleRebuild(): Promise<void> {
    if (rebuilding) return
    setRebuilding(true)
    setArchiveStatus(null)
    try {
      setArchiveStatus(await onRebuild())
    } finally {
      setRebuilding(false)
    }
  }

  useEffect(() => {
    if (!open) return
    closeRef.current?.focus()

    function onKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape') onClose()
    }

    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

  useEffect(() => {
    scrollRef.current?.scrollTo?.({ top: 0 })
  }, [personaName])

  useEffect(() => {
    if (open) return
    setDraft('')
    setAddError(null)
    setEditingId(null)
    setEditError(null)
    setConfirmClear(false)
    setConfirmRebuild(false)
    setExporting(false)
    setRebuilding(false)
    setArchiveStatus(null)
  }, [open])

  if (!open) return null

  const limits = memory?.limits ?? MEMORY_LIMITS
  const items = memory?.items ?? []
  const draftError = memoryContentError(kind, draft)
  const coreCount = countOfKind(items, 'core')
  const detailCount = countOfKind(items, 'detail')

  function startEditing(item: MemoryItem): void {
    setEditingId(item.id)
    setEditKind(item.kind)
    setEditDraft(item.content)
    setEditError(null)
  }

  async function submitAdd(): Promise<void> {
    const message = await onAdd(kind, draft)
    if (message) {
      setAddError(message)
      return
    }
    setDraft('')
    setAddError(null)
  }

  async function submitEdit(item: MemoryItem): Promise<void> {
    const message = await onUpdate(item.id, {
      kind: editKind,
      content: editDraft,
      enabled: item.enabled
    })
    if (message) {
      setEditError(message)
      return
    }
    setEditingId(null)
    setEditError(null)
  }

  async function toggleEnabled(item: MemoryItem): Promise<void> {
    await onUpdate(item.id, {
      kind: item.kind,
      content: item.content,
      enabled: !item.enabled
    })
  }

  async function toggleSensitivity(item: MemoryItem): Promise<void> {
    await onUpdate(item.id, {
      kind: item.kind,
      content: item.content,
      enabled: item.enabled,
      sensitivity: item.sensitivity === 'avoid' ? 'normal' : 'avoid'
    })
  }

  return (
    <div
      className="fixed inset-0 z-40 flex animate-fade-in justify-end bg-[rgba(74,58,44,0.20)] backdrop-blur-[3px]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="本会话当前人格的记忆"
        className="glass-strong animate-slide-in-right flex h-full w-[360px] flex-col rounded-l-[26px]"
      >
        <header className="flex h-12 shrink-0 items-center justify-between border-b border-line px-4">
          <h2 className="serif truncate text-sm">
            记忆 · {personaName ?? '不使用人格'}
          </h2>
          <button
            ref={closeRef}
            type="button"
            aria-label="关闭记忆"
            onClick={onClose}
            className="interactive rounded-lg px-2 py-0.5 text-xs text-ink-secondary hover:bg-accent-soft hover:text-ink"
          >
            关闭
          </button>
        </header>

        <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          {memory?.corrupted && (
            <div
              role="alert"
              className="mb-3 rounded-xl border border-danger bg-[rgba(163,59,43,0.06)] p-2.5 text-xs text-danger"
            >
              <p>记忆文件损坏，已按空记忆加载</p>
              <button
                type="button"
                onClick={() => void onClear()}
                className="mt-1 underline"
              >
                清空并重建
              </button>
            </div>
          )}

          {error && (
            <p role="alert" className="mb-3 text-xs text-danger">
              {error}
            </p>
          )}

          {items.length === 0 && !memory?.corrupted ? (
            <p className="text-xs leading-6 text-ink-tertiary">
              每轮对话结束后，值得留下的内容会自动整理到这里。
            </p>
          ) : (
            GROUP_ORDER.map((group) => {
              const groupItems = items
                .filter((item) => item.kind === group)
                .sort((a, b) => b.updatedAt - a.updatedAt)

              return (
                <section key={group} className="mb-4">
                  <h3 className="mb-2 flex items-center justify-between text-xs text-ink-secondary">
                    <span>{memoryKindLabel(group)}</span>
                    <span>
                      {group === 'core' ? coreCount : detailCount}/{limits[group]}
                    </span>
                  </h3>

                  <ul className="space-y-2">
                    {groupItems.map((item) => (
                      <li
                        key={item.id}
                        className={`glass-soft rounded-xl p-2.5 text-xs ${
                          item.enabled ? '' : 'opacity-50'
                        }`}
                      >
                        {editingId === item.id ? (
                          <div>
                            <textarea
                              aria-label="编辑记忆内容"
                              value={editDraft}
                              onChange={(event) => setEditDraft(event.target.value)}
                              rows={3}
                              className="glass-field w-full resize-none rounded-lg px-2 py-1 text-xs outline-none"
                            />
                            <div className="mt-1 flex items-center gap-2">
                              <GlassSelect
                                ariaLabel="编辑记忆类型"
                                value={editKind}
                                onChange={(value) => setEditKind(value as MemoryKind)}
                                size="xs"
                                options={[
                                  { value: 'core', label: '核心' },
                                  { value: 'detail', label: '细节' }
                                ]}
                              />
                              <span className="ml-auto text-ink-tertiary">
                                {memoryContentLength(editDraft)}/{MEMORY_CONTENT_LIMITS[editKind]}
                              </span>
                              <button
                                type="button"
                                onClick={() => void submitEdit(item)}
                                className="text-accent"
                              >
                                保存
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingId(null)}
                                className="text-ink-secondary"
                              >
                                取消
                              </button>
                            </div>
                            {editError && (
                              <p role="alert" className="mt-1 text-danger">
                                {editError}
                              </p>
                            )}
                          </div>
                        ) : (
                          <div>
                            <p className="break-words leading-5">{item.content}</p>
                            <div className="mt-1 flex items-center gap-2 text-ink-tertiary">
                              <span>{item.source === 'auto' ? '自动整理' : '手动添加'}</span>
                              {item.sensitivity === 'avoid' && (
                                <span className="text-danger">不主动提</span>
                              )}
                              <label className="ml-auto flex items-center gap-1">
                                <input
                                  type="checkbox"
                                  aria-label={`${
                                    item.enabled ? '停用' : '启用'
                                  }记忆：${item.content}`}
                                  checked={item.enabled}
                                  onChange={() => void toggleEnabled(item)}
                                  className="glass-check"
                                />
                                启用
                              </label>
                              <button
                                type="button"
                                aria-label={`${
                                  item.sensitivity === 'avoid'
                                    ? '恢复主动提起'
                                    : '不再主动提起'
                                }：${item.content}`}
                                onClick={() => void toggleSensitivity(item)}
                                className={
                                  item.sensitivity === 'avoid' ? 'text-accent' : ''
                                }
                              >
                                {item.sensitivity === 'avoid' ? '恢复提起' : '别主动提'}
                              </button>
                              <button
                                type="button"
                                aria-label={`编辑记忆：${item.content}`}
                                onClick={() => startEditing(item)}
                              >
                                编辑
                              </button>
                              <button
                                type="button"
                                aria-label={`删除记忆：${item.content}`}
                                onClick={() => void onDelete(item.id)}
                                className="hover:text-danger"
                              >
                                删除
                              </button>
                            </div>
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                </section>
              )
            })
          )}

          <section className="mt-4 border-t border-line pt-3">
            <div className="flex items-center gap-2">
              <GlassSelect
                ariaLabel="记忆类型"
                value={kind}
                onChange={(value) => setKind(value as MemoryKind)}
                size="xs"
                className="shrink-0"
                options={[
                  { value: 'core', label: '核心' },
                  { value: 'detail', label: '细节' }
                ]}
              />
              <input
                aria-label="添加一条记忆"
                value={draft}
                onChange={(event) => {
                  setDraft(event.target.value)
                  setAddError(null)
                }}
                placeholder="添加一条记忆"
                className="glass-sunken min-w-0 flex-1 rounded-lg px-2 py-1 text-xs outline-none"
              />
              <button
                type="button"
                onClick={() => void submitAdd()}
                disabled={Boolean(draftError)}
                className="interactive rounded-lg bg-[linear-gradient(142deg,#d1845b,#a8573a)] px-2.5 py-1 text-xs text-[#fff8f3] shadow-[4px_4px_11px_rgba(168,110,80,0.42),-3px_-3px_9px_rgba(255,255,255,0.7)] disabled:opacity-40 disabled:shadow-none"
              >
                添加
              </button>
            </div>
            <div className="mt-1 flex items-center justify-between text-[11px] text-ink-tertiary">
              <span>{draft.trim() ? draftError ?? '' : ''}</span>
              <span>
                {memoryContentLength(draft)}/{MEMORY_CONTENT_LIMITS[kind]}
              </span>
            </div>
            {addError && (
              <p role="alert" className="mt-1 text-[11px] text-danger">
                {addError}
              </p>
            )}
          </section>
        </div>

        <footer className="shrink-0 border-t border-line px-4 py-3 text-[11px] leading-5 text-ink-tertiary">
          <div className="flex items-center justify-between">
            {confirmClear ? (
              <>
                <span>清空当前人格的全部记忆？</span>
                <span className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmClear(false)
                      void onClear()
                    }}
                    className="text-danger"
                  >
                    确认清空
                  </button>
                  <button type="button" onClick={() => setConfirmClear(false)}>
                    取消
                  </button>
                </span>
              </>
            ) : confirmRebuild ? (
              <>
                <span>用 Markdown 档案覆盖全部记忆？</span>
                <span className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmRebuild(false)
                      void handleRebuild()
                    }}
                    className="text-accent"
                  >
                    确认重建
                  </button>
                  <button type="button" onClick={() => setConfirmRebuild(false)}>
                    取消
                  </button>
                </span>
              </>
            ) : (
              <>
                <span>只影响当前人格</span>
                <span className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmRebuild(true)
                      setArchiveStatus(null)
                    }}
                    disabled={rebuilding}
                    className="text-ink-secondary hover:text-ink-primary disabled:opacity-40"
                  >
                    重建索引
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExport()}
                    disabled={exporting}
                    className="text-ink-secondary hover:text-ink-primary disabled:opacity-40"
                  >
                    {exporting ? '导出中…' : '导出档案'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClear(true)}
                    disabled={items.length === 0}
                    className="text-ink-secondary hover:text-danger disabled:opacity-40"
                  >
                    清空记忆
                  </button>
                </span>
              </>
            )}
          </div>
          {archiveStatus && <p className="mt-1 text-ink-secondary">{archiveStatus}</p>}
          <p className="mt-1">
            记忆只属于当前会话的当前人格，最长保留 60 条核心与 300 条细节。
          </p>
        </footer>
      </aside>
    </div>
  )
}
