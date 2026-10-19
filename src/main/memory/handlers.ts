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
  store: Pick<MemoryStore, 'list' | 'add' | 'update' | 'remove' | 'clear'>
): MemoryHandlers {
  return {
    list: (input) => store.list(input),
    add: (input) => store.add(input),
    update: (input) => store.update(input),
    remove: (input) => store.remove(input),
    clear: (input) => store.clear(input)
  }
}
