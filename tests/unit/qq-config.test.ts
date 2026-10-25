import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ConfigStore, type SafeStorageLike } from '../../src/main/storage/config'
import { DEFAULT_QQ_CONFIG } from '../../src/shared/types'

const safeStorage: SafeStorageLike = {
  isEncryptionAvailable: () => true,
  encryptString: (plain) => Buffer.from(`enc:${plain}`, 'utf8'),
  decryptString: (buffer) =>
    Buffer.from(buffer).toString('utf8').replace(/^enc:/, '')
}

let dir: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'aichat-qq-config-'))
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

async function createStore(): Promise<ConfigStore> {
  const store = new ConfigStore(dir, safeStorage)
  await store.load()
  return store
}

describe('ConfigStore QQ 配置', () => {
  it('默认关闭并带默认地址与端口', async () => {
    const store = await createStore()

    expect(store.getQqConfig()).toEqual(DEFAULT_QQ_CONFIG)
  })

  it('保存后规整地址并持久化', async () => {
    const store = await createStore()

    const saved = await store.saveQqConfig({
      enabled: true,
      apiBaseUrl: '  http://127.0.0.1:3000///  ',
      accessToken: ' token ',
      listenPort: 6701,
      personaId: null
    })

    expect(saved).toEqual({
      enabled: true,
      apiBaseUrl: 'http://127.0.0.1:3000',
      accessToken: 'token',
      listenPort: 6701,
      personaId: null
    })

    const reloaded = await createStore()
    expect(reloaded.getQqConfig()).toEqual(saved)
  })

  it('拒绝非法地址与端口', async () => {
    const store = await createStore()

    await expect(
      store.saveQqConfig({
        enabled: true,
        apiBaseUrl: '127.0.0.1:3000',
        accessToken: '',
        listenPort: 6700,
        personaId: null
      })
    ).rejects.toThrow('NapCat API 地址')

    await expect(
      store.saveQqConfig({
        enabled: true,
        apiBaseUrl: 'http://127.0.0.1:3000',
        accessToken: '',
        listenPort: 70000,
        personaId: null
      })
    ).rejects.toThrow('监听端口')
  })

  it('删除自定义人格时清空 QQ 人格绑定', async () => {
    const store = await createStore()
    const persona = await store.savePersona({
      name: 'QQ 助手',
      description: '',
      systemPrompt: '你是一个 QQ 助手。'
    })
    await store.saveQqConfig({
      enabled: false,
      apiBaseUrl: DEFAULT_QQ_CONFIG.apiBaseUrl,
      accessToken: '',
      listenPort: DEFAULT_QQ_CONFIG.listenPort,
      personaId: persona.id
    })

    await store.deletePersona(persona.id)

    expect(store.getQqConfig().personaId).toBeNull()
  })

  it('拒绝不存在的人格', async () => {
    const store = await createStore()

    await expect(
      store.saveQqConfig({
        enabled: false,
        apiBaseUrl: DEFAULT_QQ_CONFIG.apiBaseUrl,
        accessToken: '',
        listenPort: DEFAULT_QQ_CONFIG.listenPort,
        personaId: 'missing'
      })
    ).rejects.toThrow('人格不存在')
  })
})
