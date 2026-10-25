import { useState, type FormEvent } from 'react'
import {
  WALLPAPER_BLUR_MAX,
  WALLPAPER_NAME_MAX,
  WALLPAPER_POSITIONS,
  WALLPAPER_SCRIM_MAX,
  WALLPAPER_SCRIM_MIN
} from '@shared/types'
import type {
  WallpaperAsset,
  WallpaperImportResult,
  WallpaperPosition,
  WallpaperSelection,
  WallpaperSettings
} from '@shared/types'
import { WALLPAPER_PRESETS } from '@shared/wallpapers'
import { resolveWallpaper } from '../../lib/wallpaper'
import {
  PRIMARY_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
  messageOf
} from './common'

export interface AppearanceTabProps {
  assets: WallpaperAsset[]
  settings: WallpaperSettings
  defaultSelection: WallpaperSelection | null
  conversationSelection: WallpaperSelection | null
  usage: Record<string, number>
  hasConversation: boolean
  onImport: () => Promise<WallpaperImportResult>
  onRename: (id: string, name: string) => Promise<WallpaperAsset>
  onDelete: (id: string) => Promise<void>
  onApplyToConversation: (selection: WallpaperSelection | null) => Promise<void>
  onSetDefault: (selection: WallpaperSelection | null) => Promise<void>
  onChangeSettings: (patch: Partial<WallpaperSettings>) => void
  onResetSettings: () => void
}

type Scope = 'conversation' | 'default'

const POSITION_LABELS: Record<WallpaperPosition, string> = {
  'top-left': '左上',
  top: '上',
  'top-right': '右上',
  center: '中',
  bottom: '下'
}

interface Notice {
  tone: 'ok' | 'error'
  lines: string[]
}

function sameSelection(
  left: WallpaperSelection | null,
  right: WallpaperSelection | null
): boolean {
  if (!left || !right) return left === right
  return left.source === right.source && left.ref === right.ref
}

