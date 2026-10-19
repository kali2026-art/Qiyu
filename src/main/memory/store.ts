import { randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'
import type {
  ConversationMemory,
  MemoryAddInput,
  MemoryDeleteInput,
  MemoryItem,
  MemoryKind,
  MemoryListResult,
  MemoryMutationResult,
  MemoryQuery,
  MemoryUpdateInput
} from '../../shared/types'
import { MEMORY_LIMITS } from '../../shared/types'
import {
  countOfKind,
  findEvictionIndex,
  fullLayerMessage,
  isValidConversationId,
  memoryContentError,
  normalizeMemoryContent
} from '../../shared/memory'
import { AppError } from '../errors'
import {
  atomicWriteJson,
  ensureDir,
  KeyedQueue,
  readJson
} from '../storage/fs'
import type { MemoryCandidate } from './extract'
import { mergeExtractedItems } from './merge'
import { personaKeyOf } from './persona-key'

export interface MemoryStoreOptions {
  now?: () => number
  createId?: () => string
}

export interface MemoryReadResult {
  memory: ConversationMemory
  corrupted: boolean
  exists: boolean
}

export interface ApplyExtractionInput {
  conversationId: string
  personaId: string | null
  candidates: MemoryCandidate[]
  lastExtractedMessageId: string
}

export interface ApplyExtractionResult {
  ok: boolean
  memory: ConversationMemory
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function toItem(raw: unknown): MemoryItem | null {
  if (!isRecord(raw)) return null
  const id = typeof raw.id === 'string' && raw.id ? raw.id : ''
  const content =
    typeof raw.content === 'string' ? normalizeMemoryContent(raw.content) : ''
  if (!id || !content) return null
  const kind: MemoryKind = raw.kind === 'core' ? 'core' : 'detail'
  return {
    id,
    kind,
    content,
    source: raw.source === 'manual' ? 'manual' : 'auto',
    enabled: raw.enabled !== false,
    createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : 0,
    updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : 0
  }
}

export class MemoryStore {
  private readonly root: string
  private readonly queue = new KeyedQueue()
  private readonly now: () => number
  private readonly createId: () => string

  constructor(dataDir: string, options: MemoryStoreOptions = {}) {
    this.root = join(dataDir, 'memories')
    this.now = options.now ?? Date.now
    this.createId = options.createId ?? (() => randomUUID())
  }

  async read(
    conversationId: string,
    personaId: string | null
  ): Promise<MemoryReadResult> {
    const file = this.fileOf(conversationId, personaId)
    return this.readAt(file, conversationId, personaId)
  }

  async list(input: MemoryQuery): Promise<MemoryListResult> {
    const { memory, corrupted } = await this.read(
      input.conversationId,
      input.personaId
    )
    return {
      items: [...memory.items].sort((a, b) => b.updatedAt - a.updatedAt),
      limits: { ...MEMORY_LIMITS },
      corrupted
    }
  }

  async add(input: MemoryAddInput): Promise<MemoryMutationResult> {
    const file = this.fileOf(input.conversationId, input.personaId)
    return this.queue.run(file, async () => {
      const { memory, corrupted } = await this.readAt(
        file,
        input.conversationId,
        input.personaId
      )
      if (corrupted) {
        return { ok: false, message: '记忆文件损坏，请先清空并重建' }
      }
      const error = memoryContentError(input.kind, input.content)
      if (error) return { ok: false, message: error }

      const content = normalizeMemoryContent(input.content)
      if (countOfKind(memory.items, input.kind) >= MEMORY_LIMITS[input.kind]) {
        const index = findEvictionIndex(memory.items, input.kind)
        if (index === -1) {
          return { ok: false, message: fullLayerMessage(input.kind) }
        }
        memory.items.splice(index, 1)
      }

      const now = this.now()
      const item: MemoryItem = {
        id: this.createId(),
        kind: input.kind,
        content,
        source: 'manual',
        enabled: true,
        createdAt: now,
        updatedAt: now
      }
      memory.items.push(item)
      await this.write(memory)
      return { ok: true, item }
    })
  }

  async update(input: MemoryUpdateInput): Promise<MemoryMutationResult> {
    const file = this.fileOf(input.conversationId, input.personaId)
    return this.queue.run(file, async () => {
      const { memory, corrupted } = await this.readAt(
        file,
        input.conversationId,
        input.personaId
      )
      if (corrupted) {
        return { ok: false, message: '记忆文件损坏，请先清空并重建' }
      }

      const index = memory.items.findIndex((item) => item.id === input.item.id)
      if (index === -1) return { ok: false, message: '记忆不存在' }

      const current = memory.items[index]
      const content = normalizeMemoryContent(input.item.content)
      const error = memoryContentError(input.item.kind, content)
      if (error) return { ok: false, message: error }

      const contentChanged = content !== current.content
      const kindChanged = input.item.kind !== current.kind
      if (
        kindChanged &&
        countOfKind(memory.items, input.item.kind) >=
          MEMORY_LIMITS[input.item.kind]
      ) {
        return { ok: false, message: fullLayerMessage(input.item.kind) }
      }

      const updated: MemoryItem = {
        ...current,
        kind: input.item.kind,
        content,
        enabled: input.item.enabled ?? current.enabled,
        updatedAt:
          contentChanged || kindChanged ? this.now() : current.updatedAt
      }
      memory.items[index] = updated
      await this.write(memory)
      return { ok: true, item: updated }
    })
  }

  async remove(input: MemoryDeleteInput): Promise<{ ok: true }> {
    const file = this.fileOf(input.conversationId, input.personaId)
    return this.queue.run(file, async () => {
      const { memory, corrupted } = await this.readAt(
        file,
        input.conversationId,
        input.personaId
      )
      if (corrupted) return { ok: true as const }

      const next = memory.items.filter((item) => item.id !== input.id)
      if (next.length === memory.items.length) return { ok: true as const }
      memory.items = next
      await this.write(memory)
      return { ok: true as const }
    })
  }

  async clear(input: MemoryQuery): Promise<{ ok: true }> {
    const file = this.fileOf(input.conversationId, input.personaId)
    return this.queue.run(file, async () => {
      const { memory, corrupted, exists } = await this.readAt(
        file,
        input.conversationId,
        input.personaId
      )
      if (!exists && !corrupted) return { ok: true as const }
      memory.items = []
      await this.write(memory)
      return { ok: true as const }
    })
  }

  async applyExtraction(
    input: ApplyExtractionInput
  ): Promise<ApplyExtractionResult> {
    const file = this.fileOf(input.conversationId, input.personaId)
    return this.queue.run(file, async () => {
      const { memory, corrupted } = await this.readAt(
        file,
        input.conversationId,
        input.personaId
      )
      if (corrupted) return { ok: false, memory }

      const merged = mergeExtractedItems({
        items: memory.items,
        candidates: input.candidates,
        now: this.now(),
        createId: this.createId
      })

      memory.items = merged.items
      memory.lastExtractedMessageId = input.lastExtractedMessageId
      await this.write(memory)
      return { ok: true, memory }
    })
  }

  private fileOf(conversationId: string, personaId: string | null): string {
    if (!isValidConversationId(conversationId)) {
      throw new AppError('not_found', '会话不存在')
    }
    return join(this.root, conversationId, `${personaKeyOf(personaId)}.json`)
  }

  private async readAt(
    file: string,
    conversationId: string,
    personaId: string | null
  ): Promise<MemoryReadResult> {
    const empty: ConversationMemory = {
      conversationId,
      personaId,
      lastExtractedMessageId: null,
      items: []
    }

    let raw: unknown
    try {
      raw = await readJson<unknown>(file)
    } catch {
      return { memory: empty, corrupted: true, exists: true }
    }
    if (raw === null) return { memory: empty, corrupted: false, exists: false }
    if (!isRecord(raw) || !Array.isArray(raw.items)) {
      return { memory: empty, corrupted: true, exists: true }
    }

    return {
      memory: {
        conversationId,
        personaId,
        lastExtractedMessageId:
          typeof raw.lastExtractedMessageId === 'string'
            ? raw.lastExtractedMessageId
            : null,
        items: raw.items
          .map(toItem)
          .filter((item): item is MemoryItem => item !== null)
      },
      corrupted: false,
      exists: true
    }
  }

  private async write(memory: ConversationMemory): Promise<void> {
    const file = this.fileOf(memory.conversationId, memory.personaId)
    await ensureDir(dirname(file))
    await atomicWriteJson(file, memory)
  }
}
