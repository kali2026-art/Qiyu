import { useEffect, useState, type FormEvent } from 'react'
import {
  VOICE_MAX_CHARS_MAX,
  VOICE_MAX_CHARS_MIN,
  VOICE_MODELS,
  isVoiceDesignModel,
  type VoiceConfigInput,
  type VoiceConfigView
} from '@shared/types'
import VoiceBar from '../VoiceBar'
import {
  FIELD_CLASS,
  PRIMARY_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
  messageOf,
  type Feedback
} from './common'

export interface VoiceTabProps {
  config: VoiceConfigView
  onSave: (input: VoiceConfigInput) => Promise<VoiceConfigView>
  onTest: (
    input?: VoiceConfigInput
  ) => Promise<{ ok: boolean; message: string; sampleUrl?: string }>
}

export default function VoiceTab({ config, onSave, onTest }: VoiceTabProps): JSX.Element {
  const [enabled, setEnabled] = useState(config.enabled)
  const [baseUrl, setBaseUrl] = useState(config.baseUrl)
  const [model, setModel] = useState(config.model)
  const [apiKey, setApiKey] = useState('')
  const [qqEnabled, setQqEnabled] = useState(config.qqEnabled)
  const [maxCharsText, setMaxCharsText] = useState(String(config.maxChars))
  const [busy, setBusy] = useState(false)
  const [testing, setTesting] = useState(false)
  const [feedback, setFeedback] = useState<Feedback | null>(null)
  const [sampleUrl, setSampleUrl] = useState<string | null>(null)

  useEffect(() => {
    setEnabled(config.enabled)
    setBaseUrl(config.baseUrl)
    setModel(config.model)
    setQqEnabled(config.qqEnabled)
    setMaxCharsText(String(config.maxChars))
  }, [config.enabled, config.baseUrl, config.model, config.qqEnabled, config.maxChars])

  function draft(): VoiceConfigInput | null {
    const maxChars = Number(maxCharsText)
    if (!Number.isInteger(maxChars) || maxChars < VOICE_MAX_CHARS_MIN || maxChars > VOICE_MAX_CHARS_MAX) {
      setFeedback({
        ok: false,
        message: `字数阈值需为 ${VOICE_MAX_CHARS_MIN}-${VOICE_MAX_CHARS_MAX} 之间的整数`
      })
      return null
    }

    return {
      enabled,
      baseUrl: baseUrl.trim(),
      model: model.trim(),
      apiKey: apiKey.trim() || undefined,
      qqEnabled,
      maxChars
    }
  }

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault()
    if (busy || testing) return

    const input = draft()
    if (!input) return

    setBusy(true)
    setFeedback(null)
    try {
      await onSave(input)
      setApiKey('')
      setFeedback({ ok: true, message: '已保存' })
    } catch (error) {
      setFeedback({ ok: false, message: messageOf(error) })
    } finally {
      setBusy(false)
    }
  }

  async function runTest(): Promise<void> {
    if (busy || testing) return

    const input = draft()
    if (!input) return

    setTesting(true)
    setFeedback(null)
    setSampleUrl(null)
    try {
      const result = await onTest(input)
      setFeedback({ ok: result.ok, message: result.message })
      if (result.ok && result.sampleUrl) setSampleUrl(result.sampleUrl)
    } catch (error) {
      setFeedback({ ok: false, message: messageOf(error) })
    } finally {
      setTesting(false)
    }
  }

  return (
    <form
      onSubmit={(event) => void submit(event)}
      aria-label="语音朗读配置表单"
      className="flex min-h-0 flex-1 gap-5 overflow-y-auto px-5 py-4"
    >
      <div className="min-w-0 flex-1">
        <h3 className="text-sm font-medium">语音朗读</h3>
        <p className="mt-1 text-xs leading-relaxed text-ink-tertiary">
          使用小米 MiMo TTS 把助手回复合成语音。桌面端显示可点击的语音条，QQ 端在文字之后追加一条语音。
          音色随人格绑定，在「预设人格」里配置。
        </p>

        {feedback && (
          <div
            role="status"
            className={`mt-3 rounded-xl border px-3 py-2 text-xs ${
              feedback.ok
                ? 'border-line bg-accent-soft text-ink-secondary'
                : 'border-danger bg-[rgba(163,59,43,0.06)] text-danger'
            }`}
          >
            {feedback.message}
          </div>
        )}

        <div className="mt-4 space-y-3">
          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="text-xs text-ink-secondary">启用语音朗读</p>
              <p className="mt-0.5 text-[11px] text-ink-tertiary">
                关闭后既不合成也不显示语音条
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={enabled}
              aria-label="启用语音朗读"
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
            <span>Base URL</span>
            <input
              value={baseUrl}
              onChange={(event) => setBaseUrl(event.target.value)}
              placeholder="https://api.xiaomimimo.com/v1"
              className={`${FIELD_CLASS} mt-1`}
            />
          </label>

          <label className="block text-xs text-ink-secondary">
            <span>模型 ID</span>
            <input
              value={model}
              onChange={(event) => setModel(event.target.value)}
              placeholder="mimo-v2.5-tts"
              className={`${FIELD_CLASS} mt-1`}
            />
          </label>

          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] text-ink-tertiary">模型预设</span>
              {VOICE_MODELS.map((item) => {
                const active = model.trim() === item.id
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setModel(item.id)}
                    className={`${SECONDARY_BUTTON_CLASS} ${active ? 'text-ink' : ''}`}
                  >
                    {item.label}
                  </button>
                )
              })}
            </div>
            <p className="mt-1 text-[11px] leading-relaxed text-ink-tertiary">
              {isVoiceDesignModel(model)
                ? '音色设计：用一段文字描述音色，人格里的音色下拉不再生效'
                : '预置音色：人格里选官方音色，可再叠加风格提示'}
            </p>
          </div>

          <label className="block text-xs text-ink-secondary">
            <span>API Key</span>
            <input
              type="password"
              value={apiKey}
              onChange={(event) => setApiKey(event.target.value)}
              placeholder={config.configured ? `已配置 ${config.apiKeyMasked}` : '填写小米 MiMo API Key'}
              className={`${FIELD_CLASS} mt-1`}
            />
          </label>

          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="text-xs text-ink-secondary">QQ 端也发语音</p>
              <p className="mt-0.5 text-[11px] text-ink-tertiary">
                先发文字，再追加一条语音
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={qqEnabled}
              aria-label="QQ 端也发语音"
              onClick={() => setQqEnabled((value) => !value)}
              className={`interactive h-6 w-11 shrink-0 rounded-full p-0.5 transition-colors ${
                qqEnabled ? 'bg-[rgba(192,112,76,0.9)]' : 'glass-sunken'
              }`}
            >
              <span
                className={`block h-5 w-5 rounded-full bg-[#fff8f3] shadow transition-transform ${
                  qqEnabled ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          <label className="block text-xs text-ink-secondary">
            <span>超过多少字就不发语音</span>
            <input
              inputMode="numeric"
              value={maxCharsText}
              onChange={(event) => setMaxCharsText(event.target.value)}
              className={`${FIELD_CLASS} mt-1`}
            />
          </label>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button type="submit" disabled={busy || testing} className={PRIMARY_BUTTON_CLASS}>
              {busy ? '保存中…' : '保存'}
            </button>
            <button
              type="button"
              disabled={busy || testing}
              onClick={() => void runTest()}
              className={SECONDARY_BUTTON_CLASS}
            >
              {testing ? '合成中…' : '试听'}
            </button>
          </div>

          {sampleUrl && (
            <div className="pt-1">
              <p className="mb-1 text-[11px] text-ink-tertiary">试听片段</p>
              <VoiceBar src={sampleUrl} duration={3} />
            </div>
          )}
        </div>
      </div>

      <aside className="w-[248px] shrink-0">
        <section className="glass-soft rounded-xl p-3 text-xs text-ink-secondary">
          <h4 className="font-medium text-ink-secondary">当前状态</h4>
          <p className="mt-2 flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className={`inline-block h-1.5 w-1.5 rounded-full ${
                config.enabled && config.configured ? 'bg-[#6f8f5a]' : 'bg-[rgba(74,58,44,0.28)]'
              }`}
            />
            {!config.configured
              ? '未配置 API Key'
              : config.enabled
                ? '已启用'
                : '已配置，未启用'}
          </p>
          <dl className="mt-3 space-y-1.5">
            <div className="flex justify-between gap-2">
              <dt className="text-ink-tertiary">模型</dt>
              <dd className="truncate">{config.model}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-ink-tertiary">QQ 语音</dt>
              <dd>{config.qqEnabled ? '发送' : '不发送'}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-ink-tertiary">字数上限</dt>
              <dd>{config.maxChars}</dd>
            </div>
          </dl>
        </section>

        <section className="glass-soft mt-3 rounded-xl p-3 text-[11px] leading-relaxed text-ink-tertiary">
          <h4 className="text-xs font-medium text-ink-secondary">说明</h4>
          <ul className="mt-2 list-disc space-y-1 pl-4">
            <li>超过字数上限的回复只发文字</li>
            <li>相同的文字只合成一次，结果会缓存</li>
            <li>合成失败只跳过语音，不影响对话</li>
            <li>音色与风格在「预设人格」里按人格配置</li>
          </ul>
        </section>
      </aside>
    </form>
  )
}
