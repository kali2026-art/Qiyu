import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent
} from 'react'
import type { ModelProfileInput, ModelProfileView } from '@shared/types'

export interface SettingsDialogProps {
  profiles: ModelProfileView[]
  activeProfileId: string | null
  onSave: (input: ModelProfileInput) => Promise<ModelProfileView>
  onDelete: (id: string) => Promise<void>
  onSetDefault: (id: string) => Promise<void>
  onTestConnection: (
    input: ModelProfileInput
  ) => Promise<{ ok: boolean; message: string }>
  onClose: () => void
}

type TabId = 'models' | 'image' | 'personas' | 'stickers'

const TABS: { id: TabId; label: string }[] = [
  { id: 'models', label: '对话模型' },
  { id: 'image', label: '生图服务' },
  { id: 'personas', label: '预设人格' },
  { id: 'stickers', label: '表情包' }
]

const PLACEHOLDERS: Record<Exclude<TabId, 'models'>, string> = {
  image: '生图服务将在后续任务中实现。',
  personas: '预设人格将在后续任务中实现。',
  stickers: '表情包将在后续任务中实现。'
}

interface FormState {
  id: string | null
  name: string
  baseUrl: string
  model: string
  apiKey: string
  temperature: number
  maxTokens: string
}

interface Feedback {
  ok: boolean
  message: string
}

const EMPTY_FORM: FormState = {
  id: null,
  name: '',
  baseUrl: '',
  model: '',
  apiKey: '',
  temperature: 0.7,
  maxTokens: ''
}

const IPC_PREFIX = /^Error invoking remote method '[^']+': (?:Error: )?/

function messageOf(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error)
  return raw.replace(IPC_PREFIX, '')
}

function toForm(profile: ModelProfileView): FormState {
  return {
    id: profile.id,
    name: profile.name,
    baseUrl: profile.baseUrl,
    model: profile.model,
    apiKey: '',
    temperature: profile.temperature,
    maxTokens: profile.maxTokens ? String(profile.maxTokens) : ''
  }
}

