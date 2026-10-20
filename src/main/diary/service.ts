import { randomUUID } from 'node:crypto'
import type {
  Conversation,
  DiaryEntry,
  DiaryGenerateResult,
  DiaryListResult,
  DiaryUpdateInput
} from '../../shared/types'
import type { ChatService } from '../chat/service'
import { AppError } from '../errors'
import { personaKeyOf } from '../memory/persona-key'
import type { ConfigStore } from '../storage/config'
import type { ConversationRepo } from '../storage/conversations'
import {
  buildDiaryDigest,
  collectDayMessages,
  localDateKey,
  meetsDiaryThreshold,
  type DiaryMessage
} from './digest'
import { buildDiaryBlock } from './inject'
import { buildDiaryMessages, parseDiaryOutput } from './prompt'
import { isValidDiaryDate, type DiaryStore } from './store'

const DAY_MS = 24 * 60 * 60 * 1000
/** 启动补写时回看的天数。 */
export const DIARY_BACKFILL_DAYS = 7
/** 每个人格一次补写的最大篇数。 */
export const DIARY_BACKFILL_MAX_PER_PERSONA = 3
/** 一次补写的全局最大篇数。 */
export const DIARY_BACKFILL_MAX_TOTAL = 10
/** 当天只有到这个点之后，启动时才补写当天日记。 */
export const DIARY_TODAY_HOUR = 20

export interface DiaryServiceDeps {
  store: DiaryStore
  repo: Pick<ConversationRepo, 'list' | 'get'>
  configStore: Pick<ConfigStore, 'getPersona' | 'getProfileSecret' | 'getConfig'>
  chatService: Pick<ChatService, 'complete'>
  onUpdated?: (personaId: string | null) => void
  onError?: (error: unknown) => void
  now?: () => number
}

function formatDateTitle(date: string): string {
  const [year, month, day] = date.split('-').map(Number)
  return `${year}年${month}月${day}日`
}

function uniqueConversationIds(messages: DiaryMessage[]): string[] {
  const result: string[] = []
  for (const message of messages) {
    if (!result.includes(message.conversationId)) {
      result.push(message.conversationId)
    }
  }
  return result
}

export class DiaryService {
  private readonly running = new Set<string>()

  constructor(private readonly deps: DiaryServiceDeps) {}

  private get now(): number {
    return (this.deps.now ?? Date.now)()
  }

  async list(personaId: string | null): Promise<DiaryListResult> {
    return { personaId, entries: await this.deps.store.list(personaId) }
  }

  /** 读取某人格最近的日记注入块，读取失败不影响对话。 */
  async recentBlock(personaId: string | null): Promise<string | null> {
    try {
      const entries = await this.deps.store.list(personaId)
      return buildDiaryBlock(entries, this.now)
    } catch (error) {
      this.deps.onError?.(error)
      return null
    }
  }

  /** 生成某天的日记；没有足够对话时返回 null。 */
  async generate(
    personaId: string | null,
    date: string
  ): Promise<DiaryGenerateResult | null> {
    if (!isValidDiaryDate(date)) throw new AppError('server', '日记日期无效')

    const key = `${personaKeyOf(personaId)}:${date}`
    if (this.running.has(key)) throw new AppError('server', '正在生成中')
    this.running.add(key)
    try {
      return await this.doGenerate(personaId, date)
    } finally {
      this.running.delete(key)
    }
  }

