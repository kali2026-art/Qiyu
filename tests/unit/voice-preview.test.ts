import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ConfigStore } from '../../src/main/storage/config'
import { VoiceService } from '../../src/main/voice/service'
import { DEFAULT_VOICE_DESIGN } from '../../src/shared/types'

interface FakeSecret {
  model: string
  baseUrl: string
  apiKey: string
}

function configWith(secret: FakeSecret | null): ConfigStore {
  return {
    getVoiceConfig: () => ({
      enabled: true,
      baseUrl: secret?.baseUrl ?? '',
      model: secret?.model ?? '',
      qqEnabled: false,
      maxChars: 120
    }),
    getVoiceSecret: () => secret
  } as unknown as ConfigStore
}

function audioResponse(): Response {
  return {
    ok: true,
    status: 200,
    json: async () => ({
      choices: [{ message: { audio: { data: Buffer.alloc(4800, 1).toString('base64') } } }]
    })
  } as unknown as Response
}

const SECRET: FakeSecret = {
  model: 'mimo-v2.5-tts',
  baseUrl: 'https://tts.example.com/v1',
  apiKey: 'sk-test'
}

describe('VoiceService.preview', () => {
  let voiceDir: string

  beforeEach(async () => {
    voiceDir = await mkdtemp(join(tmpdir(), 'voice-preview-'))
  })

  afterEach(async () => {
    await rm(voiceDir, { recursive: true, force: true })
  })

  it('未配置密钥时直接返回失败', async () => {
    const fetchImpl = vi.fn()
    const service = new VoiceService({ config: configWith(null), voiceDir, fetchImpl })

    const result = await service.preview({ voice: '冰糖', styleHint: '' })

    expect(result.ok).toBe(false)
    expect(result.message).toContain('API Key')
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('按传入的音色与风格合成试听片段', async () => {
    const fetchImpl = vi.fn(async () => audioResponse())
    const service = new VoiceService({
      config: configWith(SECRET),
      voiceDir,
      fetchImpl: fetchImpl as unknown as typeof fetch
    })

    const result = await service.preview({ voice: '冰糖', styleHint: '温柔一点' })

    expect(result.ok).toBe(true)
    expect(result.sampleUrl).toMatch(/^media:\/\/voice\/.+\.wav$/)
    expect(fetchImpl).toHaveBeenCalledTimes(1)

    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://tts.example.com/v1/chat/completions')
    const body = JSON.parse(String(init.body)) as {
      messages: { role: string; content: string }[]
      audio: { voice: string }
    }
    expect(body.audio.voice).toBe('冰糖')
    expect(body.messages).toEqual([
      { role: 'user', content: '温柔一点' },
      { role: 'assistant', content: '你好，我现在可以用语音和你聊天了。' }
    ])
    expect(await readdir(voiceDir)).toHaveLength(1)
  })

  it('音色为空时回落到默认音色', async () => {
    const fetchImpl = vi.fn(async () => audioResponse())
    const service = new VoiceService({
      config: configWith(SECRET),
      voiceDir,
      fetchImpl: fetchImpl as unknown as typeof fetch
    })

    await service.preview({ voice: '  ', styleHint: ' ' })

    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit]
    const body = JSON.parse(String(init.body)) as {
      messages: { content: string }[]
      audio: { voice: string }
    }
    expect(body.audio.voice).toBe('mimo_default')
    expect(body.messages[0].content).toBe('你好，我现在可以用语音和你聊天了。')
  })

  it('voicedesign 用 user 承载音色描述且不传 voice', async () => {
    const fetchImpl = vi.fn(async () => audioResponse())
    const service = new VoiceService({
      config: configWith({ ...SECRET, model: 'mimo-v2.5-tts-voicedesign' }),
      voiceDir,
      fetchImpl: fetchImpl as unknown as typeof fetch
    })

    const result = await service.preview({
      voice: '茉莉',
      styleHint: '清脆、灵动、带点顽皮的幼年女声'
    })

    expect(result.ok).toBe(true)
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit]
    const body = JSON.parse(String(init.body)) as {
      messages: { role: string; content: string }[]
      audio: { voice?: string }
    }
    expect(body.audio.voice).toBeUndefined()
    expect(body.messages).toEqual([
      { role: 'user', content: '清脆、灵动、带点顽皮的幼年女声' },
      { role: 'assistant', content: '你好，我现在可以用语音和你聊天了。' }
    ])
  })

  it('voicedesign 描述为空时使用兜底描述', async () => {
    const fetchImpl = vi.fn(async () => audioResponse())
    const service = new VoiceService({
      config: configWith({ ...SECRET, model: 'mimo-v2.5-tts-voicedesign' }),
      voiceDir,
      fetchImpl: fetchImpl as unknown as typeof fetch
    })

    await service.preview({ voice: '', styleHint: ' ' })

    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit]
    const body = JSON.parse(String(init.body)) as {
      messages: { role: string; content: string }[]
    }
    expect(body.messages[0]).toEqual({
      role: 'user',
      content: DEFAULT_VOICE_DESIGN
    })
  })

  it('相同音色与风格复用缓存，不重复请求', async () => {
    const fetchImpl = vi.fn(async () => audioResponse())
    const service = new VoiceService({
      config: configWith(SECRET),
      voiceDir,
      fetchImpl: fetchImpl as unknown as typeof fetch
    })

    const first = await service.preview({ voice: '冰糖', styleHint: '' })
    const second = await service.preview({ voice: '冰糖', styleHint: '' })

    expect(second.sampleUrl).toBe(first.sampleUrl)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('合成失败时返回可读错误且不抛出', async () => {
    const fetchImpl = vi.fn(async () => ({ ok: false, status: 500 }) as unknown as Response)
    const service = new VoiceService({
      config: configWith(SECRET),
      voiceDir,
      fetchImpl: fetchImpl as unknown as typeof fetch
    })

    const result = await service.preview({ voice: '冰糖', styleHint: '' })

    expect(result.ok).toBe(false)
    expect(result.message.length).toBeGreaterThan(0)
    expect(result.sampleUrl).toBeUndefined()
  })

  it('失败时把上游错误详情带进提示', async () => {
    const fetchImpl = vi.fn(
      async () =>
        ({
          ok: false,
          status: 400,
          text: async () =>
            JSON.stringify({ error: { message: 'model not supported: mimo-v2.5-tts-voicedesign' } })
        }) as unknown as Response
    )
    const service = new VoiceService({
      config: configWith({ ...SECRET, model: 'mimo-v2.5-tts-voicedesign' }),
      voiceDir,
      fetchImpl: fetchImpl as unknown as typeof fetch
    })

    const result = await service.preview({ voice: '', styleHint: '清脆的幼年女声' })

    expect(result.ok).toBe(false)
    expect(result.message).toContain('HTTP 400')
    expect(result.message).toContain('model not supported')
  })
  it('configuration tests contact the service even after a successful test', async () => {
    const fetchImpl = vi.fn().mockResolvedValueOnce(audioResponse()).mockResolvedValueOnce({ ok: false, status: 401, text: async () => '' })
    const service = new VoiceService({ config: configWith(SECRET), voiceDir, fetchImpl })
    expect((await service.test()).ok).toBe(true)
    expect((await service.test({ ...SECRET, apiKey: 'wrong', enabled: true, qqEnabled: false, maxChars: 120 })).ok).toBe(false)
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })

  it('does not reuse audio from a different endpoint', async () => {
    const secret = { ...SECRET }
    const fetchImpl = vi.fn(async () => audioResponse())
    const service = new VoiceService({ config: configWith(secret), voiceDir, fetchImpl })
    const profile = { voice: '冰糖', styleHint: '' }
    const first = await service.preview(profile)
    secret.baseUrl = 'https://another.example.com/v1'
    const second = await service.preview(profile)
    expect(fetchImpl).toHaveBeenCalledTimes(2)
    expect(second.sampleUrl).not.toBe(first.sampleUrl)
  })

  it('times out while waiting for the audio response body', async () => {
    vi.useFakeTimers()
    try {
      let reading!: () => void
      const started = new Promise<void>(resolve => { reading = resolve })
      const fetchImpl = vi.fn(async (_url: unknown, init?: RequestInit) => ({
        ok: true,
        json: () => new Promise((_, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true })
          reading()
        })
      }) as unknown as Response)
      const service = new VoiceService({ config: configWith(SECRET), voiceDir, fetchImpl: fetchImpl as typeof fetch })
      const result = service.test()
      await started
      await vi.runAllTimersAsync()
      expect((await result).ok).toBe(false)
    } finally { vi.useRealTimers() }
  })

})
