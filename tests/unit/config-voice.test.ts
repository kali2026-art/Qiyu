import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  ConfigStore,
  type SafeStorageLike
} from '../../src/main/storage/config'

const safeStorage: SafeStorageLike = {
  isEncryptionAvailable: () => true,
  encryptString: (plain) => Buffer.from(`enc:${plain}`, 'utf8'),
  decryptString: (buffer) =>
    Buffer.from(buffer).toString('utf8').replace(/^enc:/, '')
}

let dir: string
let store: ConfigStore

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'aichat-voice-config-'))
  store = new ConfigStore(dir, safeStorage)
  await store.load()
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('ConfigStore voice', () => {
  it('默认语音配置', () => {
    expect(store.getVoiceView()).toMatchObject({
      enabled: false,
      baseUrl: 'https://api.xiaomimimo.com/v1',
      model: 'mimo-v2.5-tts',
      qqEnabled: true,
      maxChars: 120,
      apiKeyMasked: '',
      configured: false
    })
    expect(store.getVoiceSecret()).toBeNull()
  })

  it('保存配置后掩码返回且不落明文密钥', async () => {
    const view = await store.saveVoiceConfig({
      enabled: true,
      baseUrl: 'https://api.xiaomimimo.com/v1/',
      model: ' mimo-v2.5-tts ',
      apiKey: 'sk-voice-123456',
      qqEnabled: false,
      maxChars: 100
    })

    expect(view.baseUrl).toBe('https://api.xiaomimimo.com/v1')
    expect(view.model).toBe('mimo-v2.5-tts')
    expect(view.enabled).toBe(true)
    expect(view.qqEnabled).toBe(false)
    expect(view.apiKeyMasked).toBe('sk-****3456')
    expect(view.configured).toBe(true)
    expect(view).not.toHaveProperty('apiKeyEnc')
    expect(await readFile(join(dir, 'config.json'), 'utf8')).not.toContain(
      'sk-voice-123456'
    )
    expect(store.getVoiceSecret()?.apiKey).toBe('sk-voice-123456')
  })

  it('编辑时留空 API Key 沿用旧密钥', async () => {
    await store.saveVoiceConfig({
      enabled: true,
      baseUrl: 'https://api.xiaomimimo.com/v1',
      model: 'mimo-v2.5-tts',
      apiKey: 'sk-voice-123456',
      qqEnabled: true,
      maxChars: 120
    })

    const view = await store.saveVoiceConfig({
      enabled: false,
      baseUrl: 'https://api.xiaomimimo.com/v1',
      model: 'mimo-v2.5-tts',
      apiKey: '',
      qqEnabled: true,
      maxChars: 120
    })

    expect(view.configured).toBe(true)
    expect(view.enabled).toBe(false)
    expect(store.getVoiceSecret()?.apiKey).toBe('sk-voice-123456')
  })

  it('拒绝非法 Base URL、空模型与越界字数', async () => {
    const base = {
      enabled: true,
      baseUrl: 'https://api.xiaomimimo.com/v1',
      model: 'mimo-v2.5-tts',
      qqEnabled: true,
      maxChars: 120
    }

    await expect(
      store.saveVoiceConfig({ ...base, baseUrl: 'ftp://x' })
    ).rejects.toThrow('请填写正确的语音服务 Base URL')
    await expect(store.saveVoiceConfig({ ...base, model: '  ' })).rejects.toThrow(
      '请填写语音模型 ID'
    )
    await expect(
      store.saveVoiceConfig({ ...base, maxChars: 10 })
    ).rejects.toThrow('语音字数阈值需在 30-500 之间')
    await expect(
      store.saveVoiceConfig({ ...base, maxChars: 600 })
    ).rejects.toThrow('语音字数阈值需在 30-500 之间')
  })

  it('保存内置人格音色覆盖，清空后回落内置默认', async () => {
    const saved = await store.savePersonaVoice('builtin:general', {
      voice: '茉莉',
      styleHint: '温柔一点'
    })
    expect(saved.voice).toEqual({ voice: '茉莉', styleHint: '温柔一点' })
    expect(store.getPersona('builtin:general')?.voice?.voice).toBe('茉莉')

    const reloaded = new ConfigStore(dir, safeStorage)
    await reloaded.load()
    expect(reloaded.getPersona('builtin:general')?.voice).toEqual({
      voice: '茉莉',
      styleHint: '温柔一点'
    })

    const cleared = await store.savePersonaVoice('builtin:general', {
      voice: '',
      styleHint: ''
    })
    expect(cleared.voice?.voice).toBe('mimo_default')
  })

  it('保存与清空自定义人格音色', async () => {
    const persona = await store.savePersona({
      name: '配音员',
      description: '',
      systemPrompt: '朗读清楚'
    })

    const saved = await store.savePersonaVoice(persona.id, {
      voice: '白桦',
      styleHint: ''
    })
    expect(saved.voice).toEqual({ voice: '白桦', styleHint: '' })

    const cleared = await store.savePersonaVoice(persona.id, {
      voice: '',
      styleHint: ''
    })
    expect(cleared.voice).toBeUndefined()
  })

  it('新增与复制人格时保留音色', async () => {
    const created = await store.savePersona({
      name: '讲故事',
      description: '',
      systemPrompt: '讲得生动',
      voice: { voice: 'Mia', styleHint: '活泼' }
    })
    expect(created.voice).toEqual({ voice: 'Mia', styleHint: '活泼' })

    const reloaded = new ConfigStore(dir, safeStorage)
    await reloaded.load()
    expect(reloaded.getPersona(created.id)?.voice).toEqual({
      voice: 'Mia',
      styleHint: '活泼'
    })

    const copy = await store.duplicatePersona(created.id)
    expect(copy.voice).toEqual({ voice: 'Mia', styleHint: '活泼' })
  })

  it('旧配置反序列化补齐语音默认值', async () => {
    await writeFile(join(dir, 'config.json'), JSON.stringify({ version: 1 }))
    const legacy = new ConfigStore(dir, safeStorage)
    await legacy.load()

    expect(legacy.getVoiceView()).toMatchObject({
      enabled: false,
      baseUrl: 'https://api.xiaomimimo.com/v1',
      model: 'mimo-v2.5-tts',
      qqEnabled: true,
      maxChars: 120,
      configured: false
    })
    expect(legacy.getConfig().personaVoices).toEqual({})
  })
})
