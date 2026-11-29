import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  ConfigStore,
  maskApiKey,
  type SafeStorageLike
} from '../../src/main/storage/config'

let dir: string
let encryptionAvailable = true

const safeStorage: SafeStorageLike = {
  isEncryptionAvailable: () => encryptionAvailable,
  encryptString: (plain) => Buffer.from(`enc:${plain}`, 'utf8'),
  decryptString: (buffer) =>
    Buffer.from(buffer).toString('utf8').replace(/^enc:/, '')
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'aichat-config-'))
  encryptionAvailable = true
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

async function createStore(): Promise<ConfigStore> {
  const store = new ConfigStore(dir, safeStorage)
  await store.load()
  return store
}

describe('ConfigStore', () => {
  it('首次加载写入默认配置', async () => {
    const store = await createStore()
    expect(store.getConfig()).toMatchObject({
      version: 1,
      profiles: [],
      activeProfileId: null,
      sidebarCollapsed: false
    })
    const raw = JSON.parse(await readFile(join(dir, 'config.json'), 'utf8'))
    expect(raw.version).toBe(1)
  })

  it('保存配置后返回掩码视图且文件中不含明文密钥', async () => {
    const store = await createStore()
    const view = await store.saveProfile({
      name: 'DeepSeek',
      baseUrl: 'https://api.deepseek.com/v1/',
      model: 'deepseek-chat',
      apiKey: 'sk-1234567890',
      temperature: 0.7
    })

    expect(view.baseUrl).toBe('https://api.deepseek.com/v1')
    expect(view.apiKeyMasked).toBe('sk-****7890')
    expect(view).not.toHaveProperty('apiKeyEnc')
    expect(store.getActiveProfileView()?.id).toBe(view.id)
    expect(await readFile(join(dir, 'config.json'), 'utf8')).not.toContain(
      'sk-1234567890'
    )
  })

  it('图片输入开关会保存到视图与密钥配置', async () => {
    const store = await createStore()
    const view = await store.saveProfile({
      name: 'Vision',
      baseUrl: 'https://v.com/v1',
      model: 'v1',
      apiKey: 'sk-vision',
      temperature: 0.7,
      vision: true
    })

    expect(view.vision).toBe(true)
    expect(store.getProfileSecret(view.id)?.vision).toBe(true)
  })

  it('编辑时留空 API Key 沿用旧密钥', async () => {
    const store = await createStore()
    const created = await store.saveProfile({
      name: 'A',
      baseUrl: 'https://a.com/v1',
      model: 'm',
      apiKey: 'sk-abcdefgh',
      temperature: 0.5
    })

    await store.saveProfile({
      id: created.id,
      name: 'A2',
      baseUrl: 'https://a.com/v1',
      model: 'm2',
      apiKey: '',
      temperature: 0.3
    })

    expect(store.getProfileSecret(created.id)?.apiKey).toBe('sk-abcdefgh')
    expect(store.getConfig().profiles[0].model).toBe('m2')
  })

  it('本地服务允许留空 API Key', async () => {
    const store = await createStore()
    const view = await store.saveProfile({
      name: 'Ollama',
      baseUrl: 'http://127.0.0.1:11434/v1',
      model: 'qwen3:4b',
      temperature: 0.7
    })

    expect(store.getProfileSecret(view.id)?.apiKey).toBe('')
  })

  it('新建时留空 API Key 抛错', async () => {
    const store = await createStore()
    await expect(
      store.saveProfile({
        name: 'A',
        baseUrl: 'https://a.com',
        model: 'm',
        apiKey: '   ',
        temperature: 0.5
      })
    ).rejects.toThrow('请填写 API Key')
  })

  it('系统不支持加密时拒绝保存密钥', async () => {
    const store = await createStore()
    encryptionAvailable = false
    await expect(
      store.saveProfile({
        name: 'A',
        baseUrl: 'https://a.com',
        model: 'm',
        apiKey: 'sk-x',
        temperature: 0.5
      })
    ).rejects.toThrow('安全存储')
  })

  it('设置与删除激活配置时自动切换', async () => {
    const store = await createStore()
    const a = await store.saveProfile({
      name: 'A',
      baseUrl: 'https://a.com',
      model: 'm',
      apiKey: 'sk-aaaaaaaa',
      temperature: 0.5
    })
    const b = await store.saveProfile({
      name: 'B',
      baseUrl: 'https://b.com',
      model: 'm',
      apiKey: 'sk-bbbbbbbb',
      temperature: 0.5
    })

    await store.setActiveProfile(b.id)
    expect(store.getConfig().activeProfileId).toBe(b.id)

    await store.deleteProfile(b.id)
    expect(store.getConfig().activeProfileId).toBe(a.id)
  })

  it('配置损坏时回退默认配置且不中断启动', async () => {
    await writeFile(join(dir, 'config.json'), '{broken', 'utf8')
    const store = await createStore()
    expect(store.getConfig().profiles).toEqual([])
  })

  it('侧栏收起状态会持久化', async () => {
    const store = await createStore()
    await store.setSidebarCollapsed(true)
    const reloaded = await createStore()
    expect(reloaded.getConfig().sidebarCollapsed).toBe(true)
  })

  it('未填 Key 的旧版境外默认模型迁移到国内默认模型', async () => {
    await writeFile(
      join(dir, 'config.json'),
      JSON.stringify({
        version: 1,
        stickerCaption: {
          enabled: true,
          baseUrl: 'https://api.openai.com/v1',
          model: 'gpt-4o'
        }
      }),
      'utf8'
    )

    const store = await createStore()

    expect(store.getStickerCaptionConfig()).toMatchObject({
      baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
      model: 'qwen3-vl-plus'
    })
  })

  it('已填 Key 时保留用户配置的模型', async () => {
    await writeFile(
      join(dir, 'config.json'),
      JSON.stringify({
        version: 1,
        stickerCaption: {
          enabled: true,
          baseUrl: 'https://api.openai.com/v1',
          model: 'gpt-4o',
          apiKeyEnc: 'enc:sk-test'
        }
      }),
      'utf8'
    )

    const store = await createStore()

    expect(store.getStickerCaptionConfig()).toMatchObject({
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4o'
    })
  })
})

describe('maskApiKey', () => {
  it('短密钥全部遮蔽，长密钥保留首三末四', () => {
    expect(maskApiKey('short')).toBe('****')
    expect(maskApiKey('sk-1234567890')).toBe('sk-****7890')
  })
})
