import { useEffect, useState, type FormEvent } from 'react'
import type {
  Persona,
  PersonaInput,
  PersonaVoice,
  VoiceStylePreset
} from '@shared/types'
import { VOICE_PRESETS, VOICE_STYLE_PRESETS, isVoiceDesignModel } from '@shared/types'
import VoiceBar from '../VoiceBar'
import {
  FIELD_CLASS,
  PRIMARY_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
  messageOf,
  type Feedback
} from './common'

export interface PersonasTabProps {
  personas: Persona[]
  onSave: (input: PersonaInput) => Promise<Persona>
  onDelete: (id: string) => Promise<void>
  onDuplicate: (id: string) => Promise<Persona>
  onSaveVoice: (personaId: string, input: PersonaVoice) => Promise<Persona>
  onPreviewVoice: (
    input: PersonaVoice
  ) => Promise<{ ok: boolean; message: string; sampleUrl?: string }>
  /** 语音模型 ID，voicedesign 下音色由描述生成 */
  voiceModel: string
  voiceReady: boolean
}

interface FormState {
  id: string | null
  name: string
  description: string
  systemPrompt: string
  builtin: boolean
  voice: string
  styleHint: string
}

const EMPTY_FORM: FormState = {
  id: null,
  name: '',
  description: '',
  systemPrompt: '',
  builtin: false,
  voice: '',
  styleHint: ''
}

function toForm(persona: Persona): FormState {
  return {
    id: persona.id,
    name: persona.name,
    description: persona.description,
    systemPrompt: persona.systemPrompt,
    builtin: persona.builtin,
    voice: persona.voice?.voice ?? '',
    styleHint: persona.voice?.styleHint ?? ''
  }
}

function voiceLabel(persona: Persona, design: boolean): string {
  if (design) return persona.voice?.styleHint || '默认音色'
  return persona.voice?.voice || '默认'
}

