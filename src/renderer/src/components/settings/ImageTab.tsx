import { useState, type FormEvent } from 'react'
import type {
  ImageProfileInput,
  ImageProfileView,
  ImageProvider
} from '@shared/types'
import {
  FIELD_CLASS,
  PRIMARY_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
  messageOf,
  type Feedback
} from './common'
import GlassSelect from '../GlassSelect'

export interface ImageTabProps {
  profiles: ImageProfileView[]
  activeProfileId: string | null
  onSave: (input: ImageProfileInput) => Promise<ImageProfileView>
  onDelete: (id: string) => Promise<void>
  onSetDefault: (id: string) => Promise<void>
  onTestConnection: (
    input: ImageProfileInput
  ) => Promise<{ ok: boolean; message: string }>
  onListCheckpoints: (
    input: ImageProfileInput
  ) => Promise<{ ok: boolean; checkpoints: string[]; message?: string }>
}

const PROVIDERS: { value: ImageProvider; label: string }[] = [
  { value: 'openai', label: 'OpenAI 兼容' },
  { value: 'ark', label: '火山方舟 Seedream' },
  { value: 'sdwebui', label: 'SD WebUI' },
  { value: 'comfyui', label: 'ComfyUI' }
]

const ARK_DEFAULT_BASE_URL = 'https://ark.cn-beijing.volces.com/api/v3'
const ARK_MIN_PIXELS = 921600

function needsApiKey(provider: ImageProvider): boolean {
  return provider === 'openai' || provider === 'ark'
}

interface FormState {
  id: string | null
  name: string
  provider: ImageProvider
  baseUrl: string
  model: string
  apiKey: string
  width: string
  height: string
  steps: string
  sampler: string
  negativePrompt: string
}

const EMPTY_FORM: FormState = {
  id: null,
  name: '',
  provider: 'openai',
  baseUrl: '',
  model: '',
  apiKey: '',
  width: '512',
  height: '768',
  steps: '20',
  sampler: '',
  negativePrompt: ''
}

function toForm(profile: ImageProfileView): FormState {
  return {
    id: profile.id,
    name: profile.name,
    provider: profile.provider,
    baseUrl: profile.baseUrl,
    model: profile.model ?? '',
    apiKey: '',
    width: String(profile.width),
    height: String(profile.height),
    steps: String(profile.steps),
    sampler: profile.sampler ?? '',
    negativePrompt: profile.negativePrompt ?? ''
  }
}