export default function SettingsDialog({
  profiles,
  activeProfileId,
  onSave,
  onDelete,
  onSetDefault,
  onTestConnection,
  onClose
}: SettingsDialogProps): JSX.Element {
  const [activeTab, setActiveTab] = useState<TabId>('models')
  const [form, setForm] = useState<FormState>(EMPTY_FORM)
  const [feedback, setFeedback] = useState<Feedback | null>(null)
  const [testing, setTesting] = useState(false)
  const dialogRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const first = dialogRef.current?.querySelector<HTMLElement>(
      'button, input, select, textarea'
    )
    first?.focus()
  }, [])

  const editing = profiles.find((profile) => profile.id === form.id)

  function update<K extends keyof FormState>(key: K, value: FormState[K]): void {
    setForm((previous) => ({ ...previous, [key]: value }))
  }

  function buildInput(): ModelProfileInput {
    const input: ModelProfileInput = {
      name: form.name.trim(),
      baseUrl: form.baseUrl.trim(),
      model: form.model.trim(),
      temperature: form.temperature
    }
    if (form.id) input.id = form.id
    if (form.apiKey.trim()) input.apiKey = form.apiKey.trim()
    if (form.maxTokens.trim()) input.maxTokens = Number(form.maxTokens)
    return input
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    setFeedback(null)

    try {
      const saved = await onSave(buildInput())
      setForm(toForm(saved))
      setFeedback({ ok: true, message: '已保存' })
    } catch (error) {
      setFeedback({ ok: false, message: messageOf(error) })
    }
  }

  async function handleTest(): Promise<void> {
    setFeedback(null)
    setTesting(true)

    try {
      setFeedback(await onTestConnection(buildInput()))
    } catch (error) {
      setFeedback({ ok: false, message: messageOf(error) })
    } finally {
      setTesting(false)
    }
  }

  async function handleDelete(): Promise<void> {
    if (!editing) return
    if (!window.confirm(`删除配置「${editing.name}」？`)) return

    setFeedback(null)

    try {
      await onDelete(editing.id)
      setForm(EMPTY_FORM)
    } catch (error) {
      setFeedback({ ok: false, message: messageOf(error) })
    }
  }

  async function handleSetDefault(): Promise<void> {
    if (!form.id) return
    setFeedback(null)

    try {
      await onSetDefault(form.id)
      setFeedback({ ok: true, message: '已设为默认' })
    } catch (error) {
      setFeedback({ ok: false, message: messageOf(error) })
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key === 'Escape') {
      event.stopPropagation()
      onClose()
      return
    }
    if (event.key !== 'Tab') return

    const nodes = dialogRef.current?.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )
    if (!nodes || nodes.length === 0) return

    const list = Array.from(nodes)
    const first = list[0]
    const last = list[list.length - 1]

    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  }

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label="设置"
      onKeyDown={handleKeyDown}
      className="fixed inset-0 z-20 flex items-center justify-center bg-black/20"
    >
      <div className="flex h-[560px] w-[860px] flex-col rounded-lg border border-line bg-elevated shadow-lg">
        <header className="flex items-center justify-between border-b border-line px-5 py-3">
          <h2 className="serif text-lg">设置</h2>
          <button
            type="button"
            aria-label="关闭设置"
            onClick={onClose}
            className="rounded px-2 text-lg leading-none text-ink-secondary hover:text-ink"
          >
            ×
          </button>
        </header>

        <div
          role="tablist"
          aria-label="设置分类"
          className="flex gap-1 border-b border-line px-5 pt-2"
        >
          {TABS.map((tab) => (
            <button
              key={tab.id}
              role="tab"
              type="button"
              aria-selected={activeTab === tab.id}
              onClick={() => {
                setActiveTab(tab.id)
                setFeedback(null)
              }}
              className={`rounded-t-md px-3 py-1.5 text-sm ${
                activeTab === tab.id
                  ? 'border-b-2 border-accent text-ink'
                  : 'text-ink-secondary hover:text-ink'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {activeTab === 'models' ? (
          <div className="flex min-h-0 flex-1">
            <aside className="w-[220px] shrink-0 border-r border-line p-3">
              <button
                type="button"
                onClick={() => {
                  setForm(EMPTY_FORM)
                  setFeedback(null)
                }}
                className="w-full rounded-md border border-line-strong px-3 py-1.5 text-sm hover:bg-accent-soft"
              >
                新增配置
              </button>

              {profiles.length === 0 ? (
                <p className="mt-4 px-1 text-xs text-ink-tertiary">还没有模型配置</p>
              ) : (
                <ul className="mt-3 space-y-1">
                  {profiles.map((profile) => (
                    <li key={profile.id}>
                      <button
                        type="button"
                        aria-current={form.id === profile.id ? 'true' : undefined}
                        onClick={() => {
                          setForm(toForm(profile))
                          setFeedback(null)
                        }}
                        className={`flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-sm ${
                          form.id === profile.id
                            ? 'bg-accent-soft text-ink'
                            : 'text-ink-secondary hover:text-ink'
                        }`}
                      >
                        <span className="truncate">{profile.name}</span>
                        {profile.id === activeProfileId && (
                          <span className="shrink-0 text-[10px] text-accent">默认</span>
                        )}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </aside>

            <form
              aria-label="模型配置表单"
              onSubmit={handleSubmit}
              className="min-w-0 flex-1 overflow-y-auto p-5"
            >
              <div className="grid gap-4">
                <div>
                  <label
                    htmlFor="profile-name"
                    className="mb-1 block text-xs text-ink-secondary"
                  >
                    名称
                  </label>
                  <input
                    id="profile-name"
                    aria-label="配置名称"
                    value={form.name}
                    onChange={(event) => update('name', event.target.value)}
                    className="w-full rounded-md border border-line-strong bg-bg px-3 py-1.5 text-sm outline-none focus:border-accent"
                  />
                </div>

                <div>
                  <label
                    htmlFor="profile-base-url"
                    className="mb-1 block text-xs text-ink-secondary"
                  >
                    Base URL
                  </label>
                  <input
                    id="profile-base-url"
                    aria-label="Base URL"
                    value={form.baseUrl}
                    onChange={(event) => update('baseUrl', event.target.value)}
                    placeholder="https://api.example.com/v1"
                    className="w-full rounded-md border border-line-strong bg-bg px-3 py-1.5 text-sm outline-none focus:border-accent"
                  />
                </div>

                <div>
                  <label
                    htmlFor="profile-model"
                    className="mb-1 block text-xs text-ink-secondary"
                  >
                    模型 ID
                  </label>
                  <input
                    id="profile-model"
                    aria-label="模型 ID"
                    value={form.model}
                    onChange={(event) => update('model', event.target.value)}
                    placeholder="例如 deepseek-chat"
                    className="w-full rounded-md border border-line-strong bg-bg px-3 py-1.5 text-sm outline-none focus:border-accent"
                  />
                </div>

                <div>
                  <label
                    htmlFor="profile-api-key"
                    className="mb-1 block text-xs text-ink-secondary"
                  >
                    API Key
                  </label>
                  <input
                    id="profile-api-key"
                    type="password"
                    autoComplete="off"
                    aria-label="API Key"
                    value={form.apiKey}
                    onChange={(event) => update('apiKey', event.target.value)}
                    placeholder={
                      editing
                        ? `已保存：${editing.apiKeyMasked || '****'}（留空不修改）`
                        : '请输入 API Key'
                    }
                    className="w-full rounded-md border border-line-strong bg-bg px-3 py-1.5 text-sm outline-none focus:border-accent"
                  />
                </div>

                <div>
                  <label
                    htmlFor="profile-temperature"
                    className="mb-1 block text-xs text-ink-secondary"
                  >
                    温度
                  </label>
                  <div className="flex items-center gap-3">
                    <input
                      id="profile-temperature"
                      type="range"
                      min={0}
                      max={2}
                      step={0.1}
                      value={form.temperature}
                      onChange={(event) =>
                        update('temperature', Number(event.target.value))
                      }
                      className="flex-1 accent-[var(--accent)]"
                    />
                    <span className="w-8 shrink-0 text-right text-xs text-ink-secondary">
                      {form.temperature.toFixed(1)}
                    </span>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="profile-max-tokens"
                    className="mb-1 block text-xs text-ink-secondary"
                  >
                    最大 tokens
                  </label>
                  <input
                    id="profile-max-tokens"
                    type="number"
                    min={1}
                    aria-label="最大 tokens"
                    value={form.maxTokens}
                    onChange={(event) => update('maxTokens', event.target.value)}
                    placeholder="留空表示使用模型默认值"
                    className="w-full rounded-md border border-line-strong bg-bg px-3 py-1.5 text-sm outline-none focus:border-accent"
                  />
                </div>
              </div>

              {feedback && (
                <p
                  role="status"
                  className={`mt-4 text-xs ${
                    feedback.ok ? 'text-ink-secondary' : 'text-danger'
                  }`}
                >
                  {feedback.message}
                </p>
              )}

              <div className="mt-5 flex flex-wrap items-center gap-2">
                <button
                  type="submit"
                  className="rounded-md bg-accent px-4 py-1.5 text-sm text-white hover:opacity-90"
                >
                  保存配置
                </button>
                <button
                  type="button"
                  onClick={() => void handleTest()}
                  disabled={testing}
                  className="rounded-md border border-line-strong px-3 py-1.5 text-sm text-ink-secondary hover:text-ink disabled:opacity-50"
                >
                  {testing ? '测试中…' : '测试连接'}
                </button>
                {form.id && (
                  <>
                    <button
                      type="button"
                      onClick={() => void handleSetDefault()}
                      disabled={form.id === activeProfileId}
                      className="rounded-md border border-line-strong px-3 py-1.5 text-sm text-ink-secondary hover:text-ink disabled:opacity-50"
                    >
                      设为默认
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDelete()}
                      className="rounded-md px-3 py-1.5 text-sm text-danger hover:bg-accent-soft"
                    >
                      删除配置
                    </button>
                  </>
                )}
              </div>
            </form>
          </div>
        ) : (
          <p className="flex-1 p-5 text-sm text-ink-tertiary">
            {PLACEHOLDERS[activeTab]}
          </p>
        )}
      </div>
    </div>
  )
}
