import { describe, expect, it, vi } from 'vitest'
import {
  listComfyCheckpoints,
  resolveImageInput,
  testImageConnection
} from '../../src/main/image/connect'
import type { ImageProfileInput, ImageProfileSecret } from '../../src/shared/types'

const baseInput: ImageProfileInput = {
  name: '本地生图',
  provider: 'sdwebui',
  baseUrl: 'http://127.0.0.1:7860/',
  width: 512,
  height: 768,
  steps: 20
}

function secret(patch: Partial<ImageProfileSecret> = {}): ImageProfileSecret {
  return {
    provider: 'sdwebui',
    baseUrl: 'http://127.0.0.1:7860',
    apiKey: '',
    width: 512,
    height: 768,
    steps: 20,
    ...patch
  }
}

describe('resolveImageInput', () => {
  it('输入留空时复用已保存的密钥', () => {
    const resolved = resolveImageInput(
      {
        ...baseInput,
        provider: 'openai',
        baseUrl: 'https://api.openai.com/v1/',
        apiKey: '   '
      },
      secret({ provider: 'openai', apiKey: 'sk-stored' })
    )

    expect(resolved.apiKey).toBe('sk-stored')
    expect(resolved.baseUrl).toBe('https://api.openai.com/v1')
  })

  it('输入新密钥时优先使用输入值', () => {
    const resolved = resolveImageInput(
      { ...baseInput, provider: 'openai', apiKey: 'sk-new' },
      secret({ provider: 'openai', apiKey: 'sk-stored' })
    )

    expect(resolved.apiKey).toBe('sk-new')
  })

  it('没有已保存密钥时保持为空', () => {
    expect(resolveImageInput(baseInput, null).apiKey).toBe('')
  })
})

describe('testImageConnection', () => {
  it('OpenAI 缺少密钥时直接返回失败', async () => {
    const fetchImpl = vi.fn()

    const result = await testImageConnection(secret({ provider: 'openai' }), {
      fetchImpl
    })

    expect(result.ok).toBe(false)
    expect(result.message).toBe('请填写 API Key')
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('SD WebUI 连接成功', async () => {
    const fetchImpl = vi.fn(async () => new Response('{}', { status: 200 }))

    const result = await testImageConnection(secret(), { fetchImpl })

    expect(result).toEqual({ ok: true, message: '连接成功' })
    expect(fetchImpl).toHaveBeenCalledWith('http://127.0.0.1:7860/sdapi/v1/options')
  })

  it('HTTP 错误映射为可读提示', async () => {
    const fetchImpl = vi.fn(async () => new Response('nope', { status: 401 }))

    const result = await testImageConnection(secret(), { fetchImpl })

    expect(result.ok).toBe(false)
    expect(result.message).toBe('API Key 无效或没有访问权限')
  })

  it('网络异常返回网络提示', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError('fetch failed')
    })

    const result = await testImageConnection(secret(), { fetchImpl })

    expect(result.ok).toBe(false)
    expect(result.message).toBe('网络连接失败，请检查网络或接口地址')
  })
})

describe('listComfyCheckpoints', () => {
  it('非 ComfyUI 配置直接返回不支持', async () => {
    const result = await listComfyCheckpoints(secret())

    expect(result.ok).toBe(false)
    expect(result.checkpoints).toEqual([])
    expect(result.message).toBe('仅 ComfyUI 支持拉取模型列表')
  })

  it('解析 ComfyUI 返回的 checkpoint 列表', async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            CheckpointLoaderSimple: {
              input: {
                required: {
                  ckpt_name: [['sd_xl_base_1.0.safetensors', 'v1-5-pruned.ckpt']]
                }
              }
            }
          }),
          { status: 200 }
        )
    )

    const result = await listComfyCheckpoints(
      secret({ provider: 'comfyui', baseUrl: 'http://127.0.0.1:8188' }),
      { fetchImpl }
    )

    expect(result).toEqual({
      ok: true,
      checkpoints: ['sd_xl_base_1.0.safetensors', 'v1-5-pruned.ckpt']
    })
  })

  it('没有读到模型时给出提示', async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            CheckpointLoaderSimple: { input: { required: { ckpt_name: [[]] } } }
          }),
          { status: 200 }
        )
    )

    const result = await listComfyCheckpoints(
      secret({ provider: 'comfyui', baseUrl: 'http://127.0.0.1:8188' }),
      { fetchImpl }
    )

    expect(result.ok).toBe(false)
    expect(result.checkpoints).toEqual([])
    expect(result.message).toBe('没有读到 checkpoint，请确认 ComfyUI 已加载模型')
  })

  it('请求失败时返回错误提示', async () => {
    const fetchImpl = vi.fn(async () => new Response('boom', { status: 500 }))

    const result = await listComfyCheckpoints(
      secret({ provider: 'comfyui', baseUrl: 'http://127.0.0.1:8188' }),
      { fetchImpl }
    )

    expect(result.ok).toBe(false)
    expect(result.message).toBe('服务端错误，请稍后再试')
  })
})
