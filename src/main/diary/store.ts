import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { DiaryEntry } from '../../shared/types'
import { DIARY_LIMITS } from '../../shared/types'
import { AppError } from '../errors'
import { personaKeyOf } from '../memory/persona-key'
import { atomicWriteJson, KeyedQueue, readJson } from '../storage/fs'

export interface DiaryStoreOptions {
  now?: () => number
  createId?: () => string
}

export interface DiaryUpdatePatch {
  title?: string
  content?: string
  mood?: string
}

interface DiaryFile {
  version: 1
  personaId: string | null
  entries: DiaryEntry[]
}

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/

/** 校验 YYYY-MM-DD 且必须是真实存在的日期。 */
export function isValidDiaryDate(date: string): boolean {
  const match = DATE_PATTERN.exec(date)
  if (!match) return false
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const parsed = new Date(Date.UTC(year, month - 1, day))
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  )
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function clip(value: unknown, max: number): string {
  if (typeof value !== 'string') return ''
  return Array.from(value.trim()).slice(0, max).join('')
}

function toKeywords(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const seen = new Set<string>()
  const result: string[] = []
  for (const item of raw) {
    const keyword = clip(item, DIARY_LIMITS.keyword)
    if (!keyword || seen.has(keyword)) continue
    seen.add(keyword)
    result.push(keyword)
    if (result.length >= DIARY_LIMITS.keywords) break
  }
  return result.length > 0 ? result : undefined
}

function toIdList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const result: string[] = []
  for (const item of raw) {
    if (typeof item !== 'string' || !item || result.includes(item)) continue
    result.push(item)
  }
  return result
}

function nonNegativeInt(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : 0
}

function toEntry(raw: unknown): DiaryEntry | null {
  if (!isRecord(raw)) return null
  const id = typeof raw.id === 'string' && raw.id ? raw.id : ''
  const date = typeof raw.date === 'string' ? raw.date : ''
  const title = clip(raw.title, DIARY_LIMITS.title)
  const content = clip(raw.content, DIARY_LIMITS.content)
  if (!id || !isValidDiaryDate(date) || !title || !content) return null

  const entry: DiaryEntry = {
    id,
    personaId: typeof raw.personaId === 'string' ? raw.personaId : null,
    date,
    title,
    content,
    conversationIds: toIdList(raw.conversationIds),
    messageCount: nonNegativeInt(raw.messageCount),
    lastMessageAt: nonNegativeInt(raw.lastMessageAt),
    createdAt: nonNegativeInt(raw.createdAt),
    updatedAt: nonNegativeInt(raw.updatedAt)
  }
  const mood = clip(raw.mood, DIARY_LIMITS.mood)
  if (mood) entry.mood = mood
  const keywords = toKeywords(raw.keywords)
  if (keywords) entry.keywords = keywords
  if (raw.edited === true) entry.edited = true
  return entry
}

export class DiaryStore {
  private readonly root: string
  private readonly queue = new KeyedQueue()
  private readonly now: () => number
  private readonly createId: () => string

  constructor(dataDir: string, options: DiaryStoreOptions = {}) {
    this.root = join(dataDir, 'diaries')
    this.now = options.now ?? Date.now
    this.createId = options.createId ?? (() => randomUUID())
  }

  /** 读取某人格的全部日记，按日期倒序。文件损坏时按空列表处理。 */
  async list(personaId: string | null): Promise<DiaryEntry[]> {
    const file = this.fileOf(personaId)
    return this.queue.run(file, async () => {
      const entries = await this.readAt(file, personaId)
      return this.normalize(entries, personaId)
    })
  }

