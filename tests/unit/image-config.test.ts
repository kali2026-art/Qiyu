import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ConfigStore } from '../../src/main/storage/config'

const safeStorage = {
  isEncryptionAvailable: () => true,
  encryptString: (value: string) => Buffer.from(value, 'utf8'),
  decryptString: (value: Buffer) => value.toString('utf8')
}

let dir: string
let store: ConfigStore

const baseInput = {
  name: '本地 SD',
  provider: 'sdwebui' as const,
  baseUrl: 'http://127.0.0.1:7860/',
  width: 512,
  height: 768,
  steps: 24
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'aichat-image-'))
  store = new ConfigStore(dir, safeStorage)
  await store.load()
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('ConfigStore image profiles', () => {
  it('保存首个生图配置后自动成为默认，并去掉 URL 末尾斜杠', async () => {
    const view = await store.saveImageProfile(baseInput)
    expect(view.baseUrl).toBe('http://127.0.0.1:7860')
    expect(store.getActiveImageProfileView()?.id).toBe(view.id)
  })

  it('加密保存 OpenAI 密钥并在视图中只返回掩码', async () => {
    const view = await store.saveImageProfile({
      ...baseInput,
      provider: 'openai',
      baseUrl: 'https://api.example.com/v1',
      model: 'gpt-image-1',
      apiKey: 'sk-abcdefgh'
    })

    expect(view.apiKeyMasked).not.toContain('abcdefgh')
    expect(store.getImageProfileSecret(view.id)?.apiKey).toBe('sk-abcdefgh')
    expect(JSON.stringify(store.getConfig())).not.toContain('sk-abcdefgh')
  })

  it('修改时留空 API Key 会保留原密钥', async () => {
    const view = await store.saveImageProfile({
      ...baseInput,
      provider: 'openai',
      model: 'gpt-image-1',
      apiKey: 'sk-original'
    })

    await store.saveImageProfile({
      ...baseInput,
      id: view.id,
      name: '改个名字',
      provider: 'openai',
      model: 'gpt-image-1'
    })

    expect(store.getImageProfileSecret(view.id)?.apiKey).toBe('sk-original')
  })

  it('拒绝不是 64 倍数或超出范围的尺寸', async () => {
    await expect(
      store.saveImageProfile({ ...baseInput, width: 500 })
    ).rejects.toThrow('尺寸需为 64 的倍数，且在 256–2048 之间')

    await expect(
      store.saveImageProfile({ ...baseInput, height: 4096 })
    ).rejects.toThrow('尺寸需为 64 的倍数，且在 256–2048 之间')
  })

  it('OpenAI 配置缺少密钥时报错', async () => {
    await expect(
      store.saveImageProfile({
        ...baseInput,
        provider: 'openai',
        model: 'dall-e-3'
      })
    ).rejects.toThrow('请填写 API Key')
  })

  it('火山方舟配置的总像素不足时报错', async () => {
    await expect(
      store.saveImageProfile({
        ...baseInput,
        provider: 'ark',
        baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
        model: 'doubao-seedream-4-5-251128',
        width: 512,
        height: 768,
        apiKey: 'ark-key'
      })
    ).rejects.toThrow('总像素不少于 921600')
  })

  it('火山方舟配置缺少密钥时报错', async () => {
    await expect(
      store.saveImageProfile({
        ...baseInput,
        provider: 'ark',
        baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
        model: 'doubao-seedream-4-5-251128',
        width: 1024,
        height: 1024
      })
    ).rejects.toThrow('请填写 API Key')
  })

  it('切换与删除默认配置时正确回退', async () => {
    const a = await store.saveImageProfile(baseInput)
    const b = await store.saveImageProfile({ ...baseInput, name: '第二套' })

    await store.setActiveImageProfile(b.id)
    expect(store.getActiveImageProfileView()?.id).toBe(b.id)

    await store.deleteImageProfile(b.id)
    expect(store.getActiveImageProfileView()?.id).toBe(a.id)
  })
})
