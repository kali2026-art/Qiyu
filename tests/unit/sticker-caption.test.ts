import { describe, expect, it, vi } from 'vitest'
import {
  captionStickerImage,
  parseCaptionResponse
} from '../../src/main/stickers/caption'

describe('parseCaptionResponse', () => {
  it('解析带代码围栏的 JSON', () => {
    const raw = [
      '```json',
      '{"description":"小猫竖起大拇指","emotion":["开心","赞同"],"scene":"对方说得对时"}',
      '```'
    ].join('\n')

    expect(parseCaptionResponse(raw)).toEqual({
      description: '小猫竖起大拇指',
      emotion: ['开心', '赞同'],
      scene: '对方说得对时'
    })
  })

  it('截断过长描述并限制情绪数量', () => {
    const raw = JSON.stringify({
      description: '很'.repeat(120),
      emotion: ['开心', '开心', '无语', '震惊', '委屈'],
      scene: '场'.repeat(80)
    })

    const caption = parseCaptionResponse(raw)

    expect(Array.from(caption.description)).toHaveLength(60)
    expect(caption.emotion).toEqual(['开心', '无语', '震惊'])
    expect(Array.from(caption.scene)).toHaveLength(40)
  })

  it('模型直接返回纯文本时降级为描述', () => {
    expect(parseCaptionResponse('一只猫在鼓掌')).toEqual({
      description: '一只猫在鼓掌',
      emotion: [],
      scene: ''
    })
  })

  it('JSON 缺字段时补默认值', () => {
    expect(parseCaptionResponse('{"emotion":["无语"]}')).toEqual({
      description: '表情包',
      emotion: ['无语'],
      scene: ''
    })
  })

  it('完全无法解析时也返回可用的描述', () => {
    const caption = parseCaptionResponse('')
    expect(caption.description).toBe('表情包')
  })
})

describe('captionStickerImage', () => {
  it('把图片编码为 data URL 并解析模型回复', async () => {
    const fetchImpl = vi.fn(
      async (_url: string, _init?: RequestInit): Promise<Response> =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content:
                    '{"description":"猫猫点赞","emotion":["赞同"],"scene":"同意对方时"}'
                }
              }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
    )
    const encode = vi.fn(async () => 'data:image/png;base64,AAAA')

    const caption = await captionStickerImage({
      file: 'C:/stickers/cat.png',
      profile: {
        baseUrl: 'https://api.example.com/v1/',
        model: 'gpt-4o',
        apiKey: 'sk-test'
      },
      encode,
      fetchImpl: fetchImpl as unknown as typeof fetch
    })

    expect(caption).toEqual({
      description: '猫猫点赞',
      emotion: ['赞同'],
      scene: '同意对方时'
    })
    expect(encode).toHaveBeenCalledWith('C:/stickers/cat.png')

    const [url, init] = fetchImpl.mock.calls[0]
    expect(url).toBe('https://api.example.com/v1/chat/completions')
    expect(init?.headers).toMatchObject({
      Authorization: 'Bearer sk-test'
    })
    const body = JSON.parse(String(init?.body)) as {
      model: string
      messages: Array<{ content: unknown[] }>
    }
    expect(body.model).toBe('gpt-4o')
    expect(body.messages[0].content).toContainEqual({
      type: 'image_url',
      image_url: { url: 'data:image/png;base64,AAAA' }
    })
  })

  it('鉴权失败时抛出鉴权错误', async () => {
    const fetchImpl = vi.fn(
      async () => new Response('unauthorized', { status: 401 })
    )

    await expect(
      captionStickerImage({
        file: 'cat.png',
        profile: { baseUrl: 'https://api.example.com/v1', model: 'm', apiKey: 'k' },
        encode: async () => 'data:image/png;base64,AAAA',
        fetchImpl: fetchImpl as unknown as typeof fetch
      })
    ).rejects.toMatchObject({ code: 'auth' })
  })

  it('模型回复为空时报错', async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(JSON.stringify({ choices: [{ message: { content: '' } }] }), {
        status: 200
      })
    )

    await expect(
      captionStickerImage({
        file: 'cat.png',
        profile: { baseUrl: 'https://api.example.com/v1', model: 'm', apiKey: 'k' },
        encode: async () => 'data:image/png;base64,AAAA',
        fetchImpl: fetchImpl as unknown as typeof fetch
      })
    ).rejects.toThrow('视觉模型未返回内容')
  })
})
