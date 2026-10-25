import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QqSessionStore } from '../../src/main/qq/sessions'
import type { ConversationRepo } from '../../src/main/storage/conversations'

let dir: string
let existing: Set<string>
let repo: ConversationRepo
let created: number

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'aichat-qq-sessions-'))
  existing = new Set()
  created = 0
  repo = {
    get: vi.fn(async (id: string) => {
      if (!existing.has(id)) throw new Error('conversation not found')
      return { id }
    })
  } as unknown as ConversationRepo
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

function factory(): Promise<string> {
  created += 1
  const id = `conv-${created}`
  existing.add(id)
  return Promise.resolve(id)
}

describe('QqSessionStore', () => {
  it('首次访问创建本地会话并落盘', async () => {
    const store = new QqSessionStore(dir, repo)

    const id = await store.ensure('private:20002', factory)

    expect(id).toBe('conv-1')
    expect(await store.snapshot()).toEqual({ 'private:20002': 'conv-1' })
    const raw = JSON.parse(await readFile(join(dir, 'qq-sessions.json'), 'utf8'))
    expect(raw.sessions['private:20002']).toBe('conv-1')
  })

  it('同一 QQ 会话复用已有本地会话', async () => {
    const store = new QqSessionStore(dir, repo)

    await store.ensure('group:30003', factory)
    const again = await store.ensure('group:30003', factory)

    expect(again).toBe('conv-1')
    expect(created).toBe(1)
  })

  it('本地会话被删除后自动重建映射', async () => {
    const store = new QqSessionStore(dir, repo)
    await store.ensure('private:20002', factory)

    existing.delete('conv-1')
    const rebuilt = await store.ensure('private:20002', factory)

    expect(rebuilt).toBe('conv-2')
    expect(await store.snapshot()).toEqual({ 'private:20002': 'conv-2' })
  })
})