  /** 以日期为键写入日记：同日已有条目时保留原 id 与创建时间。 */
  async upsert(entry: DiaryEntry): Promise<DiaryEntry> {
    if (!isValidDiaryDate(entry.date)) {
      throw new AppError('server', '日记日期无效')
    }
    const file = this.fileOf(entry.personaId)
    return this.queue.run(file, async () => {
      const entries = this.normalize(
        await this.readAt(file, entry.personaId),
        entry.personaId
      )
      const index = entries.findIndex((item) => item.date === entry.date)
      const now = this.now()
      const next: DiaryEntry = {
        ...entry,
        title: clip(entry.title, DIARY_LIMITS.title),
        content: clip(entry.content, DIARY_LIMITS.content),
        ...(index === -1
          ? {
              id: entry.id || this.createId(),
              createdAt: entry.createdAt || now,
              updatedAt: entry.updatedAt || now
            }
          : {
              id: entries[index].id,
              createdAt: entries[index].createdAt,
              updatedAt: entry.updatedAt || now
            })
      }
      if (index === -1) {
        entries.push(next)
      } else {
        entries[index] = next
      }
      await this.write(file, entry.personaId, this.normalize(entries, entry.personaId))
      return next
    })
  }

  /** 手动编辑：标记 edited，自动生成不会再覆盖。 */
  async update(
    personaId: string | null,
    date: string,
    patch: DiaryUpdatePatch
  ): Promise<DiaryEntry> {
    const file = this.fileOf(personaId)
    return this.queue.run(file, async () => {
      const entries = this.normalize(await this.readAt(file, personaId), personaId)
      const index = entries.findIndex((item) => item.date === date)
      if (index === -1) throw new AppError('not_found', '日记不存在')

      const current = entries[index]
      const next: DiaryEntry = {
        ...current,
        title:
          patch.title === undefined
            ? current.title
            : clip(patch.title, DIARY_LIMITS.title) || current.title,
        content:
          patch.content === undefined
            ? current.content
            : clip(patch.content, DIARY_LIMITS.content) || current.content,
        edited: true,
        updatedAt: this.now()
      }
      if (patch.mood !== undefined) {
        const mood = clip(patch.mood, DIARY_LIMITS.mood)
        if (mood) {
          next.mood = mood
        } else {
          delete next.mood
        }
      }
      entries[index] = next
      await this.write(file, personaId, entries)
      return next
    })
  }

  async remove(personaId: string | null, date: string): Promise<void> {
    const file = this.fileOf(personaId)
    await this.queue.run(file, async () => {
      const entries = this.normalize(await this.readAt(file, personaId), personaId)
      const next = entries.filter((item) => item.date !== date)
      if (next.length === entries.length) return
      await this.write(file, personaId, next)
    })
  }

  private fileOf(personaId: string | null): string {
    return join(this.root, `${personaKeyOf(personaId)}.json`)
  }

  private async readAt(
    file: string,
    personaId: string | null
  ): Promise<DiaryEntry[]> {
    let raw: unknown
    try {
      raw = await readJson<unknown>(file)
    } catch (error) {
      console.error('[diary] 日记文件损坏，按空列表处理', file, error)
      return []
    }
    if (raw === null) return []
    if (!isRecord(raw) || !Array.isArray(raw.entries)) {
      console.error('[diary] 日记文件结构异常，按空列表处理', file)
      return []
    }
    return raw.entries.map(toEntry).filter((item): item is DiaryEntry => item !== null)
  }

  /** 归一化：补全人格归属，同日只保留最新一条，按日期倒序。 */
  private normalize(entries: DiaryEntry[], personaId: string | null): DiaryEntry[] {
    const byDate = new Map<string, DiaryEntry>()
    for (const entry of entries) {
      const candidate: DiaryEntry = { ...entry, personaId }
      const existing = byDate.get(candidate.date)
      if (!existing || candidate.updatedAt >= existing.updatedAt) {
        byDate.set(candidate.date, candidate)
      }
    }
    return [...byDate.values()].sort((a, b) => b.date.localeCompare(a.date))
  }

  private async write(
    file: string,
    personaId: string | null,
    entries: DiaryEntry[]
  ): Promise<void> {
    const data: DiaryFile = { version: 1, personaId, entries }
    await atomicWriteJson(file, data)
  }
}
