import { useEffect, useState, type FormEvent } from 'react'
import type {
  Sticker,
  StickerCaptionBatchResult,
  StickerCaptionConfigInput,
  StickerCaptionConfigView,
  StickerCaptionInput,
  StickerCaptionProgress,
  StickerImportResult
} from '@shared/types'
import {
  STICKER_CAPTION_MAX_EMOTIONS,
  STICKER_CAPTION_PRESETS,
  STICKER_CAPTION_TEXT_MAX
} from '@shared/types'
import { stickerUrl } from '../../lib/stickerUrl'
import {
  FIELD_CLASS,
  PRIMARY_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
  messageOf
} from './common'

export interface StickersTabProps {
  stickers: Sticker[]
  captionConfig: StickerCaptionConfigView
  captionProgress: StickerCaptionProgress | null
  onImport: () => Promise<StickerImportResult>
  onImportFolder: () => Promise<StickerImportResult>
  onRename: (id: string, name: string) => Promise<Sticker>
  onDelete: (id: string) => Promise<void>
  onCaption: (id: string) => Promise<Sticker>
  onCaptionAll: (force?: boolean) => Promise<StickerCaptionBatchResult>
  onUpdateCaption: (id: string, input: StickerCaptionInput) => Promise<Sticker>
  onSaveCaptionConfig: (
    input: StickerCaptionConfigInput
  ) => Promise<StickerCaptionConfigView>
  onTestCaption: (
    input?: StickerCaptionConfigInput
  ) => Promise<{ ok: boolean; message: string }>
}

interface Notice {
  tone: 'ok' | 'error'
  lines: string[]
}

function firstLine(error: unknown, fallback: string): string {
  return error instanceof Error ? messageOf(error) : fallback
}

function parseEmotions(text: string): string[] {
  return Array.from(
    new Set(
      text
        .split(/[,，、\s]+/)
        .map((item) => item.trim())
        .filter(Boolean)
    )
  ).slice(0, STICKER_CAPTION_MAX_EMOTIONS)
}

function hasCaption(sticker: Sticker): boolean {
  return Boolean(sticker.description?.trim() || sticker.emotion?.length)
}

function normalizeBaseUrl(value: string): string {
  return value.trim().replace(/\/+$/, '')
}