export default function PersonasTab({
  personas,
  onSave,
  onDelete,
  onDuplicate,
  onSaveVoice,
  onPreviewVoice,
  voiceModel,
  voiceReady
}: PersonasTabProps): JSX.Element {
  const design = isVoiceDesignModel(voiceModel)
  const [form, setForm] = useState<FormState>(EMPTY_FORM)
  const [feedback, setFeedback] = useState<Feedback | null>(null)
  const [previewing, setPreviewing] = useState(false)
  const [sampleUrl, setSampleUrl] = useState<string | null>(null)

  useEffect(() => {
    setSampleUrl(null)
  }, [form.id])

  const builtins = personas.filter((persona) => persona.builtin)
  const customs = personas.filter((persona) => !persona.builtin)

  function update<K extends keyof FormState>(key: K, value: FormState[K]): void {
    setForm((previous) => ({ ...previous, [key]: value }))
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    if (form.builtin) return
    setFeedback(null)

    const input: PersonaInput = {
      name: form.name.trim(),
      description: form.description.trim(),
      systemPrompt: form.systemPrompt.trim(),
      voice: { voice: form.voice, styleHint: form.styleHint.trim() }
    }
    if (form.id) input.id = form.id

    try {
      const saved = await onSave(input)
      setForm(toForm(saved))
      setFeedback({ ok: true, message: '已保存' })
    } catch (error) {
      setFeedback({ ok: false, message: messageOf(error) })
    }
  }

  /** 内置人格不可整体保存，音色改动即时提交 */
  async function persistVoice(voice: string, styleHint: string): Promise<void> {
    if (!form.id) return

    try {
      const saved = await onSaveVoice(form.id, { voice, styleHint })
      setForm(toForm(saved))
      setFeedback({ ok: true, message: '音色已更新' })
    } catch (error) {
      setFeedback({ ok: false, message: messageOf(error) })
    }
  }

  function changeVoice(value: string): void {
    update('voice', value)
    setSampleUrl(null)
    if (form.builtin) void persistVoice(value, form.styleHint.trim())
  }

  /** 风格类音色（如萝莉音）由受支持的音色 + 风格提示组合而成 */
  function applyPreset(preset: VoiceStylePreset): void {
    setForm((previous) => ({
      ...previous,
      voice: preset.voice,
      styleHint: preset.styleHint
    }))
    setSampleUrl(null)
    if (form.builtin) void persistVoice(preset.voice, preset.styleHint)
  }

  async function runPreview(): Promise<void> {
    if (previewing || !voiceReady) return

    setPreviewing(true)
    setFeedback(null)
    setSampleUrl(null)
    try {
      const result = await onPreviewVoice({
        voice: form.voice,
        styleHint: form.styleHint.trim()
      })
      if (result.ok && result.sampleUrl) {
        setSampleUrl(result.sampleUrl)
      } else {
        setFeedback({ ok: false, message: result.message })
      }
    } catch (error) {
      setFeedback({ ok: false, message: messageOf(error) })
    } finally {
      setPreviewing(false)
    }
  }

  async function handleDuplicate(): Promise<void> {
    if (!form.id) return
    setFeedback(null)

    try {
      const created = await onDuplicate(form.id)
      setForm(toForm(created))
      setFeedback({ ok: true, message: '已复制为自定义人格' })
    } catch (error) {
      setFeedback({ ok: false, message: messageOf(error) })
    }
  }

  async function handleDelete(): Promise<void> {
    if (!form.id || form.builtin) return
    const name = form.name
    if (!window.confirm(`删除人格「${name}」？`)) return

    setFeedback(null)

    try {
      await onDelete(form.id)
      setForm(EMPTY_FORM)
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
          新增人格
        </button>

        <p className="mt-4 px-1 text-[11px] text-ink-tertiary">内置</p>
        <ul className="mt-1 space-y-1">
          {builtins.map((persona) => (
            <li key={persona.id}>
              <button
                type="button"
                aria-current={form.id === persona.id ? 'true' : undefined}
                onClick={() => {
                  setForm(toForm(persona))
                  setFeedback(null)
                }}
                className={`w-full rounded-md px-2 py-1.5 text-left ${
                  form.id === persona.id
                    ? 'bg-accent-soft text-ink'
                    : 'text-ink-secondary hover:text-ink'
                }`}
              >
                <span className="block truncate text-sm">{persona.name}</span>
                <span className="mt-0.5 block truncate text-[11px] text-ink-tertiary">
                  {voiceLabel(persona, design)}
                </span>
              </button>
            </li>
          ))}
        </ul>

        <p className="mt-4 px-1 text-[11px] text-ink-tertiary">我的</p>
        {customs.length === 0 ? (
          <p className="mt-1 px-1 text-xs text-ink-tertiary">还没有自定义人格</p>
        ) : (
          <ul className="mt-1 space-y-1">
            {customs.map((persona) => (
              <li key={persona.id}>
                <button
                  type="button"
                  aria-current={form.id === persona.id ? 'true' : undefined}
                  onClick={() => {
                    setForm(toForm(persona))
                    setFeedback(null)
                  }}
                  className={`w-full rounded-md px-2 py-1.5 text-left ${
                    form.id === persona.id
                      ? 'bg-accent-soft text-ink'
                      : 'text-ink-secondary hover:text-ink'
                  }`}
                >
                  <span className="block truncate text-sm">{persona.name}</span>
                  <span className="mt-0.5 block truncate text-[11px] text-ink-tertiary">
                    {voiceLabel(persona, design)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </aside>

      <form
        aria-label="人格表单"
        onSubmit={handleSubmit}
        className="min-w-0 flex-1 overflow-y-auto p-5"
      >
        <div className="grid gap-4">
          <div>
            <label
              htmlFor="persona-name"
              className="mb-1 block text-xs text-ink-secondary"
            >
              名称
            </label>
            <input
              id="persona-name"
              aria-label="人格名称"
              readOnly={form.builtin}
              value={form.name}
              onChange={(event) => update('name', event.target.value)}
              className={FIELD_CLASS}
            />
          </div>

          <div>
            <label
              htmlFor="persona-description"
              className="mb-1 block text-xs text-ink-secondary"
            >
              描述
            </label>
            <input
              id="persona-description"
              aria-label="人格描述"
              readOnly={form.builtin}
              value={form.description}
              onChange={(event) => update('description', event.target.value)}
              placeholder="一句话说明这个人格"
              className={FIELD_CLASS}
            />
          </div>

          <div>
            <label
              htmlFor="persona-prompt"
              className="mb-1 block text-xs text-ink-secondary"
            >
              系统设定
            </label>
            <textarea
              id="persona-prompt"
              aria-label="系统设定"
              readOnly={form.builtin}
              value={form.systemPrompt}
              onChange={(event) => update('systemPrompt', event.target.value)}
              rows={10}
              className={FIELD_CLASS}
            />
          </div>

          <div className="glass-soft rounded-xl p-3">
            <p className="text-xs font-medium text-ink-secondary">语音</p>
            <p className="mt-0.5 text-[11px] text-ink-tertiary">
              {design
                ? form.builtin
                  ? '音色由描述生成，改动会即时保存'
                  : '当前模型用一段描述生成音色'
                : form.builtin
                  ? '内置人格的音色改动会即时保存'
                  : '音色留空时回落到 mimo_default'}
            </p>

            <div className="mt-2 grid gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] text-ink-tertiary">音色预设</span>
                {VOICE_STYLE_PRESETS.map((preset) => {
                  const active =
                    form.voice === preset.voice &&
                    form.styleHint.trim() === preset.styleHint
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => applyPreset(preset)}
                      className={`${SECONDARY_BUTTON_CLASS} ${
                        active ? 'text-ink' : ''
                      }`}
                    >
                      {preset.label}
                    </button>
                  )
                })}
              </div>

              <label className="block text-xs text-ink-secondary">
                <span>音色</span>
                <select
                  aria-label="人格音色"
                  value={form.voice}
                  disabled={design}
                  onChange={(event) => changeVoice(event.target.value)}
                  className={`${FIELD_CLASS} mt-1 disabled:opacity-50`}
                >
                  <option value="">默认</option>
                  {VOICE_PRESETS.map((voice) => (
                    <option key={voice} value={voice}>
                      {voice}
                    </option>
                  ))}
                </select>
                {design && (
                  <span className="mt-1 block text-[11px] text-ink-tertiary">
                    当前模型由描述生成音色，这里的选择不生效
                  </span>
                )}
              </label>

              <label className="block text-xs text-ink-secondary">
                <span>{design ? '音色描述' : '风格提示'}</span>
                <input
                  aria-label={design ? '音色描述' : '语音风格提示'}
                  value={form.styleHint}
                  maxLength={120}
                  onChange={(event) => update('styleHint', event.target.value)}
                  onBlur={() => {
                    setSampleUrl(null)
                    if (form.builtin) void persistVoice(form.voice, form.styleHint.trim())
                  }}
                  placeholder={
                    design
                      ? '例如：清脆灵动的幼年女声，语速轻快，尾音上扬'
                      : '例如：语速偏慢，语气温柔，句尾轻微上扬'
                  }
                  className={`${FIELD_CLASS} mt-1`}
                />
              </label>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={previewing || !voiceReady}
                  title={
                    voiceReady ? undefined : '需要先在「语音朗读」里启用并配置 API Key'
                  }
                  onClick={() => void runPreview()}
                  className={SECONDARY_BUTTON_CLASS}
                >
                  {previewing ? '合成中…' : '试听音色'}
                </button>
                {sampleUrl && <VoiceBar src={sampleUrl} duration={3} />}
              </div>
              {!voiceReady && (
                <p className="text-[11px] text-ink-tertiary">
                  需要先在「语音朗读」里启用并配置 API Key 才能试听
                </p>
              )}
            </div>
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
          {form.builtin ? (
            <button
              type="button"
              onClick={() => void handleDuplicate()}
              className={PRIMARY_BUTTON_CLASS}
            >
              复制为自定义
            </button>
          ) : (
            <button type="submit" className={PRIMARY_BUTTON_CLASS}>
              保存人格
            </button>
          )}
          {form.id && !form.builtin && (
            <button
              type="button"
              onClick={() => void handleDelete()}
              className="rounded-md px-3 py-1.5 text-sm text-danger hover:bg-accent-soft"
            >
              删除人格
            </button>
          )}
        </div>
      </form>
    </div>
  )
}
