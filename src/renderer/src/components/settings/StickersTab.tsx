import { useState, type FormEvent } from 'react'
import type { Sticker, StickerImportResult } from '@shared/types'
import { stickerUrl } from '../../lib/stickerUrl'

export interface StickersTabProps {
  stickers: Sticker[]
  onImport: () => Promise<StickerImportResult>
  onRename: (id: string, name: string) => Promise<Sticker>
  onDelete: (id: string) => Promise<void>
}

interface Notice {
  tone: 'ok' | 'error'
  lines: string[]
}

function messageOf(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback
}

export default function StickersTab({
  stickers,
  onImport,
  onRename,
  onDelete
}: StickersTabProps): JSX.Element {
  const [notice, setNotice] = useState<Notice | null>(null)
  const [busy, setBusy] = useState(false)
  const [renaming, setRenaming] = useState<Sticker | null>(null)
  const [draftName, setDraftName] = useState('')
  const [renameError, setRenameError] = useState<string | null>(null)
  const [confirmingId, setConfirmingId] = useState<string | null>(null)

  const builtin = stickers.filter((sticker) => sticker.source === 'builtin')
  const user = stickers.filter((sticker) => sticker.source === 'user')

  async function handleImport(): Promise<void> {
    if (busy) return
    setBusy(true)
    setNotice(null)
    setRenaming(null)
    setConfirmingId(null)

    try {
      const result = await onImport()
      if (result.imported.length === 0 && result.errors.length === 0) return

      const lines: string[] = []
      if (result.imported.length > 0) {
        lines.push(`已导入 ${result.imported.length} 个表情包`)
      }
      for (const error of result.errors) {
        lines.push(`${error.file}：${error.message}`)
      }
      setNotice({ tone: result.errors.length > 0 ? 'error' : 'ok', lines })
    } catch (error) {
      setNotice({ tone: 'error', lines: [messageOf(error, '导入失败')] })
    } finally {
      setBusy(false)
    }
  }

  function startRename(sticker: Sticker): void {
    setRenaming(sticker)
    setDraftName(sticker.name)
    setRenameError(null)
    setNotice(null)
    setConfirmingId(null)
  }

  async function submitRename(event: FormEvent): Promise<void> {
    event.preventDefault()
    if (!renaming || busy) return

    setBusy(true)
    setRenameError(null)
    try {
      const updated = await onRename(renaming.id, draftName)
      setRenaming(null)
      setNotice({ tone: 'ok', lines: [`已把表情包重命名为「${updated.name}」`] })
    } catch (error) {
      setRenameError(messageOf(error, '改名失败'))
    } finally {
      setBusy(false)
    }
  }

  async function handleDelete(sticker: Sticker): Promise<void> {
    if (busy) return
    setBusy(true)
    setNotice(null)
    try {
      await onDelete(sticker.id)
      setConfirmingId(null)
      setNotice({ tone: 'ok', lines: [`已删除表情包「${sticker.name}」`] })
    } catch (error) {
      setNotice({ tone: 'error', lines: [messageOf(error, '删除失败')] })
    } finally {
      setBusy(false)
    }
  }

  function renderSticker(sticker: Sticker): JSX.Element {
    if (renaming?.id === sticker.id) {
      return (
        <li
          key={sticker.id}
          className="glass-soft rounded-xl p-2"
        >
          <img
            src={stickerUrl(sticker)}
            alt={sticker.name}
            className="mx-auto h-16 w-16 object-contain"
          />
          <form onSubmit={(event) => void submitRename(event)} className="mt-1">
            <input
              aria-label="表情包名称"
              value={draftName}
              maxLength={12}
              onChange={(event) => setDraftName(event.target.value)}
              className="glass-field w-full rounded-lg px-2 py-1 text-xs outline-none"
            />
            {renameError && (
              <p role="status" className="mt-1 text-xs text-danger">
                {renameError}
              </p>
            )}
            <div className="mt-1 flex justify-end gap-1">
              <button
                type="submit"
                disabled={busy}
                className="rounded px-2 py-0.5 text-xs text-accent hover:bg-accent-soft disabled:opacity-50"
              >
                保存
              </button>
              <button
                type="button"
                onClick={() => setRenaming(null)}
                className="rounded px-2 py-0.5 text-xs text-ink-secondary hover:text-ink"
              >
                取消
              </button>
            </div>
          </form>
        </li>
      )
    }

    return (
      <li
        key={sticker.id}
        className="glass-soft group rounded-xl p-2 transition-colors hover:border-[var(--glass-edge-light)]"
      >
        <img
          src={stickerUrl(sticker)}
          alt={sticker.name}
          className="mx-auto h-16 w-16 object-contain"
        />
        <p className="mt-1 truncate text-center text-xs text-ink-secondary">
          {sticker.name}
        </p>
        {sticker.source === 'user' && (
          <div className="mt-1 flex justify-center gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100">
            {confirmingId === sticker.id ? (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleDelete(sticker)}
                  className="rounded px-1.5 py-0.5 text-xs text-danger hover:bg-accent-soft disabled:opacity-50"
                >
                  确认删除
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmingId(null)}
                  className="rounded px-1.5 py-0.5 text-xs text-ink-secondary hover:text-ink"
                >
                  取消
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  aria-label={`改名 ${sticker.name}`}
                  onClick={() => startRename(sticker)}
                  className="rounded px-1.5 py-0.5 text-xs text-ink-secondary hover:text-ink"
                >
                  改名
                </button>
                <button
                  type="button"
                  aria-label={`删除 ${sticker.name}`}
                  onClick={() => setConfirmingId(sticker.id)}
                  className="rounded px-1.5 py-0.5 text-xs text-danger hover:bg-accent-soft"
                >
                  删除
                </button>
              </>
            )}
          </div>
        )}
      </li>
    )
  }

  return (
    <div className="flex-1 overflow-y-auto p-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h3 className="text-sm font-medium">表情包</h3>
          <p className="mt-1 text-xs text-ink-tertiary">
            支持 PNG / JPG / GIF / WebP，单个不超过 5MB。
          </p>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleImport()}
          className="glass-field interactive rounded-lg px-3 py-1.5 text-sm hover:text-ink disabled:opacity-50"
        >
          导入表情包
        </button>
      </div>

      {notice && (
        <div
          role="status"
          className={`mt-3 rounded-xl border px-3 py-2 text-xs ${
            notice.tone === 'error'
              ? 'border-danger bg-[rgba(163,59,43,0.06)] text-danger'
              : 'border-line bg-accent-soft text-ink-secondary'
          }`}
        >
          {notice.lines.map((line, index) => (
            <p key={index}>{line}</p>
          ))}
        </div>
      )}

      <section aria-labelledby="builtin-sticker-heading" className="mt-5">
        <h4
          id="builtin-sticker-heading"
          className="text-xs font-medium text-ink-secondary"
        >
          内置表情
        </h4>
        <ul className="mt-2 grid grid-cols-5 gap-2">
          {builtin.map(renderSticker)}
        </ul>
      </section>

      <section aria-labelledby="user-sticker-heading" className="mt-5">
        <h4
          id="user-sticker-heading"
          className="text-xs font-medium text-ink-secondary"
        >
          我的表情
        </h4>
        {user.length === 0 ? (
          <p className="mt-2 text-xs text-ink-tertiary">还没有导入表情包</p>
        ) : (
          <ul className="mt-2 grid grid-cols-5 gap-2">
            {user.map(renderSticker)}
          </ul>
        )}
      </section>
    </div>
  )
}
