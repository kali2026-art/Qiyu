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
  memoryMetaOf,
  resolveMemoryCategory,
  type MemoryDomainId,
  type MemorySubcategoryId
} from '../../shared/memory-taxonomy'
import {
  clampMemoryNumber,
  countOfKind,
  findEvictionIndex,
  fullLayerMessage,
  isValidConversationId,
  memoryContentError,
  memoryRetention,
  normalizeEmotionName,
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
import { HABIT_CONTENT_PREFIX, HABIT_MEMORY_WEIGHT } from './habits'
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
  /** 本轮真正被主动回忆起来的条目 */
  itemId?: string
}

export interface NoteRecallInput {
  conversationId: string
  personaId: string | null
  /** 本轮真正注入到上下文里的条目 */
  itemIds: string[]
}

export interface ArchiveSnapshotEntry {
  kind: MemoryKind
  content: string
  domain?: MemoryDomainId
  subcategory?: MemorySubcategoryId
  sensitivity?: 'avoid'
}

export interface ApplyArchiveSnapshotInput {
  conversationId: string
  personaId: string | null
  entries: ArchiveSnapshotEntry[]
}

export interface ApplyArchiveSnapshotResult {
  ok: boolean
  added: number
  updated: number
  removed: number
  skipped: number
  changed: boolean
}

