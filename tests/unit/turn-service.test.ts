import { describe, expect, it, vi } from 'vitest'
import { TurnService, type TurnServiceDeps } from '../../src/main/chat/turn'
import { AppError } from '../../src/main/errors'
import type { Conversation } from '../../src/shared/types'

function fixture() {
  const conversation: Conversation = { id: 'c1', title: 'test', profileId: 'p1', personaId: null, createdAt: 1, updatedAt: 1, messages: [] }
  const get = vi.fn(async () => structuredClone(conversation))
  const mutate = vi.fn(async (_id: string, fn: (draft: Conversation) => void) => {
    fn(conversation)
    return structuredClone(conversation)
  })
  const stream = vi.fn(async () => 'reply')
  const emit = vi.fn()
  const read = vi.fn(async () => ({ memory: { items: [] } }))
  const deps = {
    repo: { get, mutate },
    configStore: { getProfileSecret: () => ({ id: 'p1' }), getPersona: () => null },
    stickerService: { list: () => [] },
    memoryStore: { read },
    diaryService: { recentBlock: async () => null },
    chatService: { stream }, imagesRoot: '.', emit
  } as unknown as TurnServiceDeps
  return { service: new TurnService(deps), get, mutate, stream, emit, read, conversation }
}

describe('TurnService lifecycle', () => {
  it('reserves the slot before reading a conversation and releases it on setup failure', async () => {
    const f = fixture()
    let reject!: (error: Error) => void
    f.get.mockImplementationOnce(() => new Promise((_, fail) => { reject = fail }))
    const first = f.service.start({ conversationId: 'c1', content: 'hello' })
    expect(f.service.isBusy()).toBe(true)
    await expect(f.service.start({ conversationId: 'c2', content: 'hello' })).rejects.toThrow('请先停止')
    reject(new Error('read failed'))
    await expect(first).rejects.toThrow('read failed')
    expect(f.service.isBusy()).toBe(false)
    const next = await f.service.start({ conversationId: 'c1', content: 'retry' })
    expect((await next.result).status).toBe('done')
  })

  it('reports persistence failures without emitting success or losing the reply', async () => {
    const f = fixture()
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const mutate = f.mutate.getMockImplementation()!
    f.mutate.mockImplementationOnce(mutate).mockRejectedValue(new Error('ENOSPC'))
    try {
      const { result } = await f.service.start({ conversationId: 'c1', content: 'hello' })
      expect(await result).toMatchObject({ status: 'error', content: 'reply', error: { code: 'server' } })
      expect(f.emit.mock.calls.some(([channel]) => channel === 'chat:done')).toBe(false)
      expect(f.emit).toHaveBeenCalledWith('chat:error', expect.objectContaining({ message: expect.stringContaining('保存'), content: 'reply' }))
      expect(f.service.isBusy()).toBe(false)
    } finally { log.mockRestore() }
  })

  it('finishes a persisted placeholder when context preparation fails', async () => {
    const f = fixture()
    f.read.mockRejectedValue(new Error('memory unavailable'))
    const { result } = await f.service.start({ conversationId: 'c1', content: 'hello' })
    expect((await result).status).toBe('error')
    expect(f.conversation.messages.at(-1)?.status).toBe('error')
    expect(f.stream).not.toHaveBeenCalled()
    expect(f.service.isBusy()).toBe(false)
  })

  it('allows completion when the conversation was explicitly deleted', async () => {
    const f = fixture()
    f.mutate.mockImplementationOnce(f.mutate.getMockImplementation()!).mockRejectedValue(new AppError('not_found', '会话不存在'))
    const { result } = await f.service.start({ conversationId: 'c1', content: 'hello' })
    expect((await result).status).toBe('done')
  })

  it('honors cancellation while the initial read is pending', async () => {
    const f = fixture()
    let resolve!: (value: Conversation) => void
    f.get.mockImplementationOnce(() => new Promise(done => { resolve = done }))
    const task = f.service.start({ conversationId: 'c1', content: 'hello' })
    f.service.abort('c1')
    resolve(f.conversation)
    await expect(task).rejects.toMatchObject({ name: 'AbortError' })
    expect(f.mutate).not.toHaveBeenCalled()
    expect(f.service.isBusy()).toBe(false)
  })
})
