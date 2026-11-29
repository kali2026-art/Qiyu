import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import type { TurnResult, TurnService } from '../../src/main/chat/turn'
import type { QqServiceDeps } from '../../src/main/qq/service'
import { QqService } from '../../src/main/qq/service'
import type { StickerService } from '../../src/main/stickers/service'
import type { ConfigStore } from '../../src/main/storage/config'
import type { ConversationRepo } from '../../src/main/storage/conversations'
import type { Sticker } from '../../src/shared/types'
import { DEFAULT_QQ_CONFIG, DEFAULT_VOICE_CONFIG } from '../../src/shared/types'

let dir: string
let fetchMock: Mock<(url: string, init: { body?: string }) => Promise<unknown>>

/** 1x1 PNG，仅用于验证表情包以 base64 发出 */
const PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
)

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'aichat-qq-service-'))
  fetchMock = vi.fn(async (_url: string, _init: { body?: string }) => ({
    ok: true,
    status: 200,
    json: async () => ({ status: 'ok', retcode: 0 })
  }))
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(async () => {
  vi.unstubAllGlobals()
  await rm(dir, { recursive: true, force: true })
})

function makeHarness(result: TurnResult) {
  const conversations = new Map<string, { id: string; title: string }>()
  let created = 0

  const create = vi.fn(async () => {
    created += 1
    const conversation = { id: `conv-${created}`, title: '新对话' }
    conversations.set(conversation.id, conversation)
    return conversation
  })
  const rename = vi.fn(async (id: string, title: string) => {
    const conversation = conversations.get(id)
    if (conversation) conversation.title = title
    return conversation
  })
  const get = vi.fn(async (id: string) => {
    const conversation = conversations.get(id)
    if (!conversation) throw new Error('conversation not found')
    return conversation
  })

  const repo = { create, rename, get } as unknown as ConversationRepo
  const start = vi.fn(async () => ({ result: Promise.resolve(result) }))
  const turnService = { start } as unknown as TurnService
  const stickers: Sticker[] = [
    { id: 'builtin:wink', name: '眨眼', source: 'builtin', file: 'wink.png' },
    { id: 'builtin:smirk', name: '坏笑', source: 'builtin', file: 'smirk.png' }
  ]
  const stickerService = {
    list: () => stickers,
    resolveFile: (sticker: Sticker) => join(dir, 'builtin', sticker.file)
  } as unknown as StickerService
  const configStore = {
    getConfig: () => ({
      activeProfileId: 'profile-1',
      qq: { ...DEFAULT_QQ_CONFIG }
    }),
    getQqConfig: () => ({ ...DEFAULT_QQ_CONFIG }),
    getVoiceConfig: () => ({ ...DEFAULT_VOICE_CONFIG })
  } as unknown as ConfigStore
  const emit = vi.fn()
  const deps: QqServiceDeps = {
    dataDir: dir,
    configStore,
    repo,
    turnService,
    stickerService,
    voiceService: { isReady: () => false } as unknown as QqServiceDeps['voiceService'],
    voiceDir: join(dir, 'voice'),
    emit
  }

  return {
    service: new QqService(deps),
    start,
    create,
    rename,
    get,
    emit,
    stickerService
  }
}

const okResult: TurnResult = {
  conversationId: 'conv-1',
  messageId: 'msg-1',
  content: '你好，我在。',
  status: 'done'
}

function sentBody(index = 0): Record<string, unknown> {
  const init = fetchMock.mock.calls[index][1] as { body: string }
  return JSON.parse(init.body)
}

