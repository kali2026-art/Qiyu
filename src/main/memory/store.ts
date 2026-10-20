import { randomUUID } from 'node:crypto'
import { readdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type {
  ConversationMemory,
  KnowledgeTriple,
  MemoryAddInput,
  MemoryDeleteInput,
  MemoryEpisode,
  MemoryItem,
  MemoryKind,
  MemoryListResult,
  MemoryMutationResult,
  MemoryQuery,
  MemoryUpdateInput
} from '../../shared/types'
import { MEMORY_LIMITS } from '../../shared/types'
import {
  DEFAULT_MEMORY_META,
  resolveMemoryCategory
} from '../../shared/memory-taxonomy'
import {
  clampMemoryNumber,
  countOfKind,
  findEvictionIndex,
  fullLayerMessage,
  isValidConversationId,
  memoryContentError,
  normalizeMemoryContent,
  normalizeTriggers
} from '../../shared/memory'
import { AppError } from '../errors'
import {
  atomicWriteJson,
  ensureDir,
  KeyedQueue,
  readJson
} from '../storage/fs'
import type { MemoryCandidate } from './extract'
import {
  CONSOLIDATION_INSIGHT_CONFIDENCE,
  CONSOLIDATION_INSIGHT_WEIGHT,
  type ConsolidationInsight
} from './consolidate'
import {
  EPISODE_MAX_STORED,
  EPISODE_SUMMARY_MAX_CHARS,
  type EpisodeDraft
} from './episode'
import { KG_MAX_WEIGHT, mergeTriples, type TripleDraft } from './knowledge'
import { mergeExtractedItems, rebalanceTiers } from './merge'
import { personaKeyOf } from './persona-key'
import { JACCARD_MERGE_THRESHOLD, jaccardSimilarity } from './score'

export interface MemoryStoreOptions {
  now?: () => number
  createId?: () => string
}

export interface MemoryReadResult {
  memory: ConversationMemory
  corrupted: boolean
  exists: boolean
}

export interface MemoryFileEntry {
  conversationId: string
  memory: ConversationMemory
  corrupted: boolean
}

export interface ApplyExtractionInput {
  conversationId: string
  personaId: string | null
  candidates: MemoryCandidate[]
  lastExtractedMessageId: string
  turnIndex?: number
}

export interface ApplyExtractionResult {
  ok: boolean
  memory: ConversationMemory
}

export interface ApplyConsolidationInput {
  conversationId: string
  personaId: string | null
  insights: ConsolidationInsight[]
  derivedFrom: string[]
  turn: number
}

export interface ApplyContradictionsInput {
  conversationId: string
  personaId: string | null
  retiredIds: string[]
}

export interface ApplyEpisodeInput {
  conversationId: string
  personaId: string | null
  episode: EpisodeDraft | null
  startTurn: number
  endTurn: number
}

export interface ApplyTriplesInput {
  conversationId: string
  personaId: string | null
  triples: TripleDraft[]
}

export interface NoteActiveRecallInput {
  conversationId: string
  personaId: string | null
  turn: number
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function optionalMeta(raw: Record<string, unknown>): Partial<MemoryItem> {
  const weight = clampMemoryNumber(raw.weight, 0, 20)
  const confidence = clampMemoryNumber(raw.confidence, 0, 1)
  const selfRelevance = clampMemoryNumber(raw.selfRelevance, 0, 1)
  const emotionalIntensity = clampMemoryNumber(raw.emotionalIntensity, 0, 1)
  const triggers = normalizeTriggers(raw.triggers)
  const sourceTurnIndex =
    typeof raw.sourceTurnIndex === 'number' &&
    Number.isFinite(raw.sourceTurnIndex) &&
    raw.sourceTurnIndex >= 0
      ? Math.floor(raw.sourceTurnIndex)
      : undefined
  const sensitivity = raw.sensitivity === 'avoid' ? ('avoid' as const) : undefined
  const factLayer =
    raw.factLayer === 'consolidated' ? ('consolidated' as const) : undefined
  const derivedFrom = Array.isArray(raw.derivedFrom)
    ? raw.derivedFrom.filter(
        (id): id is string => typeof id === 'string' && id !== ''
      )
    : undefined
  const status = raw.status === 'retired' ? ('retired' as const) : undefined

  return {
    ...(weight !== undefined ? { weight } : {}),
    ...(confidence !== undefined ? { confidence } : {}),
    ...(selfRelevance !== undefined ? { selfRelevance } : {}),
    ...(emotionalIntensity !== undefined ? { emotionalIntensity } : {}),
    ...(triggers ? { triggers } : {}),
    ...(sensitivity ? { sensitivity } : {}),
    ...(factLayer ? { factLayer } : {}),
    ...(derivedFrom && derivedFrom.length > 0 ? { derivedFrom } : {}),
    ...(status ? { status } : {}),
    ...(sourceTurnIndex !== undefined ? { sourceTurnIndex } : {})
  }
}

function toItem(raw: unknown): MemoryItem | null {
  if (!isRecord(raw)) return null
  const id = typeof raw.id === 'string' && raw.id ? raw.id : ''
  const content =
    typeof raw.content === 'string' ? normalizeMemoryContent(raw.content) : ''
  if (!id || !content) return null
  const kind: MemoryKind = raw.kind === 'core' ? 'core' : 'detail'
  const category = resolveMemoryCategory(raw.domain, raw.subcategory)
  return {
    id,
    kind,
    content,
    source: raw.source === 'manual' ? 'manual' : 'auto',
    enabled: raw.enabled !== false,
    ...(category ?? {}),
    ...optionalMeta(raw),
    createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : 0,
    updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : 0
  }
}

function nonNegativeInt(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : null
}

function toEpisode(raw: unknown): MemoryEpisode | null {
  if (!isRecord(raw)) return null
  const id = typeof raw.id === 'string' && raw.id ? raw.id : ''
  const summary =
    typeof raw.summary === 'string'
      ? normalizeMemoryContent(raw.summary)
      : ''
  const startTurn = nonNegativeInt(raw.startTurn)
  const endTurn = nonNegativeInt(raw.endTurn)
  if (!id || !summary || startTurn === null || endTurn === null) return null

  const episode: MemoryEpisode = {
    id,
    summary: Array.from(summary).slice(0, EPISODE_SUMMARY_MAX_CHARS).join(''),
    emotionalIntensity: clampMemoryNumber(raw.emotionalIntensity, 0, 1) ?? 0,
    startTurn,
    endTurn,
    createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : 0
  }
  if (typeof raw.dominantEmotion === 'string') {
    const emotion = normalizeMemoryContent(raw.dominantEmotion)
    if (emotion) episode.dominantEmotion = emotion
  }
  const keywords = normalizeTriggers(raw.keywords)
  if (keywords) episode.keywords = keywords
  if (typeof raw.prevEpisodeId === 'string' && raw.prevEpisodeId) {
    episode.prevEpisodeId = raw.prevEpisodeId
  }
  return episode
}

function toTriple(raw: unknown): KnowledgeTriple | null {
  if (!isRecord(raw)) return null
  const id = typeof raw.id === 'string' && raw.id ? raw.id : ''
  const subject =
    typeof raw.subject === 'string'
      ? normalizeMemoryContent(raw.subject)
      : ''
  const relation =
    typeof raw.relation === 'string'
      ? normalizeMemoryContent(raw.relation)
      : ''
  const object =
    typeof raw.object === 'string' ? normalizeMemoryContent(raw.object) : ''
  if (!id || !subject || !relation || !object) return null

  return {
    id,
    subject,
    relation,
    object,
    weight: clampMemoryNumber(raw.weight, 0, KG_MAX_WEIGHT) ?? 1,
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

  async readAll(): Promise<MemoryFileEntry[]> {
    let entries
    try {
      entries = await readdir(this.root, { withFileTypes: true })
    } catch {
      return []
    }

    const result: MemoryFileEntry[] = []

    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const conversationId = entry.name
      if (!isValidConversationId(conversationId)) continue

      let files
      try {
        files = await readdir(join(this.root, conversationId), {
          withFileTypes: true
        })
      } catch {
        continue
      }

      for (const file of files) {
        if (!file.isFile() || !file.name.endsWith('.json')) continue
        const path = join(this.root, conversationId, file.name)

        let raw: unknown
        try {
          raw = await readJson<unknown>(path)
        } catch {
          result.push({
            conversationId,
            memory: this.emptyMemory(conversationId, null),
            corrupted: true
          })
          continue
        }
        if (raw === null) continue

        const personaId =
          isRecord(raw) &&
          (typeof raw.personaId === 'string' || raw.personaId === null)
            ? (raw.personaId as string | null)
            : null
        const { memory, corrupted } = this.normalizeAt(
          raw,
          conversationId,
          personaId
        )
        result.push({ conversationId, memory, corrupted })
      }
    }

    return result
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
        weight: DEFAULT_MEMORY_META.weight,
        confidence: 1,
        selfRelevance: DEFAULT_MEMORY_META.selfRelevance,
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
      if (input.item.sensitivity === 'avoid') {
        updated.sensitivity = 'avoid'
      } else if (input.item.sensitivity === 'normal') {
        delete updated.sensitivity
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
        createId: this.createId,
        ...(input.turnIndex !== undefined ? { turnIndex: input.turnIndex } : {})
      })

      memory.items = merged.items
      memory.lastExtractedMessageId = input.lastExtractedMessageId
      await this.write(memory)
      return { ok: true, memory }
    })
  }

  async applyConsolidation(
    input: ApplyConsolidationInput
  ): Promise<{ ok: boolean }> {
    const file = this.fileOf(input.conversationId, input.personaId)
    return this.queue.run(file, async () => {
      const { memory, corrupted } = await this.readAt(
        file,
        input.conversationId,
        input.personaId
      )
      if (corrupted) return { ok: false }

      const now = this.now()
      for (const insight of input.insights) {
        const content = normalizeMemoryContent(insight.content)
        if (!content) continue
        if (memoryContentError('core', content)) continue
        const duplicate = memory.items.some(
          (item) =>
            jaccardSimilarity(item.content, content) >= JACCARD_MERGE_THRESHOLD
        )
        if (duplicate) continue

        memory.items.push({
          id: this.createId(),
          kind: 'core',
          content,
          source: 'auto',
          enabled: true,
          weight: CONSOLIDATION_INSIGHT_WEIGHT,
          confidence: CONSOLIDATION_INSIGHT_CONFIDENCE,
          selfRelevance: DEFAULT_MEMORY_META.selfRelevance,
          factLayer: 'consolidated',
          derivedFrom: [...input.derivedFrom],
          ...(insight.emotion !== undefined
            ? { emotionalIntensity: insight.emotion }
            : {}),
          ...(insight.triggers ? { triggers: insight.triggers } : {}),
          sourceTurnIndex: input.turn,
          createdAt: now,
          updatedAt: now
        })
      }

      memory.lastConsolidatedTurn = input.turn
      rebalanceTiers(memory.items, now)
      await this.write(memory)
      return { ok: true }
    })
  }

  async applyContradictions(
    input: ApplyContradictionsInput
  ): Promise<{ ok: boolean }> {
    const file = this.fileOf(input.conversationId, input.personaId)
    return this.queue.run(file, async () => {
      const { memory, corrupted } = await this.readAt(
        file,
        input.conversationId,
        input.personaId
      )
      if (corrupted) return { ok: false }
      if (input.retiredIds.length === 0) return { ok: true }

      const now = this.now()
      const retired = new Set(input.retiredIds)
      let changed = false
      for (const item of memory.items) {
        if (!retired.has(item.id) || item.status === 'retired') continue
        item.status = 'retired'
        item.updatedAt = now
        changed = true
      }
      if (changed) await this.write(memory)
      return { ok: true }
    })
  }

  async applyEpisode(input: ApplyEpisodeInput): Promise<{ ok: boolean }> {
    const file = this.fileOf(input.conversationId, input.personaId)
    return this.queue.run(file, async () => {
      const { memory, corrupted } = await this.readAt(
        file,
        input.conversationId,
        input.personaId
      )
      if (corrupted) return { ok: false }

      // 无论本段是否产出摘要都推进游标，避免同一窗口反复调用模型
      memory.lastEpisodeTurn = input.endTurn
      if (input.episode) {
        const episodes = memory.episodes ?? []
        const previous = episodes[episodes.length - 1]
        episodes.push({
          id: this.createId(),
          summary: input.episode.summary,
          emotionalIntensity: input.episode.emotionalIntensity,
          ...(input.episode.dominantEmotion
            ? { dominantEmotion: input.episode.dominantEmotion }
            : {}),
          ...(input.episode.keywords
            ? { keywords: input.episode.keywords }
            : {}),
          ...(previous ? { prevEpisodeId: previous.id } : {}),
          startTurn: input.startTurn,
          endTurn: input.endTurn,
          createdAt: this.now()
        })
        if (episodes.length > EPISODE_MAX_STORED) {
          episodes.splice(0, episodes.length - EPISODE_MAX_STORED)
        }
        memory.episodes = episodes
      }
      await this.write(memory)
      return { ok: true }
    })
  }

  async applyTriples(input: ApplyTriplesInput): Promise<{ ok: boolean }> {
    const file = this.fileOf(input.conversationId, input.personaId)
    return this.queue.run(file, async () => {
      const { memory, corrupted } = await this.readAt(
        file,
        input.conversationId,
        input.personaId
      )
      if (corrupted) return { ok: false }
      if (input.triples.length === 0) return { ok: true }

      const merged = mergeTriples({
        existing: memory.triples ?? [],
        incoming: input.triples,
        now: this.now(),
        createId: this.createId
      })
      if (merged.added === 0 && merged.bumped === 0) return { ok: true }

      memory.triples = merged.triples
      await this.write(memory)
      return { ok: true }
    })
  }

  async noteActiveRecall(
    input: NoteActiveRecallInput
  ): Promise<{ ok: boolean }> {
    const file = this.fileOf(input.conversationId, input.personaId)
    return this.queue.run(file, async () => {
      const { memory, corrupted } = await this.readAt(
        file,
        input.conversationId,
        input.personaId
      )
      if (corrupted) return { ok: false }

      memory.lastActiveRecallTurn = input.turn
      await this.write(memory)
      return { ok: true }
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
    let raw: unknown
    try {
      raw = await readJson<unknown>(file)
    } catch {
      return {
        memory: this.emptyMemory(conversationId, personaId),
        corrupted: true,
        exists: true
      }
    }
    if (raw === null) {
      return {
        memory: this.emptyMemory(conversationId, personaId),
        corrupted: false,
        exists: false
      }
    }
    return this.normalizeAt(raw, conversationId, personaId)
  }

  private emptyMemory(
    conversationId: string,
    personaId: string | null
  ): ConversationMemory {
    return {
      conversationId,
      personaId,
      lastExtractedMessageId: null,
      items: []
    }
  }

  private normalizeAt(
    raw: unknown,
    conversationId: string,
    personaId: string | null
  ): MemoryReadResult {
    if (!isRecord(raw) || !Array.isArray(raw.items)) {
      return {
        memory: this.emptyMemory(conversationId, personaId),
        corrupted: true,
        exists: true
      }
    }

    return {
      memory: {
        conversationId,
        personaId,
        lastExtractedMessageId:
          typeof raw.lastExtractedMessageId === 'string'
            ? raw.lastExtractedMessageId
            : null,
        ...(typeof raw.lastConsolidatedTurn === 'number' &&
        Number.isFinite(raw.lastConsolidatedTurn) &&
        raw.lastConsolidatedTurn >= 0
          ? { lastConsolidatedTurn: Math.floor(raw.lastConsolidatedTurn) }
          : {}),
        ...(nonNegativeInt(raw.lastEpisodeTurn) !== null
          ? { lastEpisodeTurn: nonNegativeInt(raw.lastEpisodeTurn) as number }
          : {}),
        ...(nonNegativeInt(raw.lastActiveRecallTurn) !== null
          ? {
              lastActiveRecallTurn: nonNegativeInt(
                raw.lastActiveRecallTurn
              ) as number
            }
          : {}),
        items: raw.items
          .map(toItem)
          .filter((item): item is MemoryItem => item !== null),
        ...(Array.isArray(raw.episodes)
          ? {
              episodes: raw.episodes
                .map(toEpisode)
                .filter((episode): episode is MemoryEpisode => episode !== null)
            }
          : {}),
        ...(Array.isArray(raw.triples)
          ? {
              triples: raw.triples
                .map(toTriple)
                .filter((triple): triple is KnowledgeTriple => triple !== null)
            }
          : {})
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
