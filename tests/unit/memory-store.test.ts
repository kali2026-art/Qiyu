import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MemoryStore } from '../../src/main/memory/store'
import { personaKeyOf } from '../../src/main/memory/persona-key'
import { fullLayerMessage } from '../../src/shared/memory'
import {
  MEMORY_LIMITS,
  type ConversationMemory,
  type MemoryItem
} from '../../src/shared/types'

let dataDir = ''
let clock = 0
let seq = 0

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'memory-store-'))
  clock = 1_000
  seq = 0
})

afterEach(async () => {
  await rm(dataDir, { recursive: true, force: true })
})

function store(): MemoryStore {
  return new MemoryStore(dataDir, {
    now: () => clock++,
    createId: () => `id-${++seq}`
  })
}

function item(overrides: Partial<MemoryItem> = {}): MemoryItem {
  return {
    id: 'm1',
    kind: 'detail',
    content: '用户喜欢喝咖啡',
    source: 'auto',
    enabled: true,
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  }
}

async function writeMemory(
  conversationId: string,
  personaId: string | null,
  items: MemoryItem[],
  cursor: string | null = null
): Promise<void> {
  const file = join(
    dataDir,
    'memories',
    conversationId,
    `${personaKeyOf(personaId)}.json`
  )
  await mkdir(dirname(file), { recursive: true })
  const memory: ConversationMemory = {
    conversationId,
    personaId,
    lastExtractedMessageId: cursor,
    items
  }
  await writeFile(file, JSON.stringify(memory), 'utf8')
}

