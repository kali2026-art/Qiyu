import { randomUUID, createHash } from 'node:crypto'
import { mkdir, readFile, readdir, stat, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { PersonaVoice, VoiceAttachment, VoiceConfigInput } from '../../shared/types'
import {
  DEFAULT_VOICE_DESIGN,
  FALLBACK_VOICE,
  VOICE_TIMEOUT_MS,
  isVoiceDesignModel
} from '../../shared/types'
import { cleanVoiceText, voiceMediaUrl } from '../../shared/voice'
import { AppError, httpErrorWithDetail, mapFetchError } from '../errors'
import type { ConfigStore } from '../storage/config'
import { resolvePersonaVoice } from './profile'
import { wavDuration } from './wav'

const DEFAULT_CACHE_LIMIT = 200
const SAMPLE_TEXT = '你好，我现在可以用语音和你聊天了。'

interface VoiceServiceDeps {
  config: ConfigStore
  voiceDir: string
  cacheLimit?: number
  fetchImpl?: typeof fetch
}

interface SonarRequest {
  text: string
  voice: string
  styleHint: string
  model: string
  baseUrl: string
  apiKey: string
  file: string
}

export class VoiceService {
  private readonly cacheLimit: number
  private readonly fetchImpl: typeof fetch
  private readonly pending = new Map<string, Promise<VoiceAttachment>>()

  constructor(private readonly deps: VoiceServiceDeps) {
    this.cacheLimit = deps.cacheLimit ?? DEFAULT_CACHE_LIMIT
    this.fetchImpl = deps.fetchImpl ?? fetch
  }

  isReady(): boolean {
    return this.deps.config.getVoiceConfig().enabled && !!this.deps.config.getVoiceSecret()
  }

  resolveProfile(personaId: string | null): PersonaVoice {
    return resolvePersonaVoice(this.deps.config, personaId)
  }

  async synthesize(input: {
    text: string
    personaId: string | null
  }): Promise<VoiceAttachment> {
    const profile = this.resolveProfile(input.personaId)
    const text = cleanVoiceText(input.text)
    if (!text) throw new Error('没有可朗读的文字')

    const secret = this.deps.config.getVoiceSecret()
    if (!secret) throw new Error('未配置语音服务密钥')

    const voice = this.effectiveVoice(secret.model, profile.voice)
    const key = this.cacheKey(secret.baseUrl, secret.model, voice, profile.styleHint, text)
    const file = `${key}.wav`
    const cached = await readFile(join(this.deps.voiceDir, file)).catch(() => null)
    if (cached && cached.length > 0) {
      return { file, duration: wavDuration(cached), voice, text }
    }

    const inflight = this.pending.get(key)
    if (inflight) return inflight

    const task = this.generate({
      text,
      voice,
      styleHint: profile.styleHint,
      model: secret.model,
      baseUrl: secret.baseUrl,
      apiKey: secret.apiKey,
      file
    }).finally(() => this.pending.delete(key))
    this.pending.set(key, task)
    return task
  }

  async test(
    input?: VoiceConfigInput
  ): Promise<{ ok: boolean; message: string; sampleUrl?: string }> {
    const stored = this.deps.config.getVoiceSecret()
    const baseUrl = (input?.baseUrl ?? stored?.baseUrl ?? '').trim().replace(/\/+$/, '')
    const model = (input?.model ?? stored?.model ?? '').trim()
    const apiKey = (input?.apiKey ?? '').trim() || (stored?.apiKey ?? '')

    if (!baseUrl || !model) return { ok: false, message: '请先填写 Base URL 与模型 ID' }
    if (!apiKey) return { ok: false, message: '请先填写 API Key' }

    const text = SAMPLE_TEXT
    const voice = this.effectiveVoice(model, FALLBACK_VOICE)
    const file = `test-${randomUUID()}.wav`

    try {
      await this.generate({
        text,
        voice,
        styleHint: '',
        model,
        baseUrl,
        apiKey,
        file
      })
      return { ok: true, message: '试听已生成', sampleUrl: voiceMediaUrl(file) }
    } catch (error) {
      return {
        ok: false,
        message: error instanceof Error ? error.message : '语音服务不可用'
      }
    }
  }

  /** 按指定音色与风格合成试听片段，用于人格页试听 */
  async preview(
    profile: PersonaVoice
  ): Promise<{ ok: boolean; message: string; sampleUrl?: string }> {
    const secret = this.deps.config.getVoiceSecret()
    if (!secret) return { ok: false, message: '请先在「语音朗读」里配置 API Key' }

    const text = SAMPLE_TEXT
    const voice = this.effectiveVoice(secret.model, profile.voice)
    const styleHint = profile.styleHint.trim()
    const key = this.cacheKey(secret.baseUrl, secret.model, voice, styleHint, text)
    const file = `${key}.wav`

    try {
      const cached = await readFile(join(this.deps.voiceDir, file)).catch(() => null)
      if (!cached || cached.length === 0) {
        const inflight = this.pending.get(key)
        if (inflight) {
          await inflight
        } else {
          const task = this.generate({
            text,
            voice,
            styleHint,
            model: secret.model,
            baseUrl: secret.baseUrl,
            apiKey: secret.apiKey,
            file
          }).finally(() => this.pending.delete(key))
          this.pending.set(key, task)
          await task
        }
      }
      return { ok: true, message: '试听已生成', sampleUrl: voiceMediaUrl(file) }
    } catch (error) {
      return {
        ok: false,
        message: error instanceof Error ? error.message : '语音服务不可用'
      }
    }
  }

  /** 只保留最近使用的若干个音频文件 */
  async prune(): Promise<void> {
    let entries: string[]
    try {
      entries = await readdir(this.deps.voiceDir)
    } catch {
      return
    }

    const files: { file: string; mtime: number }[] = []
    for (const file of entries) {
      if (!/\.(wav|mp3)$/i.test(file)) continue
      try {
        const info = await stat(join(this.deps.voiceDir, file))
        if (info.isFile()) files.push({ file, mtime: info.mtimeMs })
      } catch {
        // 文件在扫描期间被删除，忽略
      }
    }

    if (files.length <= this.cacheLimit) return
    files.sort((a, b) => b.mtime - a.mtime)
    await Promise.all(
      files.slice(this.cacheLimit).map((item) =>
        unlink(join(this.deps.voiceDir, item.file)).catch(() => undefined)
      )
    )
  }

  /** voicedesign 由描述生成音色，忽略预置音色 */
  private effectiveVoice(model: string, voice: string): string {
    return isVoiceDesignModel(model) ? '' : voice.trim() || FALLBACK_VOICE
  }

  private cacheKey(baseUrl: string, model: string, voice: string, styleHint: string, text: string): string {
    return createHash('sha1')
      .update([baseUrl.trim().replace(/\/+$/, ''), model, voice, styleHint, text].join('\u0000'))
      .digest('hex')
  }

  private async generate(request: SonarRequest): Promise<VoiceAttachment> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), VOICE_TIMEOUT_MS)

    const design = isVoiceDesignModel(request.model)
    const styleHint = request.styleHint.trim()
    // 朗读文本必须放 assistant；风格 / 音色描述放 user，这是官方支持的写法
    const messages = design
      ? [
          { role: 'user', content: styleHint || DEFAULT_VOICE_DESIGN },
          { role: 'assistant', content: request.text }
        ]
      : styleHint
        ? [
            { role: 'user', content: styleHint },
            { role: 'assistant', content: request.text }
          ]
        : [{ role: 'assistant', content: request.text }]

    try {
      const response = await this.fetchImpl(
        `${request.baseUrl.replace(/\/+$/, '')}/chat/completions`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'api-key': request.apiKey
          },
          body: JSON.stringify({
            model: request.model,
            messages,
            audio: design ? { format: 'wav' } : { format: 'wav', voice: request.voice }
          }),
          signal: controller.signal
        }
      )

      if (!response.ok) throw await httpErrorWithDetail(response)

      const payload = (await response.json()) as {
        choices?: { message?: { audio?: { data?: unknown } } }[]
      }
      const data = payload.choices?.[0]?.message?.audio?.data
      if (typeof data !== 'string' || !data) {
        throw new AppError('server', '语音服务未返回音频')
      }

      const buffer = Buffer.from(data, 'base64')
      if (buffer.length === 0) throw new AppError('server', '语音服务返回了空音频')

      await mkdir(this.deps.voiceDir, { recursive: true })
      await writeFile(join(this.deps.voiceDir, request.file), buffer)

      return {
        file: request.file,
        duration: wavDuration(buffer),
        voice: request.voice,
        text: request.text
      }
    } catch (error) {
      throw mapFetchError(error)
    } finally {
      clearTimeout(timer)
    }
  }
}
