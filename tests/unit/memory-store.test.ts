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
})
