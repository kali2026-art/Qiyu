import { describe, expect, it, vi } from 'vitest'
import { DiaryService } from '../../src/main/diary/service'
import type {
  ChatMessage,
  Conversation,
  DiaryEntry,
  Persona
} from '../../src/shared/types'

function at(
  year: number,
  month: number,
  day: number,
  hour = 21,
  minute = 0
): number {
  return new Date(year, month - 1, day, hour, minute).getTime()
}

function message(overrides: Partial<ChatMessage> = {}): ChatMessage {
  return {
    id: 'm1',
    role: 'user',
    kind: 'text',
    content: '今天有点累',
    status: 'done',
    createdAt: at(2026, 10, 20, 9, 0),
    ...overrides
  }
}

function conversation(
  id: string,
  personaId: string | null,
  messages: ChatMessage[],
  profileId = 'p1'
): Conversation {
  return {
    id,
    title: id,
    createdAt: 1,
    updatedAt: 1,
    profileId,
    personaId,
    messages
  }
}

function entry(overrides: Partial<DiaryEntry> = {}): DiaryEntry {
  return {
    id: 'old',
    personaId: null,
    date: '2026-10-20',
    title: '旧标题',
    content: '旧正文',
    conversationIds: ['c1'],
    messageCount: 2,
    lastMessageAt: at(2026, 10, 20, 9, 0),
    createdAt: 5,
    updatedAt: 5,
    ...overrides
  }
}

const persona: Persona = {
  id: 'builtin:coder',
  name: '编程搭子',
  description: '',
  systemPrompt: '你是一个耐心的编程伙伴。',
  builtin: true
}

interface SetupOptions {
  entries?: DiaryEntry[]
  conversations?: Conversation[]
  reply?: string
  now?: number
  hasProfile?: boolean
  completeImpl?: () => Promise<string>
}

function createService(options: SetupOptions = {}) {
  const store = {
    list: vi.fn(async () => options.entries ?? []),
    upsert: vi.fn(async (value: DiaryEntry) => value),
    update: vi.fn(async () => entry()),
    remove: vi.fn(async () => {})
  }
  const conversationList = options.conversations ?? []
  const repo = {
    list: vi.fn(async () =>
      conversationList.map((item) => ({
        id: item.id,
        title: item.title,
        updatedAt: item.updatedAt,
        profileId: item.profileId,
        personaId: item.personaId
      }))
    ),
    get: vi.fn(async (id: string) => {
      const found = conversationList.find((item) => item.id === id)
      if (!found) throw new Error('会话不存在')
      return found
    })
  }
  const hasProfile = options.hasProfile !== false
  const configStore = {
    getPersona: vi.fn(() => persona),
    getProfileSecret: vi.fn(() =>
      hasProfile
        ? { baseUrl: 'http://127.0.0.1:9/v1', model: 'test', apiKey: 'k', temperature: 0.7 }
        : null
    ),
    getConfig: vi.fn(() => ({
      version: 1 as const,
      profiles: hasProfile ? [{ id: 'p1' }] : [],
      activeProfileId: hasProfile ? 'p1' : null
    }))
  }
  const complete = vi.fn(
    options.completeImpl ??
      (async () =>
        options.reply ?? JSON.stringify({ title: '新的标题', content: '新的正文' }))
  )
  const onUpdated = vi.fn()
  const onError = vi.fn()

  const service = new DiaryService({
    store,
    repo,
    configStore,
    chatService: { complete },
    onUpdated,
    onError,
    now: () => options.now ?? at(2026, 10, 20)
  } as unknown as ConstructorParameters<typeof DiaryService>[0])

  return { service, store, repo, configStore, complete, onUpdated, onError }
}

