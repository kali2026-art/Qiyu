import { useState, type FormEvent } from 'react'
import type { Persona, PersonaInput } from '@shared/types'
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
}

interface FormState {
  id: string | null
  name: string
  description: string
  systemPrompt: string
  builtin: boolean
}

const EMPTY_FORM: FormState = {
  id: null,
  name: '',
  description: '',
  systemPrompt: '',
  builtin: false
}

function toForm(persona: Persona): FormState {
  return {
    id: persona.id,
    name: persona.name,
    description: persona.description,
    systemPrompt: persona.systemPrompt,
    builtin: persona.builtin
  }
}

export default function PersonasTab({
  personas,
  onSave,
  onDelete,
  onDuplicate
}: PersonasTabProps): JSX.Element {
  const [form, setForm] = useState<FormState>(EMPTY_FORM)
  const [feedback, setFeedback] = useState<Feedback | null>(null)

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
      systemPrompt: form.systemPrompt.trim()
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
                className={`w-full truncate rounded-md px-2 py-1.5 text-left text-sm ${
                  form.id === persona.id
                    ? 'bg-accent-soft text-ink'
                    : 'text-ink-secondary hover:text-ink'
                }`}
              >
                {persona.name}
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
                  className={`w-full truncate rounded-md px-2 py-1.5 text-left text-sm ${
                    form.id === persona.id
                      ? 'bg-accent-soft text-ink'
                      : 'text-ink-secondary hover:text-ink'
                  }`}
                >
                  {persona.name}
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