describe('MemoryStore', () => {
  it('文件不存在时返回空记忆且不写盘', async () => {
    const result = await store().list({ conversationId: 'c1', personaId: null })
    expect(result).toEqual({
      items: [],
      limits: { core: 60, detail: 300 },
      corrupted: false
    })
    await expect(
      readFile(join(dataDir, 'memories', 'c1', '__none__.json'))
    ).rejects.toThrow()
  })

  it('按人格分文件保存并规范化内容', async () => {
    const result = await store().add({
      conversationId: 'c1',
      personaId: 'builtin:coder',
      kind: 'core',
      content: '  喜欢\r\nTypeScript  '
    })

    expect(result.ok).toBe(true)
    expect(result.item).toMatchObject({
      kind: 'core',
      content: '喜欢 TypeScript',
      source: 'manual',
      enabled: true
    })

    const raw = JSON.parse(
      await readFile(
        join(dataDir, 'memories', 'c1', 'builtin_3a_coder.json'),
        'utf8'
      )
    )
    expect(raw.personaId).toBe('builtin:coder')
    expect(raw.items).toHaveLength(1)
  })

  it('拒绝空内容与超长内容', async () => {
    const s = store()
    expect(
      (
        await s.add({
          conversationId: 'c1',
          personaId: null,
          kind: 'detail',
          content: '   '
        })
      ).message
    ).toBe('记忆内容不能为空')
    expect(
      (
        await s.add({
          conversationId: 'c1',
          personaId: null,
          kind: 'detail',
          content: '字'.repeat(201)
        })
      ).message
    ).toBe('细节记忆最多 200 字')
  })

  it('满层时淘汰最旧的启用自动记忆', async () => {
    const items = Array.from({ length: MEMORY_LIMITS.detail }, (_, index) =>
      item({ id: `auto-${index}`, updatedAt: index + 1 })
    )
    await writeMemory('c1', null, items)

    const result = await store().add({
      conversationId: 'c1',
      personaId: null,
      kind: 'detail',
      content: '新细节'
    })

    expect(result.ok).toBe(true)
    const listed = await store().list({ conversationId: 'c1', personaId: null })
    expect(listed.items).toHaveLength(MEMORY_LIMITS.detail)
    expect(listed.items.some((entry) => entry.id === 'auto-0')).toBe(false)
    expect(listed.items.some((entry) => entry.content === '新细节')).toBe(true)
  })

  it('满层且没有可淘汰条目时拒绝添加', async () => {
    const items = Array.from({ length: MEMORY_LIMITS.core }, (_, index) =>
      item({
        id: `manual-${index}`,
        kind: 'core',
        source: 'manual',
        updatedAt: index + 1
      })
    )
    await writeMemory('c1', null, items)

    const result = await store().add({
      conversationId: 'c1',
      personaId: null,
      kind: 'core',
      content: '新核心'
    })

    expect(result).toEqual({ ok: false, message: fullLayerMessage('core') })
  })

  it('内容变化推进 updatedAt，仅切换启用状态不推进', async () => {
    await writeMemory('c1', null, [item({ id: 'm1', updatedAt: 10 })])
    const s = store()

    const toggled = await s.update({
      conversationId: 'c1',
      personaId: null,
      item: {
        id: 'm1',
        kind: 'detail',
        content: '用户喜欢喝咖啡',
        enabled: false
      }
    })
    expect(toggled.item?.enabled).toBe(false)
    expect(toggled.item?.updatedAt).toBe(10)

    const before = clock
    const edited = await s.update({
      conversationId: 'c1',
      personaId: null,
      item: {
        id: 'm1',
        kind: 'detail',
        content: '用户喜欢手冲咖啡',
        enabled: false
      }
    })
    expect(edited.item?.updatedAt).toBe(before)
    expect(edited.item?.content).toBe('用户喜欢手冲咖啡')
  })

  it('切换到已满的层时拒绝更新', async () => {
    const coreItems = Array.from({ length: MEMORY_LIMITS.core }, (_, index) =>
      item({ id: `c${index}`, kind: 'core' })
    )
    await writeMemory('c1', null, [...coreItems, item({ id: 'd1' })])

    const result = await store().update({
      conversationId: 'c1',
      personaId: null,
      item: { id: 'd1', kind: 'core', content: '用户喜欢喝咖啡' }
    })

    expect(result.ok).toBe(false)
    expect(result.message).toBe(fullLayerMessage('core'))
  })

  it('删除条目与清空记忆保留抽取游标', async () => {
    await writeMemory(
      'c1',
      null,
      [item({ id: 'm1' }), item({ id: 'm2', content: '用户住在杭州' })],
      'a1'
    )
    const s = store()

    await s.remove({ conversationId: 'c1', personaId: null, id: 'm1' })
    expect(
      (await s.list({ conversationId: 'c1', personaId: null })).items.map(
        (entry) => entry.id
      )
    ).toEqual(['m2'])

    await s.clear({ conversationId: 'c1', personaId: null })
    const after = await s.read('c1', null)
    expect(after.memory.items).toEqual([])
    expect(after.memory.lastExtractedMessageId).toBe('a1')
  })

  it('损坏文件按空记忆加载', async () => {
    const file = join(dataDir, 'memories', 'c1', '__none__.json')
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, '{ broken', 'utf8')

    const result = await store().list({ conversationId: 'c1', personaId: null })
    expect(result).toEqual({
      items: [],
      limits: { core: 60, detail: 300 },
      corrupted: true
    })
  })

  it('读取时保留合法分类，非法分类降级为未分类', async () => {
    await writeMemory('c1', null, [
      item({ id: 'm1', domain: 'identity', subcategory: 'basic_profile' }),
      item({ id: 'm2', content: '用户住在杭州', domain: 'identity', subcategory: 'now' })
    ])

    const result = await store().list({ conversationId: 'c1', personaId: null })
    expect(result.items.find((entry) => entry.id === 'm1')).toMatchObject({
      domain: 'identity',
      subcategory: 'basic_profile'
    })
    const fallback = result.items.find((entry) => entry.id === 'm2')
    expect(fallback?.domain).toBeUndefined()
    expect(fallback?.subcategory).toBeUndefined()
  })

  it('读取时清洗非法元数据并保留合法字段', async () => {
    await writeMemory('c1', null, [
      item({
        id: 'm1',
        weight: 99,
        confidence: 2,
        selfRelevance: -1,
        emotionalIntensity: 0.5,
        triggers: [' 咖啡 ', '咖啡', ''],
        sourceTurnIndex: 3.7
      }),
      item({
        id: 'm2',
        content: '用户住在杭州',
        weight: 'heavy' as unknown as number
      })
    ])

    const result = await store().list({ conversationId: 'c1', personaId: null })
    expect(result.items.find((entry) => entry.id === 'm1')).toMatchObject({
      weight: 20,
      confidence: 1,
      selfRelevance: 0,
      emotionalIntensity: 0.5,
      triggers: ['咖啡'],
      sourceTurnIndex: 3
    })
    expect(
      result.items.find((entry) => entry.id === 'm2')?.weight
    ).toBeUndefined()
  })

  it('readAll 聚合全部会话并标记损坏文件', async () => {
    await writeMemory('c1', null, [
      item({ id: 'm1', domain: 'identity', subcategory: 'basic_profile' })
    ])
    await writeMemory('c2', 'builtin:coder', [item({ id: 'm2' })])
    const broken = join(dataDir, 'memories', 'c3', 'broken.json')
    await mkdir(dirname(broken), { recursive: true })
    await writeFile(broken, '{ broken', 'utf8')

    const entries = await store().readAll()

    expect(entries).toHaveLength(3)
    expect(entries.find((entry) => entry.conversationId === 'c1')?.memory.items[0])
      .toMatchObject({ domain: 'identity', subcategory: 'basic_profile' })
    expect(
      entries.find((entry) => entry.conversationId === 'c2')?.memory.personaId
    ).toBe('builtin:coder')
    expect(
      entries.find((entry) => entry.conversationId === 'c3')?.corrupted
    ).toBe(true)
  })

  it('非法会话 ID 抛出 not_found', async () => {
    await expect(
      store().list({ conversationId: '../etc', personaId: null })
    ).rejects.toMatchObject({ code: 'not_found' })
  })

  it('抽取结果写盘并推进游标', async () => {
    await writeMemory(
      'c1',
      null,
      [item({ id: 'm1', content: '用户喜欢喝咖啡' })],
      'a0'
    )

    const result = await store().applyExtraction({
      conversationId: 'c1',
      personaId: null,
      candidates: [
        { kind: 'detail', content: '用户喜欢喝咖啡' },
        { kind: 'core', content: '用户是前端工程师' }
      ],
      lastExtractedMessageId: 'a9'
    })

    expect(result.ok).toBe(true)
    const after = await store().read('c1', null)
    expect(after.memory.lastExtractedMessageId).toBe('a9')
    expect(after.memory.items.map((entry) => entry.content)).toEqual([
      '用户喜欢喝咖啡',
      '用户是前端工程师'
    ])
  })

  it('空抽取结果仍推进游标', async () => {
    const result = await store().applyExtraction({
      conversationId: 'c1',
      personaId: null,
      candidates: [],
      lastExtractedMessageId: 'a1'
    })

    expect(result.ok).toBe(true)
    expect(
      (await store().read('c1', null)).memory.lastExtractedMessageId
    ).toBe('a1')
  })

  it('记忆文件损坏时不覆盖且不推进游标', async () => {
    const file = join(dataDir, 'memories', 'c1', '__none__.json')
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, '{ broken', 'utf8')

    const result = await store().applyExtraction({
      conversationId: 'c1',
      personaId: null,
      candidates: [{ kind: 'detail', content: '用户喜欢喝咖啡' }],
      lastExtractedMessageId: 'a1'
    })

    expect(result.ok).toBe(false)
    expect(await readFile(file, 'utf8')).toBe('{ broken')
  })

  it('更新可以设置与恢复 avoid 标记且不推进 updatedAt', async () => {
    await writeMemory('c1', null, [item({ id: 'm1', updatedAt: 10 })])
    const s = store()

    const avoided = await s.update({
      conversationId: 'c1',
      personaId: null,
      item: {
        id: 'm1',
        kind: 'detail',
        content: '用户喜欢喝咖啡',
        sensitivity: 'avoid'
      }
    })
    expect(avoided.item?.sensitivity).toBe('avoid')
    expect(avoided.item?.updatedAt).toBe(10)

    const restored = await s.update({
      conversationId: 'c1',
      personaId: null,
      item: {
        id: 'm1',
        kind: 'detail',
        content: '用户喜欢喝咖啡',
        sensitivity: 'normal'
      }
    })
    expect(restored.item?.sensitivity).toBeUndefined()
  })

  it('读取时保留 avoid、整合层与显式退役等合法标记', async () => {
    await writeMemory('c1', null, [
      item({
        id: 'm1',
        sensitivity: 'avoid',
        status: 'retired'
      }),
      item({
        id: 'm2',
        content: '用户偏好简洁的工具',
        factLayer: 'consolidated',
        derivedFrom: ['m1', 'm3'],
        sensitivity: 'sometimes' as unknown as 'avoid',
        status: 'archived' as unknown as 'retired'
      })
    ])

    const result = await store().list({ conversationId: 'c1', personaId: null })
    expect(result.items.find((entry) => entry.id === 'm1')).toMatchObject({
      sensitivity: 'avoid',
      status: 'retired'
    })
    const insight = result.items.find((entry) => entry.id === 'm2')
    expect(insight).toMatchObject({
      factLayer: 'consolidated',
      derivedFrom: ['m1', 'm3']
    })
    expect(insight?.sensitivity).toBeUndefined()
    expect(insight?.status).toBeUndefined()
  })

  it('整合洞察写入核心层并推进整合游标', async () => {
    await writeMemory('c1', null, [item({ id: 'm1' })])
    const s = store()

    const result = await s.applyConsolidation({
      conversationId: 'c1',
      personaId: null,
      insights: [
        { content: '用户整体偏好简洁高效的工具', triggers: ['偏好'] }
      ],
      derivedFrom: ['m1'],
      turn: 30
    })

    expect(result.ok).toBe(true)
    const after = await s.read('c1', null)
    expect(after.memory.lastConsolidatedTurn).toBe(30)
    const insight = after.memory.items.find(
      (entry) => entry.content === '用户整体偏好简洁高效的工具'
    )
    expect(insight).toMatchObject({
      kind: 'core',
      weight: 4,
      confidence: 0.85,
      factLayer: 'consolidated',
      derivedFrom: ['m1'],
      sourceTurnIndex: 30
    })
  })

  it('与已有记忆近似的洞察被跳过但仍推进整合游标', async () => {
    await writeMemory('c1', null, [item({ id: 'm1' })])
    const s = store()

    const result = await s.applyConsolidation({
      conversationId: 'c1',
      personaId: null,
      insights: [{ content: '用户喜欢喝咖啡。' }],
      derivedFrom: ['m1'],
      turn: 60
    })

    expect(result.ok).toBe(true)
    const after = await s.read('c1', null)
    expect(after.memory.items).toHaveLength(1)
    expect(after.memory.lastConsolidatedTurn).toBe(60)
  })

  it('矛盾退役写入显式状态并刷新 updatedAt', async () => {
    await writeMemory('c1', null, [
      item({ id: 'm1', updatedAt: 5 }),
      item({ id: 'm2', content: '用户讨厌喝咖啡', updatedAt: 6 })
    ])
    const s = store()

    const result = await s.applyContradictions({
      conversationId: 'c1',
      personaId: null,
      retiredIds: ['m1']
    })

    expect(result.ok).toBe(true)
    const after = await s.read('c1', null)
    const retired = after.memory.items.find((entry) => entry.id === 'm1')
    expect(retired?.status).toBe('retired')
    expect(retired?.updatedAt).toBeGreaterThan(6)
    expect(
      after.memory.items.find((entry) => entry.id === 'm2')?.status
    ).toBeUndefined()
  })

  it('applyEpisode 追加情节、串成链表并推进游标', async () => {
    const s = store()
    await s.applyEpisode({
      conversationId: 'c1',
      personaId: null,
      episode: { summary: '第一段', emotionalIntensity: 0.3 },
      startTurn: 1,
      endTurn: 6
    })
    await s.applyEpisode({
      conversationId: 'c1',
      personaId: null,
      episode: {
        summary: '第二段',
        emotionalIntensity: 0.7,
        dominantEmotion: '开心',
        keywords: ['搬家']
      },
      startTurn: 7,
      endTurn: 12
    })

    const { memory } = await s.read('c1', null)
    expect(memory.lastEpisodeTurn).toBe(12)
    expect(memory.episodes).toHaveLength(2)
    expect(memory.episodes?.[1].prevEpisodeId).toBe(memory.episodes?.[0].id)
    expect(memory.episodes?.[1]).toMatchObject({
      summary: '第二段',
      emotionalIntensity: 0.7,
      dominantEmotion: '开心',
      keywords: ['搬家'],
      startTurn: 7,
      endTurn: 12
    })
  })

  it('applyEpisode 没有摘要时只推进游标', async () => {
    const s = store()
    await s.applyEpisode({
      conversationId: 'c1',
      personaId: null,
      episode: null,
      startTurn: 1,
      endTurn: 10
    })

    const { memory } = await s.read('c1', null)
    expect(memory.lastEpisodeTurn).toBe(10)
    expect(memory.episodes ?? []).toHaveLength(0)
  })

  it('applyEpisode 超出容量时丢弃最旧情节', async () => {
    const file = join(
      dataDir,
      'memories',
      'c1',
      `${personaKeyOf(null)}.json`
    )
    await mkdir(dirname(file), { recursive: true })
    const episodes = Array.from({ length: 100 }, (_, index) => ({
      id: `ep-${index + 1}`,
      summary: `第${index + 1}段`,
      emotionalIntensity: 0,
      startTurn: 1,
      endTurn: 1,
      createdAt: 1
    }))
    await writeFile(
      file,
      JSON.stringify({
        conversationId: 'c1',
        personaId: null,
        lastExtractedMessageId: null,
        items: [],
        episodes
      }),
      'utf8'
    )

    const s = store()
    await s.applyEpisode({
      conversationId: 'c1',
      personaId: null,
      episode: { summary: '新一段', emotionalIntensity: 0.5 },
      startTurn: 2,
      endTurn: 8
    })

    const { memory } = await s.read('c1', null)
    expect(memory.episodes).toHaveLength(100)
    expect(memory.episodes?.[0].id).toBe('ep-2')
    expect(memory.episodes?.[99].summary).toBe('新一段')
    expect(memory.episodes?.[99].prevEpisodeId).toBe('ep-100')
  })

  it('applyTriples 写入三元组，同键重复时加权并刷新时间', async () => {
    const s = store()
    await s.applyTriples({
      conversationId: 'c1',
      personaId: null,
      triples: [
        { subject: '妈妈', relation: '生日是', object: '10月16日', weight: 2 }
      ]
    })
    await s.applyTriples({
      conversationId: 'c1',
      personaId: null,
      triples: [{ subject: ' 妈妈 ', relation: '生日是', object: '10月16日' }]
    })

    const { memory } = await s.read('c1', null)
    expect(memory.triples).toHaveLength(1)
    expect(memory.triples?.[0]).toMatchObject({
      subject: '妈妈',
      relation: '生日是',
      object: '10月16日',
      weight: 2.5
    })
  })

  it('noteActiveRecall 持久化最近主动回忆轮次', async () => {
    const s = store()
    await s.noteActiveRecall({ conversationId: 'c1', personaId: null, turn: 9 })

    const { memory } = await s.read('c1', null)
    expect(memory.lastActiveRecallTurn).toBe(9)
  })

  it('applyArchiveSnapshot 删除档案里缺失的条目，保留禁用与退役条目', async () => {
    await writeMemory('c1', null, [
      item({ id: 'core-1', kind: 'core', content: '用户叫小林' }),
      item({ id: 'detail-1', content: '用户喜欢喝咖啡' }),
      item({ id: 'disabled-1', content: '用户不吃香菜', enabled: false }),
      item({ id: 'retired-1', content: '用户曾住在上海', status: 'retired' })
    ])
    const s = store()

    const result = await s.applyArchiveSnapshot({
      conversationId: 'c1',
      personaId: null,
      entries: [
        { kind: 'core', content: '用户叫小林' },
        {
          kind: 'detail',
          content: '用户养了一只猫',
          domain: 'daily',
          subcategory: 'routines',
          sensitivity: 'avoid'
        }
      ]
    })

    expect(result).toEqual({
      ok: true,
      added: 1,
      updated: 0,
      removed: 1,
      skipped: 0,
      changed: true
    })

    const { memory } = await s.read('c1', null)
    expect(memory.items.map((entry) => entry.content)).toEqual([
      '用户叫小林',
      '用户不吃香菜',
      '用户曾住在上海',
      '用户养了一只猫'
    ])
    expect(memory.items[3]).toMatchObject({
      kind: 'detail',
      source: 'manual',
      enabled: true,
      domain: 'daily',
      subcategory: 'routines',
      sensitivity: 'avoid',
      confidence: 1
    })
  })

  it('applyArchiveSnapshot 按档案把条目升级为核心记忆', async () => {
    await writeMemory('c1', null, [
      item({ id: 'detail-1', content: '用户叫小林' })
    ])
    const s = store()

    const result = await s.applyArchiveSnapshot({
      conversationId: 'c1',
      personaId: null,
      entries: [{ kind: 'core', content: '用户叫小林' }]
    })

    expect(result).toMatchObject({
      ok: true,
      added: 0,
      updated: 1,
      removed: 0,
      skipped: 0,
      changed: true
    })

    const { memory } = await s.read('c1', null)
    expect(memory.items[0].kind).toBe('core')
  })

  it('applyArchiveSnapshot 内容完全一致时不写盘', async () => {
    await writeMemory('c1', null, [
      item({ id: 'core-1', kind: 'core', content: '用户叫小林' })
    ])

    const result = await store().applyArchiveSnapshot({
      conversationId: 'c1',
      personaId: null,
      entries: [{ kind: 'core', content: '用户叫小林' }]
    })

    expect(result).toEqual({
      ok: true,
      added: 0,
      updated: 0,
      removed: 0,
      skipped: 0,
      changed: false
    })
  })

  it('applyHabits 替换旧习惯并写入日常习惯分类', async () => {
    await writeMemory('c1', null, [
      item({
        id: 'h1',
        content: '习惯观察：用户常在深夜 0–5 点发消息（9/12）。'
      }),
      item({ id: 'keep', content: '用户喜欢喝咖啡' })
    ])
    const s = store()

    const result = await s.applyHabits({
      conversationId: 'c1',
      personaId: null,
      habits: ['习惯观察：用户常在晚上 18–23 点发消息（10/12）。']
    })

    expect(result).toEqual({ ok: true, changed: true })

    const { memory } = await s.read('c1', null)
    expect(memory.items.map((entry) => entry.content)).toEqual([
      '用户喜欢喝咖啡',
      '习惯观察：用户常在晚上 18–23 点发消息（10/12）。'
    ])
    expect(memory.items[1]).toMatchObject({
      kind: 'detail',
      source: 'auto',
      enabled: true,
      domain: 'daily',
      subcategory: 'routines',
      confidence: 1,
      weight: 2.5
    })
  })

  it('applyHabits 收到空列表时保留旧习惯', async () => {
    await writeMemory('c1', null, [
      item({
        id: 'h1',
        content: '习惯观察：用户常在深夜 0–5 点发消息（9/12）。'
      })
    ])

    const result = await store().applyHabits({
      conversationId: 'c1',
      personaId: null,
      habits: []
    })

    expect(result).toEqual({ ok: true, changed: false })

    const { memory } = await store().read('c1', null)
    expect(memory.items).toHaveLength(1)
  })

  it('读取时丢弃非法的情节与三元组条目', async () => {
    const file = join(
      dataDir,
      'memories',
      'c1',
      `${personaKeyOf(null)}.json`
    )
    await mkdir(dirname(file), { recursive: true })
    await writeFile(
      file,
      JSON.stringify({
        conversationId: 'c1',
        personaId: null,
        lastExtractedMessageId: null,
        items: [],
        lastEpisodeTurn: 6,
        lastActiveRecallTurn: 3,
        episodes: [
          {
            id: 'e1',
            summary: '一段情节',
            emotionalIntensity: 0.5,
            startTurn: 1,
            endTurn: 6,
            createdAt: 1
          },
          { id: '', summary: '缺 id' },
          'junk'
        ],
        triples: [
          {
            id: 't1',
            subject: '妈妈',
            relation: '生日是',
            object: '10月16日',
            weight: 99,
            createdAt: 1,
            updatedAt: 1
          },
          { id: 't2', subject: '' }
        ]
      }),
      'utf8'
    )

    const { memory } = await store().read('c1', null)
    expect(memory.lastEpisodeTurn).toBe(6)
    expect(memory.lastActiveRecallTurn).toBe(3)
    expect(memory.episodes).toHaveLength(1)
    expect(memory.triples).toHaveLength(1)
    expect(memory.triples?.[0].weight).toBe(5)
  })
})
