import type {
  MemoryAddInput,
  MemoryDeleteInput,
  MemoryListResult,
  MemoryMutationResult,
  MemoryQuery,
  MemoryUpdateInput
} from '../../shared/types'
import type { MemoryStore } from './store'

export interface MemoryHandlers {
  list: (input: MemoryQuery) => Promise<MemoryListResult>
  add: (input: MemoryAddInput) => Promise<MemoryMutationResult>
  update: (input: MemoryUpdateInput) => Promise<MemoryMutationResult>
  remove: (input: MemoryDeleteInput) => Promise<{ ok: true }>
  clear: (input: MemoryQuery) => Promise<{ ok: true }>
}

export function createMemoryHandlers(
  store: Pick<MemoryStore, 'list' | 'add' | 'update' | 'remove' | 'clear'>,
  onUpdated?: (scope: MemoryQuery) => void
): MemoryHandlers {
  async function mutate<T extends { ok: boolean }>(
    input: MemoryQuery,
    task: () => Promise<T>
  ): Promise<T> {
    const result = await task()
    if (result.ok) onUpdated?.({ conversationId: input.conversationId, personaId: input.personaId })
    return result
  }

  return {
    list: (input) => store.list(input),
    add: (input) => mutate(input, () => store.add(input)),
    update: (input) => mutate(input, () => store.update(input)),
    remove: (input) => mutate(input, () => store.remove(input)),
    clear: (input) => mutate(input, () => store.clear(input))
  }
}
