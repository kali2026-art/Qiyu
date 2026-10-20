import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DiaryStore, isValidDiaryDate } from '../../src/main/diary/store'
import { personaKeyOf } from '../../src/main/memory/persona-key'
import type { DiaryEntry } from '../../src/shared/types'

let dataDir = ''
let clock = 0
let seq = 0

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'diary-store-'))
  clock = 1_000
  seq = 0
})

afterEach(async () => {
  await rm(dataDir, { recursive: true, force: true })
})

function store(): DiaryStore {
  return new DiaryStore(dataDir, {
    now: () => clock++,
    createId: () => `id-${++seq}`
  })
}

function entry(overrides: Partial<DiaryEntry> = {}): DiaryEntry {
  return {
    id: 'd1',
    personaId: null,
    date: '2026-10-20',
    title: '平静的一天',
    content: '今天聊了很多。',
    conversationIds: ['c1'],
    messageCount: 4,
    lastMessageAt: 100,
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  }
}

function fileOf(personaId: string | null): string {
  return join(dataDir, 'diaries', `${personaKeyOf(personaId)}.json`)
}

describe('isValidDiaryDate', () => {
  it('接受真实存在的日期', () => {
    expect(isValidDiaryDate('2026-10-20')).toBe(true)
    expect(isValidDiaryDate('2024-02-29')).toBe(true)
  })

  it('拒绝格式错误与不存在的日期', () => {
    expect(isValidDiaryDate('2026-2-1')).toBe(false)
    expect(isValidDiaryDate('2026-13-01')).toBe(false)
    expect(isValidDiaryDate('2026-02-30')).toBe(false)
    expect(isValidDiaryDate('2025-02-29')).toBe(false)
  })
})

describe('DiaryStore', () => {
  it('文件不存在时返回空列表', async () => {
    expect(await store().list(null)).toEqual([])
    await expect(readFile(fileOf(null))).rejects.toThrow()
  })

  it('按日期倒序返回，并按人格分文件保存', async () => {
    const s = store()
    await s.upsert(entry({ id: 'a', date: '2026-10-18' }))
    await s.upsert(entry({ id: 'b', date: '2026-10-20' }))
    await s.upsert(entry({ id: 'c', date: '2026-10-19' }))

    expect((await s.list(null)).map((item) => item.date)).toEqual([
      '2026-10-20',
      '2026-10-19',
      '2026-10-18'
    ])
    expect(await s.list('builtin:coder')).toEqual([])

    const raw = JSON.parse(await readFile(fileOf(null), 'utf8'))
    expect(raw).toMatchObject({ version: 1, personaId: null })
    expect(raw.entries).toHaveLength(3)
  })

  it('同日 upsert 保留原 id 与创建时间，只更新内容', async () => {
    const s = store()
    const first = await s.upsert(entry({ id: 'keep', createdAt: 10 }))
    expect(first.id).toBe('keep')

    const second = await s.upsert(
      entry({
        id: 'another',
        title: '新的标题',
        content: '新的正文',
        createdAt: 99
      })
    )

    expect(second).toMatchObject({
      id: first.id,
      createdAt: 10,
      title: '新的标题',
      content: '新的正文'
    })
    expect(await s.list(null)).toHaveLength(1)
  })

  it('缺少 id 或创建时间时自动补全', async () => {
    const result = await store().upsert(
      entry({ id: '', createdAt: 0, updatedAt: 0 })
    )

    expect(result.id).toBe('id-1')
    expect(result.createdAt).toBe(1_000)
    expect(result.updatedAt).toBe(1_000)
  })

  it('拒绝非法日期', async () => {
    await expect(
      store().upsert(entry({ date: '2026-02-30' }))
    ).rejects.toMatchObject({ code: 'server', message: '日记日期无效' })
  })

  it('读取时丢弃非法条目并按同日保留最新', async () => {
    const file = fileOf(null)
    await mkdir(dirname(file), { recursive: true })
    await writeFile(
      file,
      JSON.stringify({
        version: 1,
        personaId: null,
        entries: [
          entry({ id: 'old', date: '2026-10-19', updatedAt: 1 }),
          entry({ id: 'new', date: '2026-10-19', updatedAt: 5, content: '较新的正文' }),
          { id: '', date: '2026-10-20', title: '缺 id', content: '正文' },
          { id: 'bad-date', date: '2026-02-30', title: '标题', content: '正文' },
          { id: 'empty', date: '2026-10-18', title: ' ', content: '正文' },
          'junk'
        ]
      }),
      'utf8'
    )

    const entries = await store().list(null)
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ id: 'new', content: '较新的正文' })
  })

  it('文件损坏时按空列表处理', async () => {
    const file = fileOf(null)
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, '{ broken', 'utf8')

    expect(await store().list(null)).toEqual([])
  })

  it('手动编辑标记 edited 并刷新 updatedAt', async () => {
    const s = store()
    await s.upsert(entry({ updatedAt: 5 }))

    const edited = await s.update(null, '2026-10-20', {
      title: '手改标题',
      content: '手改正文',
      mood: '轻松'
    })

    expect(edited).toMatchObject({
      title: '手改标题',
      content: '手改正文',
      mood: '轻松',
      edited: true
    })
    expect(edited.updatedAt).toBe(1_001)
    expect((await s.list(null))[0].edited).toBe(true)
  })

  it('编辑时传入空心情会移除心情字段', async () => {
    const s = store()
    await s.upsert(entry({ mood: '开心' }))

    const edited = await s.update(null, '2026-10-20', { mood: '  ' })

    expect(edited.mood).toBeUndefined()
  })

  it('编辑不存在的日记抛出 not_found', async () => {
    await expect(
      store().update(null, '2026-10-20', { title: '标题' })
    ).rejects.toMatchObject({ code: 'not_found', message: '日记不存在' })
  })

  it('删除只移除目标日期', async () => {
    const s = store()
    await s.upsert(entry({ date: '2026-10-19' }))
    await s.upsert(entry({ date: '2026-10-20' }))

    await s.remove(null, '2026-10-19')

    expect((await s.list(null)).map((item) => item.date)).toEqual(['2026-10-20'])
  })

  it('删除不存在的日期不写盘', async () => {
    const s = store()
    await s.upsert(entry({ date: '2026-10-20' }))
    const before = await readFile(fileOf(null), 'utf8')

    await s.remove(null, '2026-10-19')

    expect(await readFile(fileOf(null), 'utf8')).toBe(before)
  })
})
