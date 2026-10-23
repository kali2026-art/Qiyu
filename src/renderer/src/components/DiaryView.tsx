import { useEffect, useState } from 'react'
import { DIARY_LIMITS, type DiaryEntry, type Persona } from '@shared/types'
import type { DiaryEditInput } from '../stores/chatStore'

export interface DiaryViewProps {
  personas: Persona[]
  personaId: string | null
  entries: DiaryEntry[]
  loading: boolean
  error: string | null
  onClose: () => void
  onChangePersona: (personaId: string | null) => void
  onGenerate: (date: string) => Promise<string | null>
  onSave: (input: DiaryEditInput) => Promise<string | null>
  onDelete: (date: string) => Promise<void>
}

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

function dateParts(date: string): Date {
  const [year, month, day] = date.split('-').map(Number)
  return new Date(year, month - 1, day)
}

function localDateKey(): string {
  const now = new Date()
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

function monthLabel(date: string): string {
  const value = dateParts(date)
  return `${value.getFullYear()} 年 ${value.getMonth() + 1} 月`
}

function fullDateLabel(date: string): string {
  const value = dateParts(date)
  return `${value.getFullYear()} 年 ${value.getMonth() + 1} 月 ${value.getDate()} 日 · ${
    WEEKDAYS[value.getDay()]
  }`
}

export default function DiaryView({
  personas,
  personaId,
  entries,
  loading,
  error,
  onClose,
  onChangePersona,
  onGenerate,
  onSave,
  onDelete
}: DiaryViewProps): JSX.Element {
  const today = localDateKey()
  const [selectedDate, setSelectedDate] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)
  const [title, setTitle] = useState('')
  const [content, setContent] = useState('')
  const [mood, setMood] = useState('')
  const [status, setStatus] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    setSelectedDate(null)
    setEditing(false)
    setStatus(null)
  }, [personaId])

  useEffect(() => {
    if (entries.length === 0) {
      if (selectedDate !== null) setSelectedDate(null)
      return
    }
    if (!selectedDate || !entries.some((entry) => entry.date === selectedDate)) {
      setSelectedDate(entries[0].date)
    }
  }, [entries, selectedDate])

  const selected = entries.find((entry) => entry.date === selectedDate) ?? null
  const personaName = personaId
    ? personas.find((persona) => persona.id === personaId)?.name ?? '已删除的人格'
    : '默认助手'

  const groups: Array<{ month: string; items: DiaryEntry[] }> = []
  for (const entry of entries) {
    const month = monthLabel(entry.date)
    const last = groups[groups.length - 1]
    if (last && last.month === month) last.items.push(entry)
    else groups.push({ month, items: [entry] })
  }

  function startEditing(entry: DiaryEntry): void {
    setEditing(true)
    setTitle(entry.title)
    setContent(entry.content)
    setMood(entry.mood ?? '')
    setStatus(null)
  }

  async function generate(date: string): Promise<void> {
    if (busy) return
    setBusy(true)
    setStatus(null)

    const message = await onGenerate(date)
    setBusy(false)

    if (message) {
      setStatus(message)
      return
    }
    setSelectedDate(date)
    setEditing(false)
  }

  async function save(): Promise<void> {
    if (!selected) return

    const nextTitle = title.trim()
    const nextContent = content.trim()
    if (!nextTitle) {
      setStatus('标题不能为空')
      return
    }
    if (!nextContent) {
      setStatus('正文不能为空')
      return
    }

    setBusy(true)
    setStatus(null)
    const message = await onSave({
      date: selected.date,
      title: nextTitle,
      content: nextContent,
      mood: mood.trim() || undefined
    })
    setBusy(false)

    if (message) {
      setStatus(message)
      return
    }
    setEditing(false)
  }

  async function remove(entry: DiaryEntry): Promise<void> {
    if (!window.confirm(`删除「${entry.title}」这篇日记？此操作不可恢复。`)) return
    await onDelete(entry.date)
    setEditing(false)
    setStatus(null)
  }

  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-line bg-gradient-to-b from-white/30 to-transparent px-4">
        <h2 className="serif shrink-0 text-sm">日记</h2>
        <select
          aria-label="选择日记所属人格"
          value={personaId ?? '__none__'}
          onChange={(event) =>
            onChangePersona(event.target.value === '__none__' ? null : event.target.value)
          }
          className="glass-field max-w-48 rounded-lg px-2 py-1 text-xs outline-none focus:border-accent"
        >
          <option value="__none__">默认助手</option>
          {personas.map((persona) => (
            <option key={persona.id} value={persona.id}>
              {persona.name}
            </option>
          ))}
        </select>
        <span className="truncate text-xs text-ink-tertiary">{personaName} 的第一人称日记</span>

        <button
          type="button"
          onClick={() => void generate(today)}
          disabled={busy}
          className="glass-field interactive ml-auto shrink-0 rounded-xl px-3 py-1 text-xs text-ink-secondary hover:text-ink disabled:opacity-40"
        >
          {busy ? '生成中…' : '写今天的日记'}
        </button>
        <button
          type="button"
          onClick={onClose}
          className="interactive shrink-0 rounded-lg px-2 py-0.5 text-xs text-ink-secondary hover:bg-accent-soft hover:text-ink"
        >
          返回对话
        </button>
      </header>

      <div className="flex min-h-0 flex-1">
        <aside
          aria-label="日记日期列表"
          className="glass-soft my-2 ml-2 w-56 shrink-0 overflow-y-auto rounded-2xl px-2 py-3"
        >
          {loading && entries.length === 0 && (
            <p className="px-2 text-xs text-ink-tertiary">正在加载日记…</p>
          )}

          {!loading && entries.length === 0 && (
            <p className="px-2 text-xs leading-5 text-ink-tertiary">
              还没有日记。聊过天后，这里会出现属于这个人格的日记。
            </p>
          )}

          {groups.map((group) => (
            <section key={group.month} className="mb-3">
              <h3 className="mb-1 px-2 text-[11px] text-ink-tertiary">{group.month}</h3>
              <ul className="space-y-0.5">
                {group.items.map((entry) => {
                  const value = dateParts(entry.date)
                  const active = entry.date === selectedDate

                  return (
                    <li key={entry.date}>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedDate(entry.date)
                          setEditing(false)
                          setStatus(null)
                        }}
                        aria-current={active ? 'page' : undefined}
                        className={`interactive flex w-full items-center gap-2 rounded-xl px-2 py-1.5 text-left ${
                          active
                            ? 'bg-accent-soft text-ink shadow-[inset_0_1px_0_rgba(255,255,255,0.6)]'
                            : 'text-ink-secondary hover:bg-accent-soft hover:text-ink'
                        }`}
                      >
                        <span className="w-7 shrink-0 text-right text-sm tabular-nums">
                          {value.getDate()}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-xs">{entry.title}</span>
                          <span className="block text-[11px] text-ink-tertiary">
                            {WEEKDAYS[value.getDay()]}
                            {entry.date === today ? ' · 今天' : ''}
                          </span>
                        </span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            </section>
          ))}
        </aside>

        <section className="min-w-0 flex-1 overflow-y-auto px-6 py-5">
          {error && (
            <p role="alert" className="mb-3 text-xs text-danger">
              {error}
            </p>
          )}
          {status && (
            <p role="status" className="mb-3 text-xs text-ink-secondary">
              {status}
            </p>
          )}

          {!selected ? (
            <div className="mt-10 text-center text-sm leading-7 text-ink-tertiary">
              <p>选择左侧的一篇日记查看。</p>
              <p>也可以直接写今天的日记，内容只来自今天的对话。</p>
            </div>
          ) : editing ? (
            <div className="mx-auto flex max-w-2xl flex-col">
              <input
                aria-label="日记标题"
                value={title}
                maxLength={DIARY_LIMITS.title}
                onChange={(event) => setTitle(event.target.value)}
                className="glass-field w-full rounded-xl px-3 py-2 text-base outline-none focus:border-accent"
              />
              <input
                aria-label="日记心情"
                value={mood}
                maxLength={DIARY_LIMITS.mood}
                onChange={(event) => setMood(event.target.value)}
                placeholder="心情（可选）"
                className="glass-field mt-2 w-full rounded-xl px-3 py-1.5 text-xs outline-none focus:border-accent"
              />
              <textarea
                aria-label="日记正文"
                value={content}
                maxLength={DIARY_LIMITS.content}
                onChange={(event) => setContent(event.target.value)}
                rows={16}
                className="glass-field mt-2 w-full flex-1 resize-none rounded-xl px-3 py-2 text-sm leading-7 outline-none focus:border-accent"
              />
              <div className="mt-3 flex items-center gap-3 text-xs">
                <span className="text-ink-tertiary">
                  {Array.from(content).length}/{DIARY_LIMITS.content}
                </span>
                <span className="ml-auto flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => void save()}
                    disabled={busy}
                    className="interactive rounded-full bg-accent px-3 py-1 text-xs text-white shadow-[0_10px_22px_-12px_rgba(164,85,58,0.85)] disabled:opacity-40 disabled:shadow-none"
                  >
                    保存
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditing(false)
                      setStatus(null)
                    }}
                    className="glass-field interactive rounded-full px-3 py-1 text-xs text-ink-secondary hover:text-ink"
                  >
                    取消
                  </button>
                </span>
              </div>
            </div>
          ) : (
            <article className="glass animate-rise mx-auto max-w-2xl rounded-[22px] px-8 py-7">
              <h1 className="serif text-xl leading-8">{selected.title}</h1>
              <p className="mt-1 text-xs text-ink-tertiary">
                {fullDateLabel(selected.date)}
                {selected.mood ? ` · 心情：${selected.mood}` : ''}
                {` · ${selected.messageCount} 条消息`}
                {selected.edited ? ' · 已编辑' : ''}
              </p>

              <div className="mt-5 space-y-4 text-sm leading-7 text-ink">
                {selected.content
                  .split(/\n+/)
                  .map((paragraph) => paragraph.trim())
                  .filter(Boolean)
                  .map((paragraph, index) => (
                    <p key={index}>{paragraph}</p>
                  ))}
              </div>

              <div className="mt-8 flex items-center gap-2 border-t border-line pt-3 text-xs text-ink-secondary">
                <button
                  type="button"
                  onClick={() => startEditing(selected)}
                  className="interactive rounded-full px-2.5 py-0.5 hover:bg-accent-soft hover:text-ink"
                >
                  编辑
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (window.confirm('重新生成会覆盖当前内容，继续？')) {
                      void generate(selected.date)
                    }
                  }}
                  disabled={busy}
                  className="interactive rounded-full px-2.5 py-0.5 hover:bg-accent-soft hover:text-ink disabled:opacity-40"
                >
                  重新生成
                </button>
                <button
                  type="button"
                  onClick={() => void remove(selected)}
                  className="interactive rounded-full px-2.5 py-0.5 hover:bg-accent-soft hover:text-danger"
                >
                  删除
                </button>
              </div>
            </article>
          )}
        </section>
      </div>
    </div>
  )
}
