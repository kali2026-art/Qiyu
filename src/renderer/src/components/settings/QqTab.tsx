import { useEffect, useState, type FormEvent } from 'react'
import type { Persona, QqConfig, QqConfigInput, QqStatus } from '@shared/types'
import {
  FIELD_CLASS,
  PRIMARY_BUTTON_CLASS,
  messageOf
} from './common'

export interface QqTabProps {
  config: QqConfig
  status: QqStatus
  personas: Persona[]
  onSave: (input: QqConfigInput) => Promise<QqStatus>
}

interface Feedback {
  tone: 'ok' | 'error'
  message: string
}

function formatTime(value: number | null): string {
  if (!value) return '暂无'
  return new Date(value).toLocaleTimeString('zh-CN', {
    hour: '2-digit',
    minute: '2-digit'
  })
}

export default function QqTab({
  config,
  status,
  personas,
  onSave
}: QqTabProps): JSX.Element {
  const [enabled, setEnabled] = useState(config.enabled)
  const [apiBaseUrl, setApiBaseUrl] = useState(config.apiBaseUrl)
  const [accessToken, setAccessToken] = useState(config.accessToken)
  const [portText, setPortText] = useState(String(config.listenPort))
  const [personaId, setPersonaId] = useState(config.personaId ?? '')
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState<Feedback | null>(null)

  useEffect(() => {
    setEnabled(config.enabled)
    setApiBaseUrl(config.apiBaseUrl)
    setAccessToken(config.accessToken)
    setPortText(String(config.listenPort))
    setPersonaId(config.personaId ?? '')
  }, [
    config.enabled,
    config.apiBaseUrl,
    config.accessToken,
    config.listenPort,
    config.personaId
  ])

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault()
    if (busy) return

    const port = Number(portText)
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      setFeedback({ tone: 'error', message: '监听端口需为 1-65535 之间的整数' })
      return
    }

    setBusy(true)
    setFeedback(null)
    try {
      const next = await onSave({
        enabled,
        apiBaseUrl: apiBaseUrl.trim(),
        accessToken: accessToken.trim(),
        listenPort: port,
        personaId: personaId || null
      })
      setFeedback({
        tone: 'ok',
        message: next.running
          ? `已保存，正在监听 127.0.0.1:${next.port}`
          : enabled
            ? '已保存，但服务未能启动，请检查端口是否被占用'
            : '已保存，QQ 接入已关闭'
      })
    } catch (error) {
      setFeedback({ tone: 'error', message: messageOf(error) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <form
      onSubmit={(event) => void submit(event)}
      aria-label="QQ 接入配置表单"
      className="flex min-h-0 flex-1 gap-5 overflow-y-auto px-5 py-4"
    >
      <div className="min-w-0 flex-1">
        <h3 className="text-sm font-medium">QQ 机器人</h3>
        <p className="mt-1 text-xs leading-relaxed text-ink-tertiary">
          通过 OneBot 11 兼容端（NapCat / LLOneBot）接入。私聊消息全部响应，群聊仅响应 @
          机器人。每个 QQ 会话会自动建立独立对话。
        </p>

        {feedback && (
          <div
            role="status"
            className={`mt-3 rounded-xl border px-3 py-2 text-xs ${
              feedback.tone === 'error'
                ? 'border-danger bg-[rgba(163,59,43,0.06)] text-danger'
                : 'border-line bg-accent-soft text-ink-secondary'
            }`}
          >
            {feedback.message}
          </div>
        )}

        <div className="mt-4 space-y-3">
          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="text-xs text-ink-secondary">启用 QQ 接入</p>
              <p className="mt-0.5 text-[11px] text-ink-tertiary">
                开启后会在本机启动消息接收服务
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={enabled}
              aria-label="启用 QQ 接入"
              onClick={() => setEnabled((value) => !value)}
              className={`interactive h-6 w-11 shrink-0 rounded-full p-0.5 transition-colors ${
                enabled ? 'bg-[rgba(192,112,76,0.9)]' : 'glass-sunken'
              }`}
            >
              <span
                className={`block h-5 w-5 rounded-full bg-[#fff8f3] shadow transition-transform ${
                  enabled ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          <label className="block text-xs text-ink-secondary">
            <span>NapCat API 地址</span>
            <input
              value={apiBaseUrl}
              onChange={(event) => setApiBaseUrl(event.target.value)}
              placeholder="http://127.0.0.1:3000"
              className={`${FIELD_CLASS} mt-1`}
            />
          </label>

          <label className="block text-xs text-ink-secondary">
            <span>Access Token</span>
            <input
              type="password"
              value={accessToken}
              onChange={(event) => setAccessToken(event.target.value)}
              placeholder="未设置可留空"
              className={`${FIELD_CLASS} mt-1`}
            />
          </label>

          <label className="block text-xs text-ink-secondary">
            <span>本地监听端口</span>
            <input
              inputMode="numeric"
              value={portText}
              onChange={(event) => setPortText(event.target.value)}
              className={`${FIELD_CLASS} mt-1`}
            />
          </label>

          <label className="block text-xs text-ink-secondary">
            <span>使用人格</span>
            <select
              value={personaId}
              onChange={(event) => setPersonaId(event.target.value)}
              className={`${FIELD_CLASS} mt-1`}
            >
              <option value="">不使用人格</option>
              {personas.map((persona) => (
                <option key={persona.id} value={persona.id}>
                  {persona.name}
                </option>
              ))}
            </select>
          </label>

          <button type="submit" disabled={busy} className={`${PRIMARY_BUTTON_CLASS} w-full`}>
            {busy ? '保存中…' : '保存并应用'}
          </button>
        </div>
      </div>

      <aside className="w-[248px] shrink-0">
        <section className="glass-soft rounded-xl p-3 text-xs text-ink-secondary">
          <h4 className="font-medium text-ink-secondary">运行状态</h4>

          <p className="mt-2 flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className={`inline-block h-1.5 w-1.5 rounded-full ${
                status.running ? 'bg-[#6f8f5a]' : 'bg-[rgba(74,58,44,0.28)]'
              }`}
            />
            {status.running ? `运行中 · 127.0.0.1:${status.port}` : '未运行'}
          </p>

          <dl className="mt-3 space-y-1.5">
            <div className="flex justify-between gap-2">
              <dt className="text-ink-tertiary">已回复</dt>
              <dd>{status.handled}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-ink-tertiary">失败</dt>
              <dd>{status.failed}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-ink-tertiary">最近消息</dt>
              <dd>{formatTime(status.lastMessageAt)}</dd>
            </div>
          </dl>

          {status.lastError && (
            <p role="status" className="mt-2 break-all text-[11px] text-danger">
              {status.lastError}
            </p>
          )}
        </section>

        <section className="glass-soft mt-3 rounded-xl p-3 text-[11px] leading-relaxed text-ink-tertiary">
          <h4 className="text-xs font-medium text-ink-secondary">配置步骤</h4>
          <ol className="mt-2 list-decimal space-y-1 pl-4">
            <li>启动 NapCat 并登录机器人 QQ</li>
            <li>开启 HTTP 服务，记下端口与 token</li>
            <li>
              开启 HTTP 上报，地址填 http://127.0.0.1:{config.listenPort}
            </li>
            <li>消息格式选 string 或 array 均可</li>
            <li>回到这里保存并应用</li>
          </ol>
        </section>
      </aside>
    </form>
  )
}