describe('QqService.handleEvent', () => {
  it('私聊消息生成回复并通过私聊接口发送', async () => {
    const harness = makeHarness(okResult)

    await harness.service.handleEvent({
      post_type: 'message',
      message_type: 'private',
      self_id: 10001,
      user_id: 20002,
      message_id: 1,
      message: '你好',
      sender: { nickname: '小明' }
    })

    expect(harness.start).toHaveBeenCalledWith({
      conversationId: 'conv-1',
      content: '你好'
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toBe(
      'http://127.0.0.1:3000/send_private_msg'
    )
    expect(sentBody()).toEqual({ user_id: 20002, message: '你好，我在。' })
    expect(harness.service.getStatus()).toMatchObject({
      handled: 1,
      failed: 0
    })
  })

  it('同一 QQ 会话复用本地会话并按昵称命名', async () => {
    const harness = makeHarness(okResult)

    await harness.service.handleEvent({
      post_type: 'message',
      message_type: 'private',
      self_id: 10001,
      user_id: 20002,
      message: '第一条',
      sender: { nickname: '小明' }
    })
    await harness.service.handleEvent({
      post_type: 'message',
      message_type: 'private',
      self_id: 10001,
      user_id: 20002,
      message: '第二条',
      sender: { nickname: '小明' }
    })

    expect(harness.create).toHaveBeenCalledTimes(1)
    expect(harness.rename).toHaveBeenCalledWith('conv-1', 'QQ · 小明')
    expect(harness.start).toHaveBeenCalledTimes(2)
  })

  it('群聊未 @ 机器人时忽略，@ 后通过群接口发送', async () => {
    const harness = makeHarness(okResult)

    await harness.service.handleEvent({
      post_type: 'message',
      message_type: 'group',
      self_id: 10001,
      user_id: 20002,
      group_id: 30003,
      message: '大家好'
    })
    expect(harness.start).not.toHaveBeenCalled()

    await harness.service.handleEvent({
      post_type: 'message',
      message_type: 'group',
      self_id: 10001,
      user_id: 20002,
      group_id: 30003,
      message: '[CQ:at,qq=10001] 在吗'
    })

    expect(harness.start).toHaveBeenCalledWith({
      conversationId: 'conv-1',
      content: '在吗'
    })
    expect(fetchMock.mock.calls[0][0]).toBe(
      'http://127.0.0.1:3000/send_group_msg'
    )
    expect(sentBody()).toEqual({ group_id: 30003, message: '你好，我在。' })
  })

  it('回复中的表情包标记转为图片消息发送', async () => {
    await mkdir(join(dir, 'builtin'), { recursive: true })
    await writeFile(join(dir, 'builtin', 'wink.png'), PNG_BYTES)

    const harness = makeHarness({
      ...okResult,
      content: '不是哦，我是 AI。[sticker:眨眼]听你说事儿'
    })

    await harness.service.handleEvent({
      post_type: 'message',
      message_type: 'private',
      self_id: 10001,
      user_id: 20002,
      message: '你是谁呀'
    })

    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(sentBody(0)).toEqual({
      user_id: 20002,
      message: '不是哦，我是 AI。'
    })
    const image = sentBody(1)
    expect(image.user_id).toBe(20002)
    const segments = image.message as Array<{
      type: string
      data: { file: string }
    }>
    expect(segments).toHaveLength(1)
    expect(segments[0].type).toBe('image')
    expect(segments[0].data.file).toBe(
      `base64://${PNG_BYTES.toString('base64')}`
    )
    expect(sentBody(2)).toEqual({ user_id: 20002, message: '听你说事儿' })
  })

  it('表情包文件缺失时跳过图片，其余文本照常发送', async () => {
    const harness = makeHarness({
      ...okResult,
      content: '好的[sticker:坏笑]'
    })

    await harness.service.handleEvent({
      post_type: 'message',
      message_type: 'private',
      self_id: 10001,
      user_id: 20002,
      message: '在吗'
    })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(sentBody()).toEqual({ user_id: 20002, message: '好的' })
  })

  it('未知表情包标记从文本中剔除，不再原样发出', async () => {
    const harness = makeHarness({
      ...okResult,
      content: '嗯[sticker:不存在的]好的'
    })

    await harness.service.handleEvent({
      post_type: 'message',
      message_type: 'private',
      self_id: 10001,
      user_id: 20002,
      message: '在吗'
    })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(sentBody()).toEqual({ user_id: 20002, message: '嗯好的' })
  })

  it('忽略非消息事件与机器人自己发出的消息', async () => {
    const harness = makeHarness(okResult)

    await harness.service.handleEvent({ post_type: 'notice' })
    await harness.service.handleEvent({
      post_type: 'message',
      message_type: 'private',
      self_id: 10001,
      user_id: 10001,
      message: '自己的消息'
    })

    expect(harness.start).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('模型返回错误时回复失败提示并计数', async () => {
    const harness = makeHarness({
      conversationId: 'conv-1',
      messageId: 'msg-1',
      content: '',
      status: 'error',
      error: { code: 'network', message: '模型超时' }
    })

    await harness.service.handleEvent({
      post_type: 'message',
      message_type: 'private',
      self_id: 10001,
      user_id: 20002,
      message: '在吗'
    })

    expect(sentBody()).toMatchObject({
      message: '回复生成失败：模型超时'
    })
    expect(harness.service.getStatus().failed).toBe(1)
  })

  it('未配置模型时回复错误并记录原因', async () => {
    const harness = makeHarness(okResult)
    const service = new QqService({
      dataDir: dir,
      configStore: {
        getConfig: () => ({
          activeProfileId: null,
          qq: { ...DEFAULT_QQ_CONFIG }
        }),
        getQqConfig: () => ({ ...DEFAULT_QQ_CONFIG }),
        getVoiceConfig: () => ({ ...DEFAULT_VOICE_CONFIG })
      } as unknown as ConfigStore,
      repo: {
        create: harness.create,
        rename: harness.rename,
        get: harness.get
      } as unknown as ConversationRepo,
      turnService: { start: harness.start } as unknown as TurnService,
      stickerService: harness.stickerService,
      voiceService: { isReady: () => false } as unknown as QqServiceDeps['voiceService'],
      voiceDir: join(dir, 'voice'),
      emit: harness.emit
    })

    await service.handleEvent({
      post_type: 'message',
      message_type: 'private',
      self_id: 10001,
      user_id: 20002,
      message: '在吗'
    })

    expect(sentBody()).toMatchObject({
      message: '出错了：还没有配置对话模型，请先在设置里添加'
    })
    expect(service.getStatus().failed).toBe(1)
    expect(service.getStatus().lastError).toContain('还没有配置对话模型')
  })
})
