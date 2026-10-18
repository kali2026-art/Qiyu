import { mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  KeyedQueue,
  atomicWriteJson,
  cleanupStaleTmp,
  readJson
} from '../../src/main/storage/fs'

let dir: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'aichat-fs-'))
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('atomicWriteJson', () => {
  it('写入后可按 JSON 读回且不残留 tmp 文件', async () => {
    const file = join(dir, 'nested', 'data.json')
    await atomicWriteJson(file, { a: 1 })
    expect(await readJson(file)).toEqual({ a: 1 })
    expect(await readdir(join(dir, 'nested'))).toEqual(['data.json'])
  })
})

describe('readJson', () => {
  it('文件不存在时返回 null', async () => {
    expect(await readJson(join(dir, 'missing.json'))).toBeNull()
  })

  it('内容损坏时抛错', async () => {
    const file = join(dir, 'broken.json')
    await writeFile(file, '{oops', 'utf8')
    await expect(readJson(file)).rejects.toThrow()
  })
})

describe('KeyedQueue', () => {
  it('同一个 key 的任务串行执行', async () => {
    const queue = new KeyedQueue()
    const order: string[] = []
    const first = queue.run('k', async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
      order.push('first')
    })
    const second = queue.run('k', async () => {
      order.push('second')
    })
    await Promise.all([first, second])
    expect(order).toEqual(['first', 'second'])
  })

  it('前一个任务失败不影响后续任务', async () => {
    const queue = new KeyedQueue()
    await expect(
      queue.run('k', async () => {
        throw new Error('boom')
      })
    ).rejects.toThrow('boom')
    await expect(queue.run('k', async () => 'ok')).resolves.toBe('ok')
  })
})

describe('cleanupStaleTmp', () => {
  it('删除超过时限的 tmp 文件，保留新文件与普通文件', async () => {
    const oldTmp = join(dir, 'a.json.tmp')
    const newTmp = join(dir, 'b.json.tmp')
    const normal = join(dir, 'c.json')
    await writeFile(oldTmp, 'x')
    await writeFile(newTmp, 'x')
    await writeFile(normal, '{}')
    const old = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000)
    await utimes(oldTmp, old, old)

    await cleanupStaleTmp(dir, 24 * 60 * 60 * 1000)

    expect((await readdir(dir)).sort()).toEqual(['b.json.tmp', 'c.json'])
  })
})
