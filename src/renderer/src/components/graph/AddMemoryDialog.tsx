import { useEffect, useMemo, useRef, useState } from 'react'
import type {
  MemoryAddInput,
  MemoryKind
} from '@shared/types'
import { MEMORY_CONTENT_LIMITS } from '@shared/types'
import {
  memoryContentError,
  memoryContentLength
} from '@shared/memory'
import type {
  MemoryDomainId,
  MemorySubcategoryId
} from '@shared/memory-taxonomy'
import {
  MEMORY_DOMAINS,
  UNCATEGORIZED_LABEL
} from '@shared/memory-taxonomy'
import type { MemoryGraphScopeMeta } from '@shared/memory-graph'
import GlassSelect from '../GlassSelect'

export interface AddMemoryDialogProps {
  open: boolean
  scopes: MemoryGraphScopeMeta[]
  defaultScopeId: string | null
  onClose: () => void
  onSubmit: (input: MemoryAddInput) => Promise<string | null>
}

const KIND_OPTIONS = [
  { value: 'core', label: '核心记忆' },
  { value: 'detail', label: '细节记忆' }
]

const DOMAIN_OPTIONS = [
  { value: '', label: UNCATEGORIZED_LABEL },
  ...MEMORY_DOMAINS.map((domain) => ({ value: domain.id, label: domain.label }))
]

function parseTriggers(value: string): string[] {
  return value
    .split(/[,，、\n]+/)
    .map((item) => item.trim())
    .filter(Boolean)
}

export default function AddMemoryDialog({
  open,
  scopes,
  defaultScopeId,
  onClose,
  onSubmit
}: AddMemoryDialogProps): JSX.Element | null {
  const [scopeId, setScopeId] = useState('')
  const [kind, setKind] = useState<MemoryKind>('detail')
  const [content, setContent] = useState('')
  const [domain, setDomain] = useState('')
  const [subcategory, setSubcategory] = useState('')
  const [triggers, setTriggers] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const wasOpen = useRef(false)
  useEffect(() => {
    const opening = open && !wasOpen.current
    wasOpen.current = open
    // 后台刷新 scopes 时保留正在编辑的草稿，只在打开弹窗时初始化。
    if (!opening) return
    const fallback = defaultScopeId ?? scopes[0]?.id ?? ''
    setScopeId(fallback)
    setKind('detail')
    setContent('')
    setDomain('')
    setSubcategory('')
    setTriggers('')
    setBusy(false)
    setError(null)
  }, [open, defaultScopeId, scopes])

  const scopeOptions = useMemo(
    () =>
      scopes.map((scope) => ({
        value: scope.id,
        label: `${scope.conversationTitle} · ${scope.personaName}`
      })),
    [scopes]
  )

  const subcategoryOptions = useMemo(() => {
    const def = MEMORY_DOMAINS.find((item) => item.id === domain)
    return def
      ? def.subcategories.map((item) => ({ value: item.id, label: item.label }))
      : []
  }, [domain])

  if (!open) return null

  const contentError = memoryContentError(kind, content)

  async function submit(): Promise<void> {
    if (busy) return
    const scope = scopes.find((item) => item.id === scopeId)
    if (!scope) {
      setError('请选择要写入的会话')
      return
    }
    const message = memoryContentError(kind, content)
    if (message) {
      setError(message)
      return
    }

    setBusy(true)
    const result = await onSubmit({
      conversationId: scope.conversationId,
      personaId: scope.personaId,
      kind,
      content,
      domain: (domain as MemoryDomainId) || null,
      subcategory: (subcategory as MemorySubcategoryId) || null,
      triggers: parseTriggers(triggers)
    })
    setBusy(false)

    if (result) {
      setError(result)
      return
    }
    onClose()
  }

  return (
    <div
      className="fixed inset-0 z-40 flex animate-fade-in items-center justify-center bg-[rgba(74,58,44,0.20)] backdrop-blur-[3px]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="新增记忆"
        className="glass-strong flex w-[420px] flex-col rounded-[24px] p-4"
      >
        <header className="mb-3 flex items-center justify-between">
          <h2 className="serif text-sm">新增一条记忆</h2>
          <button
            type="button"
            onClick={onClose}
            className="interactive rounded-lg px-2 py-0.5 text-xs text-ink-secondary hover:bg-accent-soft hover:text-ink"
          >
            关闭
          </button>
        </header>

        {scopes.length === 0 ? (
          <p className="text-xs leading-6 text-ink-tertiary">
            还没有可写入的会话记忆。先开始一段对话，或在聊天页手动保存一条记忆。
          </p>
        ) : (
          <>
            <label className="mb-1 block text-[11px] text-ink-secondary" htmlFor="graph-add-scope">
              写入到
            </label>
            <GlassSelect
              ariaLabel="选择写入的记忆会话"
              value={scopeId}
              onChange={(value) => setScopeId(value)}
              options={scopeOptions}
              size="sm"
              className="mb-2 w-full"
            />

            <div className="mb-2 grid grid-cols-3 gap-1.5">
              <GlassSelect
                ariaLabel="记忆类型"
                value={kind}
                onChange={(value) => setKind(value as MemoryKind)}
                options={KIND_OPTIONS}
                size="xs"
              />
              <GlassSelect
                ariaLabel="记忆领域"
                value={domain}
                onChange={(value) => {
                  setDomain(value)
                  setSubcategory('')
                }}
                options={DOMAIN_OPTIONS}
                size="xs"
              />
              <GlassSelect
                ariaLabel="记忆子类"
                value={subcategory}
                onChange={(value) => setSubcategory(value)}
                options={
                  subcategoryOptions.length > 0
                    ? subcategoryOptions
                    : [{ value: '', label: '先选领域' }]
                }
                size="xs"
                disabled={subcategoryOptions.length === 0}
              />
            </div>

            <textarea
              aria-label="记忆内容"
              value={content}
              onChange={(event) => {
                setContent(event.target.value)
                setError(null)
              }}
              rows={4}
              placeholder="要记住的内容"
              className="glass-field w-full resize-none rounded-xl px-2.5 py-2 text-xs leading-5 outline-none"
            />
            <div className="mt-1 flex items-center justify-between text-[11px] text-ink-tertiary">
              <span>{content.trim() ? contentError ?? '' : ''}</span>
              <span>
                {memoryContentLength(content)}/{MEMORY_CONTENT_LIMITS[kind]}
              </span>
            </div>

            <input
              aria-label="触发词"
              value={triggers}
              onChange={(event) => setTriggers(event.target.value)}
              placeholder="触发词（可选，用顿号分隔）"
              className="glass-field mt-2 w-full rounded-xl px-2.5 py-1.5 text-[11px] outline-none"
            />

            {error && (
              <p role="alert" className="mt-2 text-[11px] text-danger">
                {error}
              </p>
            )}

            <div className="mt-3 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="text-xs text-ink-secondary"
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => void submit()}
                disabled={busy || Boolean(contentError)}
                className="interactive rounded-xl bg-[linear-gradient(142deg,#d1845b,#a8573a)] px-3 py-1.5 text-xs text-[#fff8f3] shadow-[4px_4px_11px_rgba(168,110,80,0.42),-3px_-3px_9px_rgba(255,255,255,0.7)] disabled:opacity-40 disabled:shadow-none"
              >
                {busy ? '保存中…' : '保存'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