describe('DiaryService.generate', () => {
  it('用当天对话生成人格第一人称日记', async () => {
    const { service, store, complete, onUpdated } = createService({
      conversations: [
        conversation('c1', null, [
          message({ id: 'm1', role: 'user', content: '今天有点累', createdAt: at(2026, 10, 20, 9, 0) }),
          message({ id: 'm2', role: 'assistant', content: '那就早点休息', createdAt: at(2026, 10, 20, 9, 1) })
        ])
      ],
      reply: JSON.stringify({
        title: '累但安心',
        content: '今天很累，不过聊完之后轻松了一些。',
        mood: '疲惫',
        keywords: ['工作', '休息']
      })
    })

    const result = await service.generate(null, '2026-10-20')

    expect(result?.created).toBe(true)
    expect(result?.entry).toMatchObject({
      personaId: null,
      date: '2026-10-20',
      title: '累但安心',
      content: '今天很累，不过聊完之后轻松了一些。',
      mood: '疲惫',
      keywords: ['工作', '休息'],
      conversationIds: ['c1'],
      messageCount: 2,
      lastMessageAt: at(2026, 10, 20, 9, 1)
    })
    expect(result?.entry.id).toBeTruthy()
    expect(store.upsert).toHaveBeenCalledTimes(1)
    expect(complete).toHaveBeenCalledWith(
      expect.objectContaining({ temperature: 0.7, maxTokens: 800 })
    )
    expect(onUpdated).toHaveBeenCalledWith(null)
  })

  it('标题缺失时回退为日期标题', async () => {
    const { service } = createService({
      conversations: [
        conversation('c1', null, [message(), message({ id: 'm2', role: 'assistant', createdAt: at(2026, 10, 20, 9, 1) })])
      ],
      reply: JSON.stringify({ content: '只有正文。' })
    })

    const result = await service.generate(null, '2026-10-20')

    expect(result?.entry.title).toBe('2026年10月20日')
  })

  it('对话不足时不调用模型并返回 null', async () => {
    const { service, complete, store } = createService({
      conversations: [conversation('c1', null, [message()])]
    })

    expect(await service.generate(null, '2026-10-20')).toBeNull()
    expect(complete).not.toHaveBeenCalled()
    expect(store.upsert).not.toHaveBeenCalled()
  })

  it('用户手动编辑过的日记不再生成', async () => {
    const existing = entry({ edited: true, title: '手改标题' })
    const { service, complete, store } = createService({
      entries: [existing],
      conversations: [
        conversation('c1', null, [message(), message({ id: 'm2', role: 'assistant', createdAt: at(2026, 10, 20, 9, 1) })])
      ]
    })

    const result = await service.generate(null, '2026-10-20')

    expect(result).toEqual({ entry: existing, created: false })
    expect(complete).not.toHaveBeenCalled()
    expect(store.upsert).not.toHaveBeenCalled()
  })

  it('自动日记重新生成时保留 id 与创建时间', async () => {
    const existing = entry({ createdAt: 5 })
    const { service } = createService({
      entries: [existing],
      conversations: [
        conversation('c1', null, [message(), message({ id: 'm2', role: 'assistant', createdAt: at(2026, 10, 20, 9, 1) })])
      ]
    })

    const result = await service.generate(null, '2026-10-20')

    expect(result?.created).toBe(false)
    expect(result?.entry).toMatchObject({ id: 'old', createdAt: 5 })
  })

  it('拒绝非法日期', async () => {
    const { service } = createService()

    await expect(service.generate(null, '2026-02-30')).rejects.toMatchObject({
      message: '日记日期无效'
    })
  })

  it('没有可用模型时提示先配置模型', async () => {
    const { service } = createService({
      hasProfile: false,
      conversations: [
        conversation('c1', null, [message(), message({ id: 'm2', role: 'assistant', createdAt: at(2026, 10, 20, 9, 1) })])
      ]
    })

    await expect(service.generate(null, '2026-10-20')).rejects.toMatchObject({
      code: 'not_found',
      message: '请先配置模型'
    })
  })

  it('同一人格同一天并发生成时拒绝第二次', async () => {
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const { service } = createService({
      conversations: [
        conversation('c1', null, [message(), message({ id: 'm2', role: 'assistant', createdAt: at(2026, 10, 20, 9, 1) })])
      ],
      completeImpl: async () => {
        await gate
        return JSON.stringify({ title: '标题', content: '正文' })
      }
    })

    const first = service.generate(null, '2026-10-20')
    await expect(service.generate(null, '2026-10-20')).rejects.toMatchObject({
      message: '正在生成中'
    })
    release()
    await expect(first).resolves.toMatchObject({ created: true })
  })
})