export default function StickersTab({
  stickers,
  captionConfig,
  captionProgress,
  onImport,
  onImportFolder,
  onRename,
  onDelete,
  onCaption,
  onCaptionAll,
  onUpdateCaption,
  onSaveCaptionConfig,
  onTestCaption
}: StickersTabProps): JSX.Element {
  const [notice, setNotice] = useState<Notice | null>(null)
  const [busy, setBusy] = useState(false)
  const [renaming, setRenaming] = useState<Sticker | null>(null)
  const [draftName, setDraftName] = useState('')
  const [renameError, setRenameError] = useState<string | null>(null)
  const [confirmingId, setConfirmingId] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)

  const [enabled, setEnabled] = useState(captionConfig.enabled)
  const [baseUrl, setBaseUrl] = useState(captionConfig.baseUrl)
  const [model, setModel] = useState(captionConfig.model)
  const [apiKey, setApiKey] = useState('')
  const [configFeedback, setConfigFeedback] = useState<Notice | null>(null)

  const [description, setDescription] = useState('')
  const [emotionText, setEmotionText] = useState('')
  const [scene, setScene] = useState('')
  const [captionFeedback, setCaptionFeedback] = useState<Notice | null>(null)
  const [batchFeedback, setBatchFeedback] = useState<Notice | null>(null)

  useEffect(() => {
    setEnabled(captionConfig.enabled)
    setBaseUrl(captionConfig.baseUrl)
    setModel(captionConfig.model)
  }, [captionConfig.enabled, captionConfig.baseUrl, captionConfig.model])

  const user = stickers.filter((sticker) => sticker.source === 'user')
  const selected = stickers.find((sticker) => sticker.id === selectedId) ?? null
  const selectedEmotionKey = (selected?.emotion ?? []).join('、')
  const uncaptioned = stickers.filter((sticker) => !hasCaption(sticker)).length

  useEffect(() => {
    setDescription(selected?.description ?? '')
    setEmotionText(selectedEmotionKey)
    setScene(selected?.scene ?? '')
    setCaptionFeedback(null)
  }, [selectedId, selected?.description, selectedEmotionKey, selected?.scene])

  const presetId =
    STICKER_CAPTION_PRESETS.find(
      (preset) =>
        preset.baseUrl === normalizeBaseUrl(baseUrl) && preset.model === model.trim()
    )?.id ?? ''
  const presetNote = STICKER_CAPTION_PRESETS.find((preset) => preset.id === presetId)?.note

  const captionRunning =
    captionProgress !== null && captionProgress.done < captionProgress.total
  const captioning = busy || captionRunning

  async function runImport(
    action: () => Promise<StickerImportResult>
  ): Promise<void> {
    if (busy) return
    setBusy(true)
    setNotice(null)
    setRenaming(null)
    setConfirmingId(null)

    try {
      const result = await action()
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
      setNotice({ tone: 'error', lines: [firstLine(error, '导入失败')] })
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
      setRenameError(firstLine(error, '改名失败'))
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
      if (selectedId === sticker.id) setSelectedId(null)
      setNotice({ tone: 'ok', lines: [`已删除表情包「${sticker.name}」`] })
    } catch (error) {
      setNotice({ tone: 'error', lines: [firstLine(error, '删除失败')] })
    } finally {
      setBusy(false)
    }
  }

  async function saveConfig(event: FormEvent): Promise<void> {
    event.preventDefault()
    if (busy) return

    if (!normalizeBaseUrl(baseUrl) || !model.trim()) {
      setConfigFeedback({ tone: 'error', lines: ['请填写接口地址和模型名称'] })
      return
    }

    setBusy(true)
    setConfigFeedback(null)
    try {
      const next = await onSaveCaptionConfig({
        enabled,
        baseUrl: normalizeBaseUrl(baseUrl),
        model: model.trim(),
        apiKey: apiKey.trim() || undefined
      })
      setApiKey('')
      setConfigFeedback({
        tone: 'ok',
        lines: [next.configured ? '已保存，可以开始标注' : '已保存，但还没有填写 API Key']
      })
    } catch (error) {
      setConfigFeedback({ tone: 'error', lines: [firstLine(error, '保存失败')] })
    } finally {
      setBusy(false)
    }
  }

  async function testConfig(): Promise<void> {
    if (busy) return
    setBusy(true)
    setConfigFeedback(null)
    try {
      const result = await onTestCaption({
        enabled,
        baseUrl: normalizeBaseUrl(baseUrl),
        model: model.trim(),
        apiKey: apiKey.trim() || undefined
      })
      setConfigFeedback({ tone: result.ok ? 'ok' : 'error', lines: [result.message] })
    } catch (error) {
      setConfigFeedback({ tone: 'error', lines: [firstLine(error, '连接测试失败')] })
    } finally {
      setBusy(false)
    }
  }

  async function captionAll(force: boolean): Promise<void> {
    if (captioning) return
    setBusy(true)
    setBatchFeedback(null)
    try {
      const result = await onCaptionAll(force)
      if (result.total === 0) {
        setBatchFeedback({ tone: 'ok', lines: ['所有表情包都已标注'] })
        return
      }
      const lines = [`完成 ${result.done}/${result.total} 个`]
      if (result.failed > 0) lines.push(`失败 ${result.failed} 个`)
      setBatchFeedback({ tone: result.failed > 0 ? 'error' : 'ok', lines })
    } catch (error) {
      setBatchFeedback({ tone: 'error', lines: [firstLine(error, '标注失败')] })
    } finally {
      setBusy(false)
    }
  }

  async function captionOne(): Promise<void> {
    if (!selected || captioning) return
    setBusy(true)
    setCaptionFeedback(null)
    try {
      await onCaption(selected.id)
      setCaptionFeedback({ tone: 'ok', lines: ['已重新标注'] })
    } catch (error) {
      setCaptionFeedback({ tone: 'error', lines: [firstLine(error, '标注失败')] })
    } finally {
      setBusy(false)
    }
  }

  async function saveCaption(event: FormEvent): Promise<void> {
    event.preventDefault()
    if (!selected || busy) return

    const text = description.trim()
    if (!text) {
      setCaptionFeedback({ tone: 'error', lines: ['请填写画面描述'] })
      return
    }

    setBusy(true)
    setCaptionFeedback(null)
    try {
      await onUpdateCaption(selected.id, {
        description: text,
        emotion: parseEmotions(emotionText),
        scene: scene.trim()
      })
      setCaptionFeedback({ tone: 'ok', lines: ['语义卡已保存'] })
    } catch (error) {
      setCaptionFeedback({ tone: 'error', lines: [firstLine(error, '保存失败')] })
    } finally {
      setBusy(false)
    }
  }

  function renderSticker(sticker: Sticker): JSX.Element {
    if (renaming?.id === sticker.id) {
      return (
        <li key={sticker.id} className="glass-soft rounded-xl p-2">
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

    const active = selectedId === sticker.id

    return (
      <li
        key={sticker.id}
        className={`glass-soft group rounded-xl p-2 transition-colors ${
          active
            ? 'border-[rgba(192,112,76,0.55)]'
            : 'hover:border-[rgba(192,112,76,0.32)]'
        }`}
      >
        <button
          type="button"
          aria-pressed={active}
          onClick={() => setSelectedId(sticker.id)}
          className="block w-full"
        >
          <span className="relative block">
            <img
              src={stickerUrl(sticker)}
              alt={sticker.name}
              className="mx-auto h-16 w-16 object-contain"
            />
            {hasCaption(sticker) && (
              <span
                aria-label="已标注"
                title="已标注"
                className="absolute right-0 top-0 h-1.5 w-1.5 rounded-full bg-[#6f8f5a]"
              />
            )}
          </span>
          <span className="mt-1 block truncate text-center text-xs text-ink-secondary">
            {sticker.name}
          </span>
        </button>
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
    <div className="flex min-h-0 flex-1 gap-5 px-5 py-4">
      <div className="min-w-0 flex-1 overflow-y-auto pr-1">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h3 className="text-sm font-medium">表情包</h3>
            <p className="mt-1 text-xs text-ink-tertiary">
              支持 PNG / JPG / GIF / WebP，单个不超过 5MB；导入文件夹会读取其中的图片。
            </p>
          </div>
          <div className="flex shrink-0 gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void runImport(onImport)}
              className="glass-field interactive rounded-lg px-3 py-1.5 text-sm hover:text-ink disabled:opacity-50"
            >
              导入表情包
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void runImport(onImportFolder)}
              className="glass-field interactive rounded-lg px-3 py-1.5 text-sm hover:text-ink disabled:opacity-50"
            >
              导入文件夹
            </button>
          </div>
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

      <aside className="w-[248px] shrink-0 space-y-3 overflow-y-auto">
        <form
          onSubmit={(event) => void saveConfig(event)}
          aria-label="看图模型配置"
          className="glass-soft rounded-xl p-3"
        >
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-xs font-medium text-ink-secondary">看图模型</h4>
            <button
              type="button"
              role="switch"
              aria-checked={enabled}
              aria-label="启用自动标注"
              onClick={() => setEnabled((value) => !value)}
              className={`interactive h-5 w-9 shrink-0 rounded-full p-0.5 transition-colors ${
                enabled ? 'bg-[rgba(192,112,76,0.9)]' : 'glass-sunken'
              }`}
            >
              <span
                className={`block h-4 w-4 rounded-full bg-[#fff8f3] shadow transition-transform ${
                  enabled ? 'translate-x-4' : 'translate-x-0'
                }`}
              />
            </button>
          </div>
          <p className="mt-1 text-[11px] leading-relaxed text-ink-tertiary">
            导入后自动识别画面与情绪，让 AI 知道什么时候该用哪张。
          </p>

          <label className="mt-2 block text-[11px] text-ink-secondary">
            <span>预设</span>
            <select
              value={presetId}
              onChange={(event) => {
                const preset = STICKER_CAPTION_PRESETS.find(
                  (item) => item.id === event.target.value
                )
                if (!preset) return
                setBaseUrl(preset.baseUrl)
                setModel(preset.model)
              }}
              className={`${FIELD_CLASS} mt-1 !py-1 !text-xs`}
            >
              <option value="">自定义</option>
              {STICKER_CAPTION_PRESETS.map((preset) => (
                <option key={preset.id} value={preset.id}>
                  {preset.label}
                </option>
              ))}
            </select>
            {presetNote && (
              <span className="mt-1 block text-[11px] text-ink-tertiary">{presetNote}</span>
            )}
          </label>

          <label className="mt-2 block text-[11px] text-ink-secondary">
            <span>接口地址</span>
            <input
              value={baseUrl}
              onChange={(event) => setBaseUrl(event.target.value)}
              placeholder="https://dashscope.aliyuncs.com/compatible-mode/v1"
              className={`${FIELD_CLASS} mt-1 !py-1 !text-xs`}
            />
          </label>

          <label className="mt-2 block text-[11px] text-ink-secondary">
            <span>模型</span>
            <input
              value={model}
              onChange={(event) => setModel(event.target.value)}
              placeholder="qwen3-vl-plus"
              className={`${FIELD_CLASS} mt-1 !py-1 !text-xs`}
            />
          </label>

          <label className="mt-2 block text-[11px] text-ink-secondary">
            <span>API Key</span>
            <input
              type="password"
              value={apiKey}
              onChange={(event) => setApiKey(event.target.value)}
              placeholder={
                captionConfig.configured ? captionConfig.apiKeyMasked : '未配置'
              }
              className={`${FIELD_CLASS} mt-1 !py-1 !text-xs`}
            />
          </label>

          {configFeedback && (
            <p
              role="status"
              className={`mt-2 text-[11px] ${
                configFeedback.tone === 'error' ? 'text-danger' : 'text-ink-secondary'
              }`}
            >
              {configFeedback.lines.join('；')}
            </p>
          )}

          <div className="mt-2 flex gap-2">
            <button
              type="submit"
              disabled={busy}
              className={`${PRIMARY_BUTTON_CLASS} flex-1 !px-2 !py-1 !text-xs`}
            >
              保存
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void testConfig()}
              className={`${SECONDARY_BUTTON_CLASS} flex-1 !px-2 !py-1 !text-xs`}
            >
              测试
            </button>
          </div>
        </form>

        <section className="glass-soft rounded-xl p-3">
          <h4 className="text-xs font-medium text-ink-secondary">批量标注</h4>
          <p className="mt-1 text-[11px] text-ink-tertiary">
            {uncaptioned > 0 ? `还有 ${uncaptioned} 个未标注` : '全部已标注'}
          </p>

          {captionRunning && captionProgress && (
            <p role="status" className="mt-2 text-[11px] text-accent-deep">
              正在标注 {captionProgress.done}/{captionProgress.total}
              {captionProgress.failed > 0 ? `，失败 ${captionProgress.failed}` : ''}
            </p>
          )}

          {batchFeedback && (
            <p
              role="status"
              className={`mt-2 text-[11px] ${
                batchFeedback.tone === 'error' ? 'text-danger' : 'text-ink-secondary'
              }`}
            >
              {batchFeedback.lines.join('；')}
            </p>
          )}

          <div className="mt-2 flex flex-col gap-2">
            <button
              type="button"
              disabled={captioning || uncaptioned === 0}
              onClick={() => void captionAll(false)}
              className={`${SECONDARY_BUTTON_CLASS} !px-2 !py-1 !text-xs`}
            >
              标注未标注的
            </button>
            <button
              type="button"
              disabled={captioning}
              onClick={() => void captionAll(true)}
              className={`${SECONDARY_BUTTON_CLASS} !px-2 !py-1 !text-xs`}
            >
              全部重新标注
            </button>
          </div>
        </section>

        <section className="glass-soft rounded-xl p-3">
          <h4 className="text-xs font-medium text-ink-secondary">语义卡</h4>
          {!selected ? (
            <p className="mt-2 text-[11px] text-ink-tertiary">
              点选左侧表情包即可查看和编辑
            </p>
          ) : (
            <form onSubmit={(event) => void saveCaption(event)} className="mt-2">
              <div className="flex items-center gap-2">
                <img
                  src={stickerUrl(selected)}
                  alt={selected.name}
                  className="h-10 w-10 object-contain"
                />
                <p className="min-w-0 flex-1 truncate text-xs text-ink-secondary">
                  {selected.name}
                </p>
              </div>

              <label className="mt-2 block text-[11px] text-ink-secondary">
                <span>画面 / 含义</span>
                <textarea
                  value={description}
                  maxLength={STICKER_CAPTION_TEXT_MAX}
                  rows={3}
                  onChange={(event) => setDescription(event.target.value)}
                  placeholder="例如：小猫鼓掌，表示赞同"
                  className={`${FIELD_CLASS} mt-1 resize-none !py-1 !text-xs`}
                />
              </label>

              <label className="mt-2 block text-[11px] text-ink-secondary">
                <span>情绪（用逗号分隔，最多 3 个）</span>
                <input
                  value={emotionText}
                  onChange={(event) => setEmotionText(event.target.value)}
                  placeholder="开心、赞同"
                  className={`${FIELD_CLASS} mt-1 !py-1 !text-xs`}
                />
              </label>

              <label className="mt-2 block text-[11px] text-ink-secondary">
                <span>适用场景</span>
                <input
                  value={scene}
                  maxLength={40}
                  onChange={(event) => setScene(event.target.value)}
                  placeholder="对方说得对时"
                  className={`${FIELD_CLASS} mt-1 !py-1 !text-xs`}
                />
              </label>

              {captionFeedback && (
                <p
                  role="status"
                  className={`mt-2 text-[11px] ${
                    captionFeedback.tone === 'error'
                      ? 'text-danger'
                      : 'text-ink-secondary'
                  }`}
                >
                  {captionFeedback.lines.join('；')}
                </p>
              )}

              <div className="mt-2 flex gap-2">
                <button
                  type="submit"
                  disabled={busy}
                  className={`${PRIMARY_BUTTON_CLASS} flex-1 !px-2 !py-1 !text-xs`}
                >
                  保存
                </button>
                <button
                  type="button"
                  disabled={captioning}
                  onClick={() => void captionOne()}
                  className={`${SECONDARY_BUTTON_CLASS} flex-1 !px-2 !py-1 !text-xs`}
                >
                  重新标注
                </button>
              </div>
            </form>
          )}
        </section>
      </aside>
    </div>
  )
}
