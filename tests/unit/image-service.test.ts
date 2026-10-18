import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ImageService } from '../../src/main/image/service'
import type { ImageAdapter } from '../../src/main/image/types'
import { AppError } from '../../src/main/errors'
import { ConversationRepo } from '../../src/main/storage/conversations'
import type {
  ImageDonePayload,
  ImageErrorPayload,
  ImageGenerateInput,
  ImageProfileSecret,
  ImageProgressPayload
} from '../../src/shared/types'

interface CapturedEvent {
  channel: string
  payload: unknown
}

const profileSecret: ImageProfileSecret = {
  provider: 'openai',
  baseUrl: 'https://api.example.com/v1',
  model: 'gpt-image-1',
  apiKey: 'sk-test',
  width: 512,
  height: 512,
  steps: 20
}

const configReader = {
  getActiveImageProfileView: () => ({ id: 'img-1' }),
  getImageProfileSecret: () => profileSecret
}

function pngStub(width = 512, height = 512): Buffer {
  const buffer = Buffer.alloc(33)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buffer, 0)
  buffer.writeUInt32BE(13, 8)
  buffer.write('IHDR', 12, 'ascii')
  buffer.writeUInt32BE(width, 16)
  buffer.writeUInt32BE(height, 20)
  return buffer
}

function createAdapterMock(overrides: Partial<ImageAdapter> = {}): ImageAdapter {
  return {
    generate: async ({ onProgress }) => {
      onProgress?.(20, '生成中')
      onProgress?.(100, '完成')
      return { png: pngStub(), width: 512, height: 512 }
    },
    testConnection: async () => ({ ok: true, message: '连接成功' }),
    interrupt: async () => undefined,
    ...overrides
  }
}

function pendingAdapter(interrupt = vi.fn(async () => undefined)): ImageAdapter {
  return createAdapterMock({
    interrupt,
    generate: ({ signal }) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => {
          const error = new Error('Aborted')
          error.name = 'AbortError'
          reject(error)
        })
      })
  })
}

let dir: string
let repo: ConversationRepo
let events: CapturedEvent[]

function createService(options: {
  adapter: ImageAdapter
  config?: {
    getActiveImageProfileView: () => { id: string } | null
    getImageProfileSecret: (id: string) => ImageProfileSecret | null
  }
  isChatBusy?: () => boolean
  timeoutMs?: number
}): ImageService {
  return new ImageService({
    config: options.config ?? configReader,
    repo,
    imagesRoot: join(dir, 'images'),
    emit: (channel, payload) => events.push({ channel, payload }),
    createAdapter: () => options.adapter,
    isChatBusy: options.isChatBusy,
    timeoutMs: options.timeoutMs ?? 2_000
  })
}

function inputOf(
  conversationId: string,
  userMessageId = 'u1',
  assistantMessageId = 'a1'
): ImageGenerateInput {
  return {
    conversationId,
    userMessageId,
    assistantMessageId,
    prompt: '一只橘猫趴在窗台上'
  }
}