export default function AppearanceTab({
  assets,
  settings,
  defaultSelection,
  conversationSelection,
  usage,
  hasConversation,
  onImport,
  onRename,
  onDelete,
  onApplyToConversation,
  onSetDefault,
  onChangeSettings,
  onResetSettings
}: AppearanceTabProps): JSX.Element {
  const [scope, setScope] = useState<Scope>(
    hasConversation ? 'conversation' : 'default'
  )
  const [notice, setNotice] = useState<Notice | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirmingId, setConfirmingId] = useState<string | null>(null)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [draftName, setDraftName] = useState('')
  const [renameError, setRenameError] = useState<string | null>(null)

  const activeSelection =
    scope === 'conversation' ? conversationSelection : defaultSelection
  const followDefault = scope === 'conversation' && !conversationSelection

  async function applyToScope(selection: WallpaperSelection | null): Promise<void> {
    if (scope === 'conversation' && hasConversation) {
      await onApplyToConversation(selection)
    } else {
      await onSetDefault(selection)
    }
  }

  async function handleApply(selection: WallpaperSelection | null): Promise<void> {
    if (busy) return
    setBusy(true)
    setNotice(null)
    try {
      await applyToScope(selection)
    } catch (error) {
      setNotice({ tone: 'error', lines: [messageOf(error)] })
    } finally {
      setBusy(false)
    }
  }

  async function handleImport(): Promise<void> {
    if (busy) return
    setBusy(true)
    setNotice(null)
    setConfirmingId(null)

    try {
      const result = await onImport()
      if (result.imported.length === 0 && result.errors.length === 0) return

      const lines: string[] = []
      const first = result.imported[0]
      if (first) {
        await applyToScope({ source: 'file', ref: first.id })
        lines.push(
          result.imported.length === 1
            ? `已导入并选用「${first.name}」`
            : `已导入 ${result.imported.length} 张壁纸，并选用「${first.name}」`
        )
      }
      for (const error of result.errors) {
        lines.push(`${error.file}：${error.message}`)
      }
      setNotice({ tone: result.errors.length > 0 ? 'error' : 'ok', lines })
    } catch (error) {
      setNotice({ tone: 'error', lines: [messageOf(error)] })
    } finally {
      setBusy(false)
    }
  }

  async function handleDelete(asset: WallpaperAsset): Promise<void> {
    if (busy) return
    setBusy(true)
    setNotice(null)
    try {
      await onDelete(asset.id)
      setConfirmingId(null)
      setNotice({ tone: 'ok', lines: [`已删除壁纸「${asset.name}」`] })
    } catch (error) {
      setNotice({ tone: 'error', lines: [messageOf(error)] })
    } finally {
      setBusy(false)
    }
  }

  function startRename(asset: WallpaperAsset): void {
    setRenamingId(asset.id)
    setDraftName(asset.name)
    setRenameError(null)
    setNotice(null)
    setConfirmingId(null)
  }

  async function submitRename(event: FormEvent): Promise<void> {
    event.preventDefault()
    if (!renamingId || busy) return

    setBusy(true)
    setRenameError(null)
    try {
      const updated = await onRename(renamingId, draftName)
      setRenamingId(null)
      setNotice({ tone: 'ok', lines: [`已把壁纸重命名为「${updated.name}」`] })
    } catch (error) {
      setRenameError(messageOf(error))
    } finally {
      setBusy(false)
    }
  }

  function tileClass(selected: boolean): string {
    return `relative h-[58px] w-full overflow-hidden rounded-lg border transition-shadow ${
      selected
        ? 'border-[rgba(192,112,76,0.7)] shadow-[var(--nm-in-xs)]'
        : 'border-line hover:border-[rgba(192,112,76,0.35)]'
    }`
  }

  const emptyLabel = scope === 'conversation' ? '跟随默认' : '不使用'

  return (
    <div className="flex min-h-0 flex-1 gap-5 px-5 py-4">
      <div className="min-w-0 flex-1 overflow-y-auto pr-1">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h3 className="text-sm font-medium">背景壁纸</h3>
            <p className="mt-1 text-xs text-ink-tertiary">
              支持 PNG / JPG / WebP，导入后会自动缩到最长边 2560px。
            </p>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleImport()}
            className={SECONDARY_BUTTON_CLASS}
          >
            导入图片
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

        <div className="mt-3 flex gap-1" role="group" aria-label="应用范围">
          {hasConversation && (
            <button
              type="button"
              aria-pressed={scope === 'conversation'}
              onClick={() => setScope('conversation')}
              className={`interactive rounded-[10px] px-3 py-1.5 text-xs font-semibold ${
                scope === 'conversation'
                  ? 'bg-[var(--surface-raised)] text-accent-deep shadow-[var(--nm-out-xs)]'
                  : 'text-ink-tertiary hover:text-ink-secondary'
              }`}
            >
              当前对话
            </button>
          )}
          <button
            type="button"
            aria-pressed={scope === 'default'}
            onClick={() => setScope('default')}
            className={`interactive rounded-[10px] px-3 py-1.5 text-xs font-semibold ${
              scope === 'default'
                ? 'bg-[var(--surface-raised)] text-accent-deep shadow-[var(--nm-out-xs)]'
                : 'text-ink-tertiary hover:text-ink-secondary'
            }`}
          >
            全局默认
          </button>
          <span className="self-center pl-1 text-xs text-ink-tertiary">
            {scope === 'conversation'
              ? followDefault
                ? '当前对话跟随全局默认'
                : '当前对话使用独立壁纸'
              : defaultSelection
                ? '新对话默认使用此壁纸'
                : '未设置默认壁纸'}
          </span>
        </div>

        <section aria-labelledby="wallpaper-preset-heading" className="mt-4">
          <h4
            id="wallpaper-preset-heading"
            className="text-xs font-medium text-ink-secondary"
          >
            内置渐变
          </h4>
          <ul className="mt-2 grid grid-cols-3 gap-2">
            <li>
              <button
                type="button"
                aria-pressed={activeSelection === null}
                aria-label={emptyLabel}
                disabled={busy}
                onClick={() => void handleApply(null)}
                className={`${tileClass(activeSelection === null)} glass-sunken grid place-items-center text-xs text-ink-tertiary`}
              >
                {emptyLabel}
              </button>
            </li>
            {WALLPAPER_PRESETS.map((preset) => {
              const selected = sameSelection(activeSelection, {
                source: 'preset',
                ref: preset.id
              })
              return (
                <li key={preset.id}>
                  <button
                    type="button"
                    aria-pressed={selected}
                    aria-label={preset.name}
                    disabled={busy}
                    onClick={() =>
                      void handleApply({ source: 'preset', ref: preset.id })
                    }
                    className={tileClass(selected)}
                    style={{ backgroundImage: preset.css }}
                  >
                    <span className="absolute bottom-1 left-1.5 rounded bg-[rgba(255,248,243,0.82)] px-1.5 py-0.5 text-[10px] text-ink-secondary">
                      {preset.name}
                    </span>
                    {selected && (
                      <span
                        aria-hidden="true"
                        className="absolute right-1.5 top-1 flex h-4 w-4 items-center justify-center rounded-full bg-[rgba(168,87,58,0.9)] text-[10px] text-[#fff8f3]"
                      >
                        ✓
                      </span>
                    )}
                  </button>
                </li>
              )
            })}
          </ul>
        </section>

        <section aria-labelledby="wallpaper-asset-heading" className="mt-4">
          <h4
            id="wallpaper-asset-heading"
            className="text-xs font-medium text-ink-secondary"
          >
            我的壁纸
          </h4>
          {assets.length === 0 ? (
            <p className="mt-2 text-xs text-ink-tertiary">
              还没有导入壁纸
            </p>
          ) : (
            <ul className="mt-2 grid grid-cols-2 gap-2">
              {assets.map((asset) => {
                const selected = sameSelection(activeSelection, {
                  source: 'file',
                  ref: asset.id
                })
                const preview = resolveWallpaper(
                  { source: 'file', ref: asset.id },
                  assets
                )
                const used = usage[asset.id] ?? 0
                const thumbStyle = {
                  backgroundImage: preview?.background,
                  backgroundSize: 'cover',
                  backgroundPosition: 'center'
                }

                if (renamingId === asset.id) {
                  return (
                    <li key={asset.id} className="glass-soft rounded-xl p-2">
                      <div
                        aria-hidden="true"
                        className="h-[72px] w-full rounded-lg border border-line"
                        style={thumbStyle}
                      />
                      <form
                        onSubmit={(event) => void submitRename(event)}
                        className="mt-1.5"
                      >
                        <input
                          aria-label={`壁纸名称 ${asset.name}`}
                          value={draftName}
                          maxLength={WALLPAPER_NAME_MAX}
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
                            onClick={() => setRenamingId(null)}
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
                  <li key={asset.id} className="glass-soft rounded-xl p-2">
                    <button
                      type="button"
                      aria-pressed={selected}
                      aria-label={asset.name}
                      disabled={busy}
                      onClick={() =>
                        void handleApply({ source: 'file', ref: asset.id })
                      }
                      className={`relative block h-[72px] w-full overflow-hidden rounded-lg border transition-shadow ${
                        selected
                          ? 'border-[rgba(192,112,76,0.7)] shadow-[var(--nm-in-xs)]'
                          : 'border-line hover:border-[rgba(192,112,76,0.35)]'
                      }`}
                      style={thumbStyle}
                    >
                      {selected && (
                        <span
                          aria-hidden="true"
                          className="absolute right-1.5 top-1 flex h-4 w-4 items-center justify-center rounded-full bg-[rgba(168,87,58,0.9)] text-[10px] text-[#fff8f3]"
                        >
                          ✓
                        </span>
                      )}
                    </button>
                    <div className="mt-1.5 flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p
                          className="truncate text-xs text-ink-secondary"
                          title={asset.name}
                        >
                          {asset.name}
                        </p>
                        {used > 0 && (
                          <p className="text-[10px] text-ink-tertiary">
                            被 {used} 处使用
                          </p>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        {confirmingId === asset.id ? (
                          <>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleDelete(asset)}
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
                              aria-label={`改名 ${asset.name}`}
                              onClick={() => startRename(asset)}
                              className="rounded px-1.5 py-0.5 text-xs text-ink-secondary hover:text-ink"
                            >
                              改名
                            </button>
                            <button
                              type="button"
                              aria-label={`删除 ${asset.name}`}
                              onClick={() => setConfirmingId(asset.id)}
                              className="rounded px-1.5 py-0.5 text-xs text-danger hover:bg-accent-soft"
                            >
                              删除
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </section>
      </div>

      <aside className="w-[258px] shrink-0 overflow-y-auto">
        <section className="glass-soft rounded-xl p-3">
          <h4 className="text-xs font-medium text-ink-secondary">显示调整</h4>

          <label className="mt-3 block text-xs text-ink-secondary">
            <span className="flex items-center justify-between">
              模糊强度
              <span className="text-ink-tertiary">{settings.blur}px</span>
            </span>
            <input
              type="range"
              min={0}
              max={WALLPAPER_BLUR_MAX}
              step={1}
              value={settings.blur}
              aria-label="模糊强度"
              onChange={(event) =>
                onChangeSettings({ blur: Number(event.target.value) })
              }
              className="mt-1.5 w-full accent-[#a8573a]"
            />
          </label>

          <label className="mt-3 block text-xs text-ink-secondary">
            <span className="flex items-center justify-between">
              遮罩深度
              <span className="text-ink-tertiary">
                {Math.round(settings.scrim * 100)}%
              </span>
            </span>
            <input
              type="range"
              min={WALLPAPER_SCRIM_MIN}
              max={WALLPAPER_SCRIM_MAX}
              step={0.02}
              value={settings.scrim}
              aria-label="遮罩深度"
              onChange={(event) =>
                onChangeSettings({ scrim: Number(event.target.value) })
              }
              className="mt-1.5 w-full accent-[#a8573a]"
            />
          </label>

          <div className="mt-3 text-xs text-ink-secondary">
            <span>填充方式</span>
            <div className="mt-1.5 flex gap-1" role="group" aria-label="填充方式">
              {(
                [
                  { value: 'cover', label: '铺满' },
                  { value: 'contain', label: '适应' }
                ] as const
              ).map((option) => (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={settings.fit === option.value}
                  onClick={() => onChangeSettings({ fit: option.value })}
                  className={`interactive flex-1 rounded-lg px-2 py-1 text-xs ${
                    settings.fit === option.value
                      ? 'bg-[var(--surface-raised)] text-accent-deep shadow-[var(--nm-out-xs)]'
                      : 'text-ink-tertiary hover:text-ink-secondary'
                  }`}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>

          <div className="mt-3 text-xs text-ink-secondary">
            <span>焦点</span>
            <div className="mt-1.5 flex gap-1" role="group" aria-label="焦点位置">
              {WALLPAPER_POSITIONS.map((position) => (
                <button
                  key={position}
                  type="button"
                  aria-label={POSITION_LABELS[position]}
                  aria-pressed={settings.position === position}
                  onClick={() => onChangeSettings({ position })}
                  className={`interactive flex-1 rounded-lg px-1 py-1 text-xs ${
                    settings.position === position
                      ? 'bg-[var(--surface-raised)] text-accent-deep shadow-[var(--nm-out-xs)]'
                      : 'text-ink-tertiary hover:text-ink-secondary'
                  }`}
                >
                  {POSITION_LABELS[position]}
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            onClick={onResetSettings}
            className={`${PRIMARY_BUTTON_CLASS} mt-4 w-full`}
          >
            恢复默认参数
          </button>
        </section>

        <p className="mt-3 px-1 text-xs leading-relaxed text-ink-tertiary">
          壁纸按对话独立保存；模糊、遮罩、填充与焦点对所有对话通用。
        </p>
      </aside>
    </div>
  )
}
