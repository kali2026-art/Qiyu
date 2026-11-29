import { useState, type FormEvent } from 'react'
import type { ModelProfileInput, ModelProfileView } from '@shared/types'
import { isLocalBaseUrl } from '@shared/types'
import {
  FIELD_CLASS,
  PRIMARY_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
  messageOf,
  type Feedback
} from './common'

export interface ModelsTabProps {
  profiles: ModelProfileView[]
  activeProfileId: string | null
  onSave: (input: ModelProfileInput) => Promise<ModelProfileView>
  onDelete: (id: string) => Promise<void>
  onSetDefault: (id: string) => Promise<void>
  onTestConnection: (
    input: ModelProfileInput
  ) => Promise<{ ok: boolean; message: string }>
}

interface FormState {
  id: string | null
  name: string
  baseUrl: string
  model: string
  apiKey: string
  temperature: number
  maxTokens: string
  vision: boolean
}

const EMPTY_FORM: FormState = {
  id: null,
  name: '',
  baseUrl: '',
  model: '',
  apiKey: '',
  temperature: 0.7,
  maxTokens: '',
  vision: false
}

function toForm(profile: ModelProfileView): FormState {
  return {
    id: profile.id,
    name: profile.name,
    baseUrl: profile.baseUrl,
    model: profile.model,
    apiKey: '',
    temperature: profile.temperature,
    maxTokens: profile.maxTokens ? String(profile.maxTokens) : '',
    vision: profile.vision === true
  }
}

export default function ModelsTab({
  profiles,
  activeProfileId,
  onSave,
  onDelete,
  onSetDefault,
  onTestConnection
}: ModelsTabProps): JSX.Element {
  const [form, setForm] = useState<FormState>(EMPTY_FORM)
  const [feedback, setFeedback] = useState<Feedback | null>(null)
  const [testing, setTesting] = useState(false)

  const editing = profiles.find((profile) => profile.id === form.id)

  function update<K extends keyof FormState>(key: K, value: FormState[K]): void {
    setForm((previous) => ({ ...previous, [key]: value }))
  }

  function buildInput(): ModelProfileInput {
    const input: ModelProfileInput = {
      name: form.name.trim(),
      baseUrl: form.baseUrl.trim(),
      model: form.model.trim(),
      temperature: form.temperature,
      vision: form.vision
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

  return (
    <div className="flex min-h-0 flex-1">
      <aside className="glass-soft my-3 ml-3 w-[220px] shrink-0 overflow-y-auto rounded-2xl p-3">
        <button
          type="button"
          onClick={() => {
            setForm(EMPTY_FORM)
            setFeedback(null)
          }}
          className={`${SECONDARY_BUTTON_CLASS} w-full`}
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
              className={FIELD_CLASS}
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
              className={FIELD_CLASS}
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
              className={FIELD_CLASS}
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
                  : isLocalBaseUrl(form.baseUrl)
                    ? '本地服务可留空'
                    : '请输入 API Key'
              }
              className={FIELD_CLASS}
            />
            {isLocalBaseUrl(form.baseUrl) && (
              <p className="mt-1 text-[11px] text-ink-tertiary">
                Ollama、LM Studio 等本地服务不需要密钥，留空即可。
              </p>
            )}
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
                aria-label="温度"
                type="range"
                min={0}
                max={2}
                step={0.1}
                value={form.temperature}
                onChange={(event) =>
                  update('temperature', Number(event.target.value))
                }
                className="glass-range flex-1"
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
              className={FIELD_CLASS}
            />
          </div>

          <div>
            <label className="flex items-center gap-2 text-xs text-ink-secondary">
              <input
                type="checkbox"
                aria-label="支持图片输入"
                checked={form.vision}
                onChange={(event) => update('vision', event.target.checked)}
              />
              支持图片输入（多模态视觉）
            </label>
            <p className="mt-1 text-[11px] text-ink-tertiary">
              开启后可在对话里附带图片；请确认该模型与接口确实支持 image_url 输入。
            </p>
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
          <button type="submit" className={PRIMARY_BUTTON_CLASS}>
            保存配置
          </button>
          <button
            type="button"
            onClick={() => void handleTest()}
            disabled={testing}
            className={SECONDARY_BUTTON_CLASS}
          >
            {testing ? '测试中…' : '测试连接'}
          </button>
          {form.id && (
            <>
              <button
                type="button"
                onClick={() => void handleSetDefault()}
                disabled={form.id === activeProfileId}
                className={SECONDARY_BUTTON_CLASS}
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
  )
}