export interface ApplyHabitsInput {
  conversationId: string
  personaId: string | null
  habits: string[]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function sameStringList(
  left: string[] | undefined,
  right: string[] | undefined
): boolean {
  const a = left ?? []
  const b = right ?? []
  if (a.length !== b.length) return false
  return a.every((value, index) => value === b[index])
}

function uniqueStringList(
  value: unknown,
  accept: (id: string) => boolean
): string[] {
  if (!Array.isArray(value)) return []
  const result: string[] = []
  const seen = new Set<string>()
  for (const entry of value) {
    if (typeof entry !== 'string' || !entry) continue
    if (!accept(entry) || seen.has(entry)) continue
    seen.add(entry)
    result.push(entry)
  }
  return result
}

function optionalMeta(raw: Record<string, unknown>): Partial<MemoryItem> {
  const weight = clampMemoryNumber(raw.weight, 0, 20)
  const confidence = clampMemoryNumber(raw.confidence, 0, 1)
  const selfRelevance = clampMemoryNumber(raw.selfRelevance, 0, 1)
  const emotionalIntensity = clampMemoryNumber(raw.emotionalIntensity, 0, 1)
  const dominantEmotion = normalizeEmotionName(raw.dominantEmotion)
  const recallCount = nonNegativeInt(raw.recallCount)
  const detailRetention = clampMemoryNumber(raw.detailRetention, 0, 100)
  const lastRecalledAt = nonNegativeInt(raw.lastRecalledAt)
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
    ...(dominantEmotion ? { dominantEmotion } : {}),
    ...(recallCount !== null ? { recallCount } : {}),
    ...(detailRetention !== undefined ? { detailRetention } : {}),
    ...(lastRecalledAt !== null ? { lastRecalledAt } : {}),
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

/** 每被想起一次，细节就回补一点；长期不用才慢慢衰减 */
const RECALL_RETENTION_GAIN = 8

function bumpRecall(item: MemoryItem, now: number): void {
  item.recallCount = (item.recallCount ?? 0) + 1
  item.detailRetention = Math.min(
    100,
    memoryRetention(item, now) + RECALL_RETENTION_GAIN
  )
  item.lastRecalledAt = now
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

      const category = resolveMemoryCategory(input.domain, input.subcategory)
      const meta = category
        ? memoryMetaOf(category.domain, category.subcategory)
        : DEFAULT_MEMORY_META
      const triggers = normalizeTriggers(input.triggers)

      const now = this.now()
      const item: MemoryItem = {
        id: this.createId(),
        kind: input.kind,
        content,
        source: 'manual',
        enabled: true,
        weight: meta.weight,
        confidence: category ? meta.confidence : 1,
        selfRelevance: meta.selfRelevance,
        recallCount: 0,
        detailRetention: 100,
        createdAt: now,
        updatedAt: now
      }
      if (category) {
        item.domain = category.domain
        item.subcategory = category.subcategory
      }
      if (triggers) item.triggers = triggers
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
        enabled: input.item.enabled ?? current.enabled
      }

      let metaChanged = false
      if (
        input.item.domain !== undefined ||
        input.item.subcategory !== undefined
      ) {
        const category = resolveMemoryCategory(
          input.item.domain !== undefined ? input.item.domain : current.domain,
          input.item.subcategory !== undefined
            ? input.item.subcategory
            : current.subcategory
        )
        const nextDomain = category?.domain ?? null
        const nextSubcategory = category?.subcategory ?? null
        metaChanged =
          nextDomain !== (current.domain ?? null) ||
          nextSubcategory !== (current.subcategory ?? null)
        if (category) {
          updated.domain = category.domain
          updated.subcategory = category.subcategory
        } else {
          delete updated.domain
          delete updated.subcategory
        }
      }

      if (input.item.triggers !== undefined) {
        const triggers = normalizeTriggers(input.item.triggers)
        metaChanged = metaChanged || !sameStringList(current.triggers, triggers)
        if (triggers) updated.triggers = triggers
        else delete updated.triggers
      }

      if (input.item.derivedFrom !== undefined) {
        const allowed = new Set(
          memory.items
            .filter((item) => item.id !== current.id)
            .map((item) => item.id)
        )
        const derivedFrom = uniqueStringList(
          input.item.derivedFrom,
          (id) => allowed.has(id)
        )
        metaChanged =
          metaChanged || !sameStringList(current.derivedFrom, derivedFrom)
        if (derivedFrom.length > 0) updated.derivedFrom = derivedFrom
        else delete updated.derivedFrom
      }

      updated.updatedAt =
        contentChanged || kindChanged || metaChanged
          ? this.now()
          : current.updatedAt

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
          recallCount: 0,
          detailRetention: 100,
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
      if (input.itemId) {
        const item = memory.items.find((entry) => entry.id === input.itemId)
        if (item) bumpRecall(item, this.now())
      }
      await this.write(memory)
      return { ok: true }
    })
  }

  /** 记录本轮真正被注入上下文、也就是「被想起」的记忆 */
  async noteRecall(input: NoteRecallInput): Promise<{ ok: boolean }> {
    if (input.itemIds.length === 0) return { ok: true }
    const file = this.fileOf(input.conversationId, input.personaId)
    return this.queue.run(file, async () => {
      const { memory, corrupted } = await this.readAt(
        file,
        input.conversationId,
        input.personaId
      )
      if (corrupted) return { ok: false }

      const ids = new Set(input.itemIds)
      const now = this.now()
      let changed = false
      for (const item of memory.items) {
        if (!ids.has(item.id)) continue
        bumpRecall(item, now)
        changed = true
      }
      if (!changed) return { ok: true }

      await this.write(memory)
      return { ok: true }
    })
  }

  /**
   * 用 Markdown 档案里的条目覆盖某个记忆文件。
   * 只处理启用且未退役的条目：档案里没有的删除，类型变化的重排，档案新增的写入。
   */
  async applyArchiveSnapshot(
    input: ApplyArchiveSnapshotInput
  ): Promise<ApplyArchiveSnapshotResult> {
    const file = this.fileOf(input.conversationId, input.personaId)
    return this.queue.run(file, async () => {
      const { memory, corrupted } = await this.readAt(
        file,
        input.conversationId,
        input.personaId
      )
      if (corrupted) {
        return {
          ok: false,
          added: 0,
          updated: 0,
          removed: 0,
          skipped: input.entries.length,
          changed: false
        }
      }

      const desired = new Map<string, ArchiveSnapshotEntry>()
      let skipped = 0
      for (const entry of input.entries) {
        const content = normalizeMemoryContent(entry.content)
        if (!content) {
          skipped += 1
          continue
        }
        desired.set(content.toLowerCase(), { ...entry, content })
      }

      const now = this.now()
      const survivors: MemoryItem[] = []
      const matched = new Set<string>()
      let updated = 0
      let removed = 0

      for (const item of memory.items) {
        if (!item.enabled || item.status === 'retired') {
          survivors.push(item)
          continue
        }
        const key = item.content.toLowerCase()
        const target = desired.get(key)
        if (!target) {
          removed += 1
          continue
        }
        matched.add(key)
        survivors.push(item)
      }

      for (const item of survivors) {
        if (!item.enabled || item.status === 'retired') continue
        const target = desired.get(item.content.toLowerCase())
        if (!target || target.kind === item.kind) continue
        if (countOfKind(survivors, target.kind) >= MEMORY_LIMITS[target.kind]) {
          skipped += 1
          continue
        }
        item.kind = target.kind
        item.updatedAt = now
        updated += 1
      }

      let added = 0
      for (const [key, target] of desired) {
        if (matched.has(key)) continue
        if (countOfKind(survivors, target.kind) >= MEMORY_LIMITS[target.kind]) {
          skipped += 1
          continue
        }
        const category = resolveMemoryCategory(target.domain, target.subcategory)
        survivors.push({
          id: this.createId(),
          kind: target.kind,
          content: target.content,
          source: 'manual',
          enabled: true,
          ...(category ?? {}),
          ...(target.sensitivity === 'avoid'
            ? { sensitivity: 'avoid' as const }
            : {}),
          weight: DEFAULT_MEMORY_META.weight,
          confidence: 1,
          selfRelevance: DEFAULT_MEMORY_META.selfRelevance,
          recallCount: 0,
          detailRetention: 100,
          createdAt: now,
          updatedAt: now
        })
        added += 1
      }

      const changed = added + updated + removed > 0
      if (changed) {
        memory.items = survivors
        await this.write(memory)
      }
      return { ok: true, added, updated, removed, skipped, changed }
    })
  }

  /** 用新检测到的习惯替换旧的「习惯观察」条目，避免重复堆积。 */
  async applyHabits(
    input: ApplyHabitsInput
  ): Promise<{ ok: boolean; changed: boolean }> {
    const file = this.fileOf(input.conversationId, input.personaId)
    return this.queue.run(file, async () => {
      const { memory, corrupted } = await this.readAt(
        file,
        input.conversationId,
        input.personaId
      )
      if (corrupted) return { ok: false, changed: false }
      if (input.habits.length === 0) return { ok: true, changed: false }

      const now = this.now()
      const previousCount = memory.items.length
      memory.items = memory.items.filter(
        (item) => !item.content.startsWith(HABIT_CONTENT_PREFIX)
      )

      let changed = memory.items.length !== previousCount
      for (const habit of input.habits) {
        const content = normalizeMemoryContent(habit)
        if (!content) continue
        if (memoryContentError('detail', content)) continue
        if (memory.items.some((item) => item.content === content)) continue
        if (countOfKind(memory.items, 'detail') >= MEMORY_LIMITS.detail) {
          const index = findEvictionIndex(memory.items, 'detail')
          if (index === -1) break
          memory.items.splice(index, 1)
        }
        memory.items.push({
          id: this.createId(),
          kind: 'detail',
          content,
          source: 'auto',
          enabled: true,
          domain: 'daily',
          subcategory: 'routines',
          weight: HABIT_MEMORY_WEIGHT,
          confidence: 1,
          selfRelevance: DEFAULT_MEMORY_META.selfRelevance,
          recallCount: 0,
          detailRetention: 100,
          createdAt: now,
          updatedAt: now
        })
        changed = true
      }

      if (changed) await this.write(memory)
      return { ok: true, changed }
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