describe('DiaryService.backfill', () => {
  function days(count: number, startDay = 14): Conversation[] {
    return [
      conversation(
        'c1',
        null,
        Array.from({ length: count }, (_, index) => {
          const day = startDay + index
          return [
            message({ id: `u${day}`, role: 'user', createdAt: at(2026, 10, day, 9, 0) }),
            message({ id: `a${day}`, role: 'assistant', createdAt: at(2026, 10, day, 9, 1) })
          ]
        }).flat()
      )
    ]
  }

  it('20 点前启动时不补写当天', async () => {
    const { service, store } = createService({
      conversations: days(2, 19),
      now: at(2026, 10, 20, 10, 0)
    })

    const result = await service.backfill()

    expect(result).toEqual({ generated: 1, failed: 0 })
    expect(store.upsert).toHaveBeenCalledTimes(1)
    expect(store.upsert.mock.calls[0][0]).toMatchObject({ date: '2026-10-19' })
  })

  it('20 点后启动时补写当天', async () => {
    const { service, store } = createService({
      conversations: days(2, 19),
      now: at(2026, 10, 20, 20, 0)
    })

    const result = await service.backfill()

    expect(result).toEqual({ generated: 2, failed: 0 })
    expect(store.upsert.mock.calls.map((call) => call[0].date)).toEqual([
      '2026-10-19',
      '2026-10-20'
    ])
  })

  it('跳过手动编辑过的日期', async () => {
    const { service, store } = createService({
      entries: [entry({ date: '2026-10-19', edited: true })],
      conversations: days(2, 19),
      now: at(2026, 10, 20, 21, 0)
    })

    const result = await service.backfill()

    expect(result.generated).toBe(1)
    expect(store.upsert.mock.calls[0][0]).toMatchObject({ date: '2026-10-20' })
  })

  it('日期没有新消息时跳过', async () => {
    const { service, store } = createService({
      entries: [
        entry({
          date: '2026-10-19',
          lastMessageAt: at(2026, 10, 19, 9, 1)
        })
      ],
      conversations: days(1, 19),
      now: at(2026, 10, 20, 21, 0)
    })

    expect(await service.backfill()).toEqual({ generated: 0, failed: 0 })
    expect(store.upsert).not.toHaveBeenCalled()
  })

  it('每个人格最多补写三篇', async () => {
    const { service, store } = createService({
      conversations: days(7),
      now: at(2026, 10, 20, 21, 0)
    })

    await service.backfill()

    expect(store.upsert).toHaveBeenCalledTimes(3)
    expect(store.upsert.mock.calls.map((call) => call[0].date)).toEqual([
      '2026-10-14',
      '2026-10-15',
      '2026-10-16'
    ])
  })

  it('单篇失败后继续补写其余日期', async () => {
    let calls = 0
    const setup = createService({
      conversations: days(2, 19),
      now: at(2026, 10, 20, 21, 0),
      completeImpl: async () => {
        calls += 1
        if (calls === 1) throw new Error('模型超时')
        return JSON.stringify({ title: '标题', content: '正文' })
      }
    })

    const result = await setup.service.backfill()

    expect(result).toEqual({ generated: 1, failed: 1 })
    expect(setup.onError).toHaveBeenCalledTimes(1)
    expect(setup.store.upsert).toHaveBeenCalledTimes(1)
  })

  it('多个会话按人格合并后补写', async () => {
    const { service, store } = createService({
      conversations: [
        conversation('c1', 'builtin:coder', [
          message({ id: 'u1', role: 'user', createdAt: at(2026, 10, 19, 9, 0) }),
          message({ id: 'a1', role: 'assistant', createdAt: at(2026, 10, 19, 9, 1) })
        ]),
        conversation('c2', 'builtin:coder', [
          message({ id: 'u2', role: 'user', createdAt: at(2026, 10, 19, 10, 0) }),
          message({ id: 'a2', role: 'assistant', createdAt: at(2026, 10, 19, 10, 1) })
        ])
      ],
      now: at(2026, 10, 20, 10, 0)
    })

    await service.backfill()

    expect(store.upsert).toHaveBeenCalledTimes(1)
    expect(store.upsert.mock.calls[0][0]).toMatchObject({
      personaId: 'builtin:coder',
      conversationIds: ['c1', 'c2'],
      messageCount: 4
    })
  })
})

describe('DiaryService.recentBlock / update / delete', () => {
  it('读取日记注入块', async () => {
    const { service } = createService({
      entries: [entry({ date: '2026-10-20', title: '平静的一天' })],
      now: at(2026, 10, 20, 12, 0)
    })

    expect(await service.recentBlock(null)).toContain('平静的一天')
  })

  it('读取失败时返回 null 并上报错误', async () => {
    const setup = createService()
    setup.store.list.mockRejectedValueOnce(new Error('磁盘错误'))

    expect(await setup.service.recentBlock(null)).toBeNull()
    expect(setup.onError).toHaveBeenCalledTimes(1)
  })

  it('编辑与删除都会通知刷新', async () => {
    const setup = createService()

    const edited = await setup.service.update({
      personaId: null,
      date: '2026-10-20',
      title: '新标题'
    })

    expect(edited.title).toBe('旧标题')
    expect(setup.store.update).toHaveBeenCalledWith(null, '2026-10-20', {
      title: '新标题'
    })

    await setup.service.delete(null, '2026-10-20')
    expect(setup.store.remove).toHaveBeenCalledWith(null, '2026-10-20')
    expect(setup.onUpdated).toHaveBeenCalledTimes(2)
  })
})