function progressEvents(): ImageProgressPayload[] {
  return events
    .filter((event) => event.channel === 'image:progress')
    .map((event) => event.payload as ImageProgressPayload)
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'aichat-image-service-'))
  repo = new ConversationRepo(dir)
  await repo.init()
  events = []
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('ImageService', () => {
  it('生成成功后落盘 PNG 并更新助手消息', async () => {
    const service = createService({ adapter: createAdapterMock() })
    const conversation = await repo.create('profile-1', null)

    await service.generate(inputOf(conversation.id))
    await service.whenIdle()

    const stored = await repo.get(conversation.id)
    expect(stored.messages.map((message) => message.id)).toEqual(['u1', 'a1'])
    expect(stored.messages[0]).toMatchObject({
      role: 'user',
      kind: 'image',
      content: '一只橘猫趴在窗台上',
      status: 'done'
    })
    expect(stored.messages[1].status).toBe('done')
    expect(stored.messages[1].images).toHaveLength(1)

    const image = stored.messages[1].images![0]
    expect(image).toMatchObject({
      width: 512,
      height: 512,
      prompt: '一只橘猫趴在窗台上',
      provider: 'openai',
      model: 'gpt-image-1'
    })
    expect(image.file).toBe(`${image.id}.png`)

    const bytes = await readFile(join(dir, 'images', conversation.id, image.file))
    expect(bytes.equals(pngStub())).toBe(true)

    const done = events.find((event) => event.channel === 'image:done')
      ?.payload as ImageDonePayload
    expect(done).toEqual({
      conversationId: conversation.id,
      messageId: 'a1',
      image
    })
  })

  it('把适配器进度映射为 image:progress 事件', async () => {
    const service = createService({ adapter: createAdapterMock() })
    const conversation = await repo.create('profile-1', null)

    await service.generate(inputOf(conversation.id))
    await service.whenIdle()

    const progress = progressEvents()
    expect(progress[0]).toMatchObject({ progress: 0, phase: '准备中' })
    expect(progress).toContainEqual({
      conversationId: conversation.id,
      messageId: 'a1',
      progress: 20,
      phase: '生成中'
    })
    expect(progress).toContainEqual({
      conversationId: conversation.id,
      messageId: 'a1',
      progress: 100,
      phase: '完成'
    })
  })

  it('首条生图提示词会写入会话标题', async () => {
    const service = createService({ adapter: createAdapterMock() })
    const conversation = await repo.create('profile-1', null)

    await service.generate(inputOf(conversation.id))
    await service.whenIdle()

    const stored = await repo.get(conversation.id)
    expect(stored.title).toBe('一只橘猫趴在窗台上')
  })

  it('适配器错误写入消息并发 image:error', async () => {
    const adapter = createAdapterMock({
      generate: async () => {
        throw new AppError('rate_limit', '请求过于频繁，请稍后再试')
      }
    })
    const service = createService({ adapter })
    const conversation = await repo.create('profile-1', null)

    await service.generate(inputOf(conversation.id))
    await service.whenIdle()

    const stored = await repo.get(conversation.id)
    expect(stored.messages[1].status).toBe('error')
    expect(stored.messages[1].error).toEqual({
      code: 'rate_limit',
      message: '请求过于频繁，请稍后再试'
    })

    const error = events.find((event) => event.channel === 'image:error')
      ?.payload as ImageErrorPayload
    expect(error).toEqual({
      conversationId: conversation.id,
      messageId: 'a1',
      code: 'rate_limit',
      message: '请求过于频繁，请稍后再试'
    })
  })

  it('返回非 PNG 数据时标记失败且不落盘', async () => {
    const adapter = createAdapterMock({
      generate: async () => ({
        png: Buffer.from('not a png'),
        width: 512,
        height: 512
      })
    })
    const service = createService({ adapter })
    const conversation = await repo.create('profile-1', null)

    await service.generate(inputOf(conversation.id))
    await service.whenIdle()

    const stored = await repo.get(conversation.id)
    expect(stored.messages[1].status).toBe('error')
    expect(stored.messages[1].error?.message).toBe('生图服务返回的不是有效 PNG')
    await expect(readdir(join(dir, 'images', conversation.id))).rejects.toThrow()
  })

  it('停止时中断适配器并把消息标记为 aborted', async () => {
    const interrupt = vi.fn(async () => undefined)
    const service = createService({ adapter: pendingAdapter(interrupt) })
    const conversation = await repo.create('profile-1', null)

    await service.generate(inputOf(conversation.id))
    await service.abort(conversation.id)
    await service.whenIdle()

    expect(interrupt).toHaveBeenCalledWith(profileSecret)

    const stored = await repo.get(conversation.id)
    expect(stored.messages[1].status).toBe('aborted')
    expect(stored.messages[1].images).toEqual([])

    const error = events.find((event) => event.channel === 'image:error')
      ?.payload as ImageErrorPayload
    expect(error).toMatchObject({ code: 'aborted' })
    expect(service.isBusy()).toBe(false)
  })

  it('生成期间再次提交被拒绝，完成后释放锁', async () => {
    const service = createService({ adapter: pendingAdapter() })
    const conversation = await repo.create('profile-1', null)

    await service.generate(inputOf(conversation.id))
    await expect(
      service.generate(inputOf(conversation.id, 'u2', 'a2'))
    ).rejects.toMatchObject({
      code: 'server',
      message: '请先停止当前生成'
    })

    await service.abort(conversation.id)
    await service.whenIdle()
    expect(service.isBusy()).toBe(false)
  })

  it('文本生成进行中时拒绝生图', async () => {
    const service = createService({
      adapter: createAdapterMock(),
      isChatBusy: () => true
    })
    const conversation = await repo.create('profile-1', null)

    await expect(service.generate(inputOf(conversation.id))).rejects.toMatchObject({
      code: 'server',
      message: '请先停止当前生成'
    })
  })

  it('没有激活的生图配置时提示先添加', async () => {
    const service = createService({
      adapter: createAdapterMock(),
      config: {
        getActiveImageProfileView: () => null,
        getImageProfileSecret: () => null
      }
    })
    const conversation = await repo.create('profile-1', null)

    await expect(service.generate(inputOf(conversation.id))).rejects.toMatchObject({
      code: 'not_found',
      message: '请先添加生图配置'
    })
  })

  it('适配器忽略中止信号时由服务超时兜底', async () => {
    const service = createService({
      adapter: createAdapterMock({
        generate: () => new Promise(() => undefined)
      }),
      timeoutMs: 30
    })
    const conversation = await repo.create('profile-1', null)

    await service.generate(inputOf(conversation.id))
    await service.whenIdle()

    const stored = await repo.get(conversation.id)
    expect(stored.messages[1].status).toBe('error')
    expect(stored.messages[1].error).toEqual({
      code: 'server',
      message: '生图超时，请稍后重试'
    })

    const error = events.find((event) => event.channel === 'image:error')
      ?.payload as ImageErrorPayload
    expect(error).toMatchObject({
      code: 'server',
      message: '生图超时，请稍后重试'
    })
  })

  it('PNG 写入失败时返回磁盘错误', async () => {
    const service = createService({ adapter: createAdapterMock() })
    const conversation = await repo.create('profile-1', null)
    const imagesRoot = join(dir, 'images')
    await rm(imagesRoot, { recursive: true, force: true })
    await (await import('node:fs/promises')).writeFile(imagesRoot, 'blocked')

    await service.generate(inputOf(conversation.id))
    await service.whenIdle()

    const stored = await repo.get(conversation.id)
    expect(stored.messages[1].status).toBe('error')
    expect(stored.messages[1].error?.message).toBe('图片保存失败，请检查磁盘空间')
    await stat(imagesRoot)
  })
})