  async update(input: DiaryUpdateInput): Promise<DiaryEntry> {
    if (!isValidDiaryDate(input.date)) throw new AppError('server', '日记日期无效')
    const entry = await this.deps.store.update(input.personaId, input.date, {
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.content !== undefined ? { content: input.content } : {}),
      ...(input.mood !== undefined ? { mood: input.mood } : {})
    })
    this.deps.onUpdated?.(input.personaId)
    return entry
  }

  async delete(personaId: string | null, date: string): Promise<void> {
    await this.deps.store.remove(personaId, date)
    this.deps.onUpdated?.(personaId)
  }

  /** 启动补写：回看最近若干天，补齐缺失或新增了对话的日记。 */
  async backfill(): Promise<{ generated: number; failed: number }> {
    const now = this.now
    const today = localDateKey(now)
    const since = localDateKey(now - (DIARY_BACKFILL_DAYS - 1) * DAY_MS)
    const allowToday = new Date(now).getHours() >= DIARY_TODAY_HOUR

    const conversations = await this.loadAllConversations()
    const byPersona = new Map<string, Conversation[]>()
    for (const conversation of conversations) {
      const key = personaKeyOf(conversation.personaId)
      const list = byPersona.get(key) ?? []
      list.push(conversation)
      byPersona.set(key, list)
    }

    const targets: Array<{ personaId: string | null; date: string }> = []
    for (const list of byPersona.values()) {
      const personaId = list[0].personaId
      const existing = new Map(
        (await this.deps.store.list(personaId)).map((entry) => [entry.date, entry])
      )
      const dates: string[] = []

      for (let offset = 0; offset < DIARY_BACKFILL_DAYS; offset += 1) {
        const date = localDateKey(now - offset * DAY_MS)
        if (date < since) continue
        if (date === today && !allowToday) continue
        const messages = collectDayMessages(list, personaId, date)
        if (!meetsDiaryThreshold(messages)) continue

        const entry = existing.get(date)
        if (entry?.edited) continue
        const latestAt = messages[messages.length - 1].createdAt
        if (entry && latestAt <= entry.lastMessageAt) continue
        dates.push(date)
      }

      dates
        .sort((a, b) => a.localeCompare(b))
        .slice(0, DIARY_BACKFILL_MAX_PER_PERSONA)
        .forEach((date) => targets.push({ personaId, date }))
    }

    targets.sort((a, b) => a.date.localeCompare(b.date))
    let generated = 0
    let failed = 0

    for (const target of targets.slice(0, DIARY_BACKFILL_MAX_TOTAL)) {
      try {
        const result = await this.generate(target.personaId, target.date)
        if (result) generated += 1
      } catch (error) {
        if (error instanceof AppError && error.message === '正在生成中') continue
        failed += 1
        this.deps.onError?.(error)
      }
    }

    return { generated, failed }
  }

  private async doGenerate(
    personaId: string | null,
    date: string
  ): Promise<DiaryGenerateResult | null> {
    const existing = (await this.deps.store.list(personaId)).find(
      (entry) => entry.date === date
    )
    if (existing?.edited) return { entry: existing, created: false }

    const conversations = await this.loadPersonaConversations(personaId)
    const messages = collectDayMessages(conversations, personaId, date)
    if (!meetsDiaryThreshold(messages)) return null

    const profile = this.resolveProfile(personaId, conversations)
    const digest = buildDiaryDigest(messages)
    const persona = this.deps.configStore.getPersona(personaId)
    const raw = await this.deps.chatService.complete({
      profile,
      messages: buildDiaryMessages({ persona, date, digest }),
      temperature: 0.7,
      maxTokens: 800
    })
    const parsed = parseDiaryOutput(raw)

    const now = this.now
    const entry: DiaryEntry = {
      id: existing?.id ?? '',
      personaId,
      date,
      title: parsed.title || formatDateTitle(date),
      content: parsed.content,
      ...(parsed.mood ? { mood: parsed.mood } : {}),
      ...(parsed.keywords ? { keywords: parsed.keywords } : {}),
      conversationIds: uniqueConversationIds(messages),
      messageCount: messages.length,
      lastMessageAt: messages[messages.length - 1].createdAt,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now
    }

    const stored = await this.deps.store.upsert({
      ...entry,
      id: entry.id || randomUUID()
    })
    this.deps.onUpdated?.(personaId)
    return { entry: stored, created: !existing }
  }

  private resolveProfile(
    personaId: string | null,
    conversations: Conversation[]
  ) {
    const config = this.deps.configStore.getConfig()
    const recent = conversations.find((conversation) =>
      config.profiles.some((profile) => profile.id === conversation.profileId)
    )
    const profileId =
      recent?.profileId ?? config.activeProfileId ?? config.profiles[0]?.id ?? null
    if (!profileId) throw new AppError('not_found', '请先配置模型')

    const profile = this.deps.configStore.getProfileSecret(profileId)
    if (!profile) throw new AppError('not_found', '请先配置模型')
    return profile
  }

  private async loadAllConversations(): Promise<Conversation[]> {
    const summaries = await this.deps.repo.list()
    const result: Conversation[] = []
    for (const summary of summaries) {
      try {
        result.push(await this.deps.repo.get(summary.id))
      } catch {
        // 单个会话损坏时跳过，不影响其余日记
      }
    }
    return result
  }

  private async loadPersonaConversations(
    personaId: string | null
  ): Promise<Conversation[]> {
    const all = await this.loadAllConversations()
    return all.filter((conversation) => conversation.personaId === personaId)
  }
}
