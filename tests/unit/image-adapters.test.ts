import { describe, expect, it } from 'vitest'
import type { ImageProfileSecret } from '../../src/shared/types'
import { assertPng, readPngSize } from '../../src/main/image/png'
import { createAdapter } from '../../src/main/image'

const PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

const JPEG_BASE64 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]).toString(
  'base64'
)

const profile: ImageProfileSecret = {
  provider: 'openai',
  baseUrl: 'https://api.example.com/v1/',
  model: 'gpt-image-1',
  apiKey: 'sk-test',
  width: 512,
  height: 512,
  steps: 24,
  negativePrompt: '模糊'
}

describe('png', () => {
  it('识别 1x1 PNG 的尺寸', () => {
    const buffer = Buffer.from(PNG_BASE64, 'base64')
    expect(readPngSize(buffer)).toEqual({ width: 1, height: 1 })
    expect(assertPng(buffer)).toEqual({ width: 1, height: 1 })
  })

  it('拒绝 JPEG', () => {
    expect(() => assertPng(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toThrow(
      '生图服务返回的不是有效 PNG'
    )
  })
})

describe('OpenAI 适配器', () => {
  it('请求 b64_json 并解析 PNG', async () => {
    const calls: Array<{ url: string; body: Record<string, unknown> }> = []
    const adapter = createAdapter('openai', {
      fetchImpl: (async (url: string, init: RequestInit) => {
        calls.push({ url, body: JSON.parse(String(init.body)) })
        return new Response(
          JSON.stringify({ data: [{ b64_json: PNG_BASE64 }] }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      }) as unknown as typeof fetch
    })

    const result = await adapter.generate({
      profile,
      prompt: '一只猫',
      signal: new AbortController().signal
    })

    expect(result.width).toBe(1)
    expect(calls[0].url).toBe('https://api.example.com/v1/images/generations')
    expect(calls[0].body).toMatchObject({
      model: 'gpt-image-1',
      size: '512x512',
      response_format: 'b64_json'
    })
    expect(String(calls[0].body.prompt)).toContain('一只猫')
    expect(String(calls[0].body.prompt)).toContain('模糊')
  })

  it('response_format 不被支持时去掉该字段重试', async () => {
    const bodies: Array<Record<string, unknown>> = []
    let count = 0
    const adapter = createAdapter('openai', {
      fetchImpl: (async (_url: string, init: RequestInit) => {
        bodies.push(JSON.parse(String(init.body)))
        count += 1
        if (count === 1) {
          return new Response('response_format is not supported', { status: 400 })
        }
        return new Response(
          JSON.stringify({ data: [{ b64_json: PNG_BASE64 }] }),
          { status: 200 }
        )
      }) as unknown as typeof fetch
    })

    await adapter.generate({
      profile,
      prompt: '重试',
      signal: new AbortController().signal
    })

    expect(bodies).toHaveLength(2)
    expect(bodies[1].response_format).toBeUndefined()
  })

  it('返回非 PNG 时抛出 server 错误', async () => {
    const adapter = createAdapter('openai', {
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({ data: [{ b64_json: Buffer.from('jpeg').toString('base64') }] }),
          { status: 200 }
        )) as unknown as typeof fetch
    })

    await expect(
      adapter.generate({
        profile,
        prompt: '坏图',
        signal: new AbortController().signal
      })
    ).rejects.toMatchObject({ code: 'server' })
  })
})

describe('火山方舟适配器', () => {
  const arkProfile: ImageProfileSecret = {
    ...profile,
    provider: 'ark',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3/',
    model: 'doubao-seedream-4-5-251128',
    width: 1024,
    height: 1024
  }

  it('请求 b64_json 并关闭水印，JPEG 转为 PNG', async () => {
    const calls: Array<{ url: string; body: Record<string, unknown> }> = []
    const adapter = createAdapter('ark', {
      toPng: () => Buffer.from(PNG_BASE64, 'base64'),
      fetchImpl: (async (url: string, init: RequestInit) => {
        calls.push({ url, body: JSON.parse(String(init.body)) })
        return new Response(
          JSON.stringify({ data: [{ b64_json: JPEG_BASE64 }] }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      }) as unknown as typeof fetch
    })

    const result = await adapter.generate({
      profile: arkProfile,
      prompt: '一只猫',
      signal: new AbortController().signal
    })

    expect(result.width).toBe(1)
    expect(calls[0].url).toBe(
      'https://ark.cn-beijing.volces.com/api/v3/images/generations'
    )
    expect(calls[0].body).toMatchObject({
      model: 'doubao-seedream-4-5-251128',
      size: '1024x1024',
      response_format: 'b64_json',
      watermark: false,
      sequential_image_generation: 'disabled'
    })
    expect(calls[0].body.n).toBeUndefined()
    expect(String(calls[0].body.prompt)).toContain('模糊')
  })

  it('未填写模型 ID 时报错', async () => {
    const adapter = createAdapter('ark', {
      fetchImpl: (async () => new Response('{}', { status: 200 })) as unknown as typeof fetch
    })

    await expect(
      adapter.generate({
        profile: { ...arkProfile, model: '' },
        prompt: '缺模型',
        signal: new AbortController().signal
      })
    ).rejects.toThrow('请填写火山方舟模型 ID')
  })

  it('模型列表返回 404 时仍视为接口可达', async () => {
    const adapter = createAdapter('ark', {
      fetchImpl: (async () =>
        new Response('not found', { status: 404 })) as unknown as typeof fetch
    })

    const result = await adapter.testConnection(arkProfile)
    expect(result.ok).toBe(true)
  })
})

describe('SD WebUI 适配器', () => {
  it('提交 txt2img 并轮询进度后返回 PNG', async () => {
    const urls: string[] = []
    let polls = 0
    const adapter = createAdapter('sdwebui', {
      delay: async () => undefined,
      fetchImpl: (async (url: string, init?: RequestInit) => {
        urls.push(url)
        if (url.endsWith('/sdapi/v1/progress')) {
          polls += 1
          return new Response(
            JSON.stringify({ progress: 0.5, state: { sampling_step: 5, sampling_steps: 10 } }),
            { status: 200 }
          )
        }
        if (url.endsWith('/sdapi/v1/txt2img')) {
          expect(JSON.parse(String(init?.body))).toMatchObject({
            width: 512,
            height: 512,
            steps: 24
          })
          return new Response(
            JSON.stringify({ images: [PNG_BASE64] }),
            { status: 200 }
          )
        }
        return new Response('not found', { status: 404 })
      }) as unknown as typeof fetch
    })

    const progress: number[] = []
    const result = await adapter.generate({
      profile: { ...profile, provider: 'sdwebui' },
      prompt: '风景',
      signal: new AbortController().signal,
      onProgress: (value) => progress.push(value)
    })

    expect(result.width).toBe(1)
    expect(urls.some((url) => url.endsWith('/sdapi/v1/progress'))).toBe(true)
    expect(polls).toBeGreaterThan(0)
    expect(progress.at(-1)).toBe(100)
  })

  it('测试连接访问 /sdapi/v1/options', async () => {
    let called = ''
    const adapter = createAdapter('sdwebui', {
      fetchImpl: (async (url: string) => {
        called = url
        return new Response('{}', { status: 200 })
      }) as unknown as typeof fetch
    })

    const result = await adapter.testConnection({
      ...profile,
      provider: 'sdwebui',
      baseUrl: 'http://127.0.0.1:7860'
    })

    expect(result.ok).toBe(true)
    expect(called).toBe('http://127.0.0.1:7860/sdapi/v1/options')
  })
})

describe('ComfyUI 适配器', () => {
  it('提交内置 workflow，轮询 history 并下载图片', async () => {
    let submitted: Record<string, unknown> = {}
    let polls = 0
    const adapter = createAdapter('comfyui', {
      delay: async () => undefined,
      fetchImpl: (async (url: string, init?: RequestInit) => {
        if (url.endsWith('/prompt')) {
          submitted = JSON.parse(String(init?.body)).prompt
          return new Response(JSON.stringify({ prompt_id: 'p1' }), { status: 200 })
        }
        if (url.endsWith('/history/p1')) {
          polls += 1
          if (polls === 1) return new Response('{}', { status: 200 })
          return new Response(
            JSON.stringify({
              p1: {
                outputs: {
                  '9': {
                    images: [
                      { filename: 'out.png', subfolder: '', type: 'output' }
                    ]
                  }
                }
              }
            }),
            { status: 200 }
          )
        }
        if (url.includes('/view?')) {
          return new Response(Buffer.from(PNG_BASE64, 'base64'), { status: 200 })
        }
        return new Response('not found', { status: 404 })
      }) as unknown as typeof fetch
    })

    const result = await adapter.generate({
      profile: {
        ...profile,
        provider: 'comfyui',
        baseUrl: 'http://127.0.0.1:8188',
        model: 'sd_xl_base_1.0.safetensors'
      },
      prompt: '森林',
      signal: new AbortController().signal
    })

    expect(result.width).toBe(1)
    expect(polls).toBeGreaterThan(1)

    const nodes = submitted as Record<string, { class_type: string; inputs: Record<string, unknown> }>
    expect(nodes['4'].inputs.ckpt_name).toBe('sd_xl_base_1.0.safetensors')
    expect(nodes['6'].inputs.text).toContain('森林')
    expect(nodes['5'].inputs.width).toBe(512)
  })

  it('listCheckpoints 读取 CheckpointLoaderSimple', async () => {
    const adapter = createAdapter('comfyui', {
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({
            CheckpointLoaderSimple: {
              input: { required: { ckpt_name: [['a.safetensors', 'b.safetensors'], {}] } }
            }
          }),
          { status: 200 }
        )) as unknown as typeof fetch
    })

    const list = await adapter.listCheckpoints?.({
      ...profile,
      provider: 'comfyui',
      baseUrl: 'http://127.0.0.1:8188'
    })

    expect(list).toEqual(['a.safetensors', 'b.safetensors'])
  })
})
