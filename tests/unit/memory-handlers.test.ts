import { describe, expect, it, vi } from 'vitest'
import { createMemoryHandlers } from '../../src/main/memory/handlers'
import type {
  MemoryListResult,
  MemoryMutationResult
} from '../../src/shared/types'

const listResult: MemoryListResult = {
  items: [],
  limits: { core: 60, detail: 300 },
  corrupted: false
}
const mutation: MemoryMutationResult = { ok: true }

function createStore() {
  return {
    list: vi.fn(async () => listResult),
    add: vi.fn(async () => mutation),
    update: vi.fn(async () => mutation),
    remove: vi.fn(async () => ({ ok: true as const })),
    clear: vi.fn(async () => ({ ok: true as const }))
  }
}

describe('createMemoryHandlers', () => {
  it('写入成功后通知对应会话，人为校验失败不通知', async () => {
    const store = createStore()
    const onUpdated = vi.fn()
    const handlers = createMemoryHandlers(store, onUpdated)
    const scope = { conversationId: 'c1', personaId: 'p1' }
    await handlers.add({ ...scope, kind: 'detail', content: '喜欢咖啡' })
    await handlers.update({ ...scope, item: { id: 'm1', kind: 'detail', content: '喜欢茶' } })
    await handlers.remove({ ...scope, id: 'm1' })
    await handlers.clear(scope)
    expect(onUpdated).toHaveBeenCalledTimes(4)
    expect(onUpdated).toHaveBeenLastCalledWith(scope)
    store.add.mockResolvedValueOnce({ ok: false, message: '记忆已满' })
    await handlers.add({ ...scope, kind: 'detail', content: '新记忆' })
    expect(onUpdated).toHaveBeenCalledTimes(4)
  })

  it('把参数原样透传给 store', async () => {
    const store = createStore()
    const handlers = createMemoryHandlers(store)

    await handlers.list({ conversationId: 'c1', personaId: 'builtin:coder' })
    await handlers.add({
      conversationId: 'c1',
      personaId: null,
      kind: 'detail',
      content: '用户喜欢喝咖啡'
    })
    await handlers.update({
      conversationId: 'c1',
      personaId: null,
      item: { id: 'm1', kind: 'core', content: '新内容' }
    })
    await handlers.remove({ conversationId: 'c1', personaId: null, id: 'm1' })
    await handlers.clear({ conversationId: 'c1', personaId: null })

    expect(store.list).toHaveBeenCalledWith({
      conversationId: 'c1',
      personaId: 'builtin:coder'
    })
    expect(store.add).toHaveBeenCalledWith({
      conversationId: 'c1',
      personaId: null,
      kind: 'detail',
      content: '用户喜欢喝咖啡'
    })
    expect(store.update).toHaveBeenCalledWith({
      conversationId: 'c1',
      personaId: null,
      item: { id: 'm1', kind: 'core', content: '新内容' }
    })
    expect(store.remove).toHaveBeenCalledWith({
      conversationId: 'c1',
      personaId: null,
      id: 'm1'
    })
    expect(store.clear).toHaveBeenCalledWith({
      conversationId: 'c1',
      personaId: null
    })
  })
})