export default function ImageTab({
  profiles,
  activeProfileId,
  onSave,
  onDelete,
  onSetDefault,
  onTestConnection,
  onListCheckpoints
}: ImageTabProps): JSX.Element {
  const [form, setForm] = useState<FormState>(EMPTY_FORM)
  const [feedback, setFeedback] = useState<Feedback | null>(null)
  const [testing, setTesting] = useState(false)
  const [loadingCheckpoints, setLoadingCheckpoints] = useState(false)
  const [checkpoints, setCheckpoints] = useState<string[]>([])

  const editing = profiles.find((profile) => profile.id === form.id)

  function update<K extends keyof FormState>(key: K, value: FormState[K]): void {
    setForm((previous) => ({ ...previous, [key]: value }))
  }

  function handleProviderChange(provider: ImageProvider): void {
    setForm((previous) => {
      const next = { ...previous, provider }
      const pixels = Number(previous.width) * Number(previous.height)
      if (provider === 'ark') {
        if (!previous.baseUrl.trim()) next.baseUrl = ARK_DEFAULT_BASE_URL
        if (!Number.isFinite(pixels) || pixels < ARK_MIN_PIXELS) {
          next.width = '1024'
          next.height = '1024'
        }
      }
      return next
    })
  }

  function buildInput(): ImageProfileInput {
    const input: ImageProfileInput = {
      name: form.name.trim(),
      provider: form.provider,
      baseUrl: form.baseUrl.trim(),
      width: Number(form.width),
      height: Number(form.height),
      steps: Number(form.steps)
    }
    if (form.id) input.id = form.id
    if (form.model.trim()) input.model = form.model.trim()
    if (needsApiKey(form.provider) && form.apiKey.trim()) {
      input.apiKey = form.apiKey.trim()
    }
    if (form.provider === 'sdwebui' && form.sampler.trim()) {
      input.sampler = form.sampler.trim()
    }
    if (form.negativePrompt.trim()) {
      input.negativePrompt = form.negativePrompt.trim()
    }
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

  async function handleLoadCheckpoints(): Promise<void> {
    setFeedback(null)
    setLoadingCheckpoints(true)

    try {
      const result = await onListCheckpoints(buildInput())
      if (result.ok) {
        setCheckpoints(result.checkpoints)
        setFeedback({
          ok: true,
          message: `已读取 ${result.checkpoints.length} 个 checkpoint`
        })
      } else {
        setCheckpoints([])
        setFeedback({
          ok: false,
          message: result.message ?? '拉取失败，可手动填写 checkpoint'
        })
      }
    } catch (error) {
      setFeedback({ ok: false, message: messageOf(error) })
    } finally {
      setLoadingCheckpoints(false)
    }
  }

  async function handleDelete(): Promise<void> {
    if (!editing) return
    if (!window.confirm(`删除生图配置「${editing.name}」？`)) return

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

  const modelLabel =
    form.provider === 'comfyui'
      ? 'checkpoint'
      : form.provider === 'ark'
        ? '模型 ID'
        : '模型'

  return (
    <div className="flex min-h-0 flex-1">
      <aside className="glass-soft my-3 ml-3 w-[220px] shrink-0 overflow-y-auto rounded-2xl p-3">
        <button
          type="button"
          onClick={() => {
            setForm(EMPTY_FORM)
            setCheckpoints([])
            setFeedback(null)
          }}
          className={`${SECONDARY_BUTTON_CLASS} w-full`}
        >
          新增配置
        </button>

        {profiles.length === 0 ? (
          <p className="mt-4 px-1 text-xs text-ink-tertiary">还没有生图配置</p>
        ) : (
          <ul className="mt-3 space-y-1">
            {profiles.map((profile) => (
              <li key={profile.id}>
                <button
                  type="button"
                  aria-current={form.id === profile.id ? 'true' : undefined}
                  onClick={() => {
                    setForm(toForm(profile))
                    setCheckpoints([])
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
        aria-label="生图配置表单"
        onSubmit={handleSubmit}
        className="min-w-0 flex-1 overflow-y-auto p-5"
      >
        <div className="grid gap-4">
          <div>
            <label
              htmlFor="image-name"
              className="mb-1 block text-xs text-ink-secondary"
            >
              名称
            </label>
            <input
              id="image-name"
              aria-label="生图配置名称"
              value={form.name}
              onChange={(event) => update('name', event.target.value)}
              className={FIELD_CLASS}
            />
          </div>

          <div>
            <span className="mb-1 block text-xs text-ink-secondary">服务类型</span>
            <GlassSelect
              ariaLabel="服务类型"
              value={form.provider}
              onChange={(value) => handleProviderChange(value as ImageProvider)}
              size="md"
              className="w-full"
              options={PROVIDERS.map((provider) => ({
                value: provider.value,
                label: provider.label
              }))}
            />
          </div>

          <div>
            <label
              htmlFor="image-base-url"
              className="mb-1 block text-xs text-ink-secondary"
            >
              Base URL
            </label>
            <input
              id="image-base-url"
              aria-label="Base URL"
              value={form.baseUrl}
              onChange={(event) => update('baseUrl', event.target.value)}
              placeholder={
                form.provider === 'comfyui'
                  ? 'http://127.0.0.1:8188'
                  : form.provider === 'sdwebui'
                    ? 'http://127.0.0.1:7860'
                    : form.provider === 'ark'
                      ? ARK_DEFAULT_BASE_URL
                      : 'https://api.example.com/v1'
              }
              className={FIELD_CLASS}
            />
          </div>

          <div>
            <label
              htmlFor="image-model"
              className="mb-1 block text-xs text-ink-secondary"
            >
              {modelLabel}
            </label>
            <div className="flex items-center gap-2">
              <input
                id="image-model"
                aria-label={modelLabel}
                list={form.provider === 'comfyui' ? 'comfy-checkpoints' : undefined}
                value={form.model}
                onChange={(event) => update('model', event.target.value)}
                placeholder={
                  form.provider === 'comfyui'
                    ? '选择或手动填写 checkpoint 文件名'
                    : form.provider === 'sdwebui'
                      ? '留空使用当前已加载模型'
                      : form.provider === 'ark'
                        ? '例如 doubao-seedream-4-5-251128 或接入点 ID'
                        : '例如 dall-e-3'
                }
                className={FIELD_CLASS}
              />
              {form.provider === 'comfyui' && (
                <button
                  type="button"
                  onClick={() => void handleLoadCheckpoints()}
                  disabled={loadingCheckpoints}
                  className={`${SECONDARY_BUTTON_CLASS} shrink-0`}
                >
                  {loadingCheckpoints ? '拉取中…' : '拉取模型'}
                </button>
              )}
            </div>
            {form.provider === 'comfyui' && (
              <datalist id="comfy-checkpoints">
                {checkpoints.map((name) => (
                  <option key={name} value={name} />
                ))}
              </datalist>
            )}
            {form.provider === 'comfyui' && (
              <p className="mt-1 text-[11px] text-ink-tertiary">
                拉取失败时可直接手动填写 checkpoint 文件名。
              </p>
            )}
          </div>

          {needsApiKey(form.provider) && (
            <div>
              <label
                htmlFor="image-api-key"
                className="mb-1 block text-xs text-ink-secondary"
              >
                API Key
              </label>
              <input
                id="image-api-key"
                type="password"
                autoComplete="off"
                aria-label="生图 API Key"
                value={form.apiKey}
                onChange={(event) => update('apiKey', event.target.value)}
                placeholder={
                  editing
                    ? `已保存：${editing.apiKeyMasked || '****'}（留空不修改）`
                    : '请输入 API Key'
                }
                className={FIELD_CLASS}
              />
            </div>
          )}

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label
                htmlFor="image-width"
                className="mb-1 block text-xs text-ink-secondary"
              >
                宽度
              </label>
              <input
                id="image-width"
                type="number"
                min={256}
                max={2048}
                step={64}
                aria-label="宽度"
                value={form.width}
                onChange={(event) => update('width', event.target.value)}
                className={FIELD_CLASS}
              />
            </div>
            <div>
              <label
                htmlFor="image-height"
                className="mb-1 block text-xs text-ink-secondary"
              >
                高度
              </label>
              <input
                id="image-height"
                type="number"
                min={256}
                max={2048}
                step={64}
                aria-label="高度"
                value={form.height}
                onChange={(event) => update('height', event.target.value)}
                className={FIELD_CLASS}
              />
            </div>
            <div>
              <label
                htmlFor="image-steps"
                className="mb-1 block text-xs text-ink-secondary"
              >
                采样步数
              </label>
              <input
                id="image-steps"
                type="number"
                min={1}
                max={150}
                aria-label="采样步数"
                value={form.steps}
                onChange={(event) => update('steps', event.target.value)}
                className={FIELD_CLASS}
              />
            </div>
          </div>

          {form.provider === 'ark' && (
            <p className="text-[11px] text-ink-tertiary">
              方舟要求宽×高总像素 ≥ 921600（如 1024×1024），单边 256–2048。接口返回 JPEG，保存时会自动转为 PNG。
            </p>
          )}

          {form.provider === 'sdwebui' && (
            <div>
              <label
                htmlFor="image-sampler"
                className="mb-1 block text-xs text-ink-secondary"
              >
                采样器
              </label>
              <input
                id="image-sampler"
                aria-label="采样器"
                value={form.sampler}
                onChange={(event) => update('sampler', event.target.value)}
                placeholder="例如 Euler a"
                className={FIELD_CLASS}
              />
            </div>
          )}

          <div>
            <label
              htmlFor="image-negative"
              className="mb-1 block text-xs text-ink-secondary"
            >
              负向提示词
            </label>
            <textarea
              id="image-negative"
              aria-label="负向提示词"
              value={form.negativePrompt}
              onChange={(event) => update('negativePrompt', event.target.value)}
              rows={2}
              className={FIELD_CLASS}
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
          <button type="submit" className={PRIMARY_BUTTON_CLASS}>
            保存生图配置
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
