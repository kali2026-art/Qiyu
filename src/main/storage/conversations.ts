import { AppError } from '../errors'
import { randomUUID } from 'node:crypto'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import type {
  Conversation,
  ConversationSummary,
  WallpaperSelection
} from '../../shared/types'
import {
  KeyedQueue,
  atomicWriteJson,
  ensureDir,
  readJson,
  removeIfExists
} from './fs'

const SAFE_ID = /^[A-Za-z0-9_-]+$/

export class ConversationRepo {
  private readonly dir: string
  private readonly imagesDir: string
  private readonly memoriesDir: string
  private readonly queue = new KeyedQueue()

  constructor(private readonly dataDir: string) {
    this.dir = join(dataDir, 'conversations')
    this.imagesDir = join(dataDir, 'images')
    this.memoriesDir = join(dataDir, 'memories')
  }

  async init(): Promise<{ corrupted: number }> {
    await ensureDir(this.dir)
    let corrupted = 0
    const files = (await readdir(this.dir)).filter((name) =>
      name.endsWith('.json')
    )

    for (const file of files) {
      const path = join(this.dir, file)
      try {
        const conversation = await readJson<Conversation>(path)
        if (!conversation) continue
        const normalized = this.normalize(conversation)
        for (const message of normalized.conversation.messages) {
          if (message.status === 'streaming') {
            message.status = 'aborted'
            normalized.changed = true
          }
        }
        if (normalized.changed) {
          await atomicWriteJson(path, normalized.conversation)
        }
      } catch {
        corrupted += 1
      }
    }

    return { corrupted }
  }

  async list(): Promise<ConversationSummary[]> {
    await ensureDir(this.dir)
    const files = (await readdir(this.dir)).filter((name) =>
      name.endsWith('.json')
    )
    const summaries: ConversationSummary[] = []

    for (const file of files) {
      try {
        const conversation = await readJson<Conversation>(join(this.dir, file))
        if (!conversation) continue
        summaries.push(this.toSummary(conversation))
      } catch {
        // 损坏文件在列表阶段跳过，由 init 统一统计
      }
    }

    return summaries.sort((a, b) => b.updatedAt - a.updatedAt)
  }

  async get(id: string): Promise<Conversation> {
    const file = this.fileOf(id)
    const conversation = await this.queue.run(id, () =>
      readJson<Conversation>(file)
    )
    if (!conversation) throw new AppError('not_found', '会话不存在')
    return this.normalize(conversation).conversation
  }

  async create(
    profileId: string,
    personaId: string | null
  ): Promise<Conversation> {
    const now = Date.now()
    const conversation: Conversation = {
      id: randomUUID(),
      title: '新对话',
      createdAt: now,
      updatedAt: now,
      profileId,
      personaId,
      messages: []
    }
    await this.save(conversation)
    return conversation
  }

  async rename(id: string, title: string): Promise<ConversationSummary> {
    const file = this.fileOf(id)
    return this.queue.run(id, async () => {
      const conversation = await readJson<Conversation>(file)
      if (!conversation) throw new AppError('not_found', '会话不存在')
      conversation.title = title
      await atomicWriteJson(file, conversation)
      return this.toSummary(conversation)
    })
  }

  async delete(id: string): Promise<void> {
    const file = this.fileOf(id)
    await this.queue.run(id, async () => {
      await removeIfExists(file)
      await removeIfExists(join(this.imagesDir, id))
      await removeIfExists(join(this.memoriesDir, id))
    })
  }

  async setProfile(id: string, profileId: string): Promise<void> {
    await this.mutate(id, (conversation) => {
      conversation.profileId = profileId
    })
  }

  async setPersona(id: string, personaId: string | null): Promise<void> {
    await this.mutate(id, (conversation) => {
      conversation.personaId = personaId
    })
  }

  async setWallpaper(
    id: string,
    selection: WallpaperSelection | null
  ): Promise<void> {
    await this.mutate(id, (conversation) => {
      if (selection) conversation.wallpaper = { ...selection }
      else delete conversation.wallpaper
    })
  }

  async countWallpaperUsage(assetId: string): Promise<number> {
    await ensureDir(this.dir)
    const files = (await readdir(this.dir)).filter((name) =>
      name.endsWith('.json')
    )
    let count = 0
    for (const file of files) {
      try {
        const conversation = await readJson<Conversation>(join(this.dir, file))
        if (
          conversation?.wallpaper?.source === 'file' &&
          conversation.wallpaper.ref === assetId
        ) {
          count += 1
        }
      } catch {
        // 损坏文件不计入引用
      }
    }
    return count
  }

  async save(conversation: Conversation): Promise<void> {
    const file = this.fileOf(conversation.id)
    await this.queue.run(conversation.id, () =>
      atomicWriteJson(file, conversation)
    )
  }

  async mutate(
    id: string,
    fn: (conversation: Conversation) => void
  ): Promise<Conversation> {
    const file = this.fileOf(id)
    return this.queue.run(id, async () => {
      const conversation = await readJson<Conversation>(file)
      if (!conversation) throw new AppError('not_found', '会话不存在')
      fn(conversation)
      conversation.updatedAt = Date.now()
      await atomicWriteJson(file, conversation)
      return conversation
    })
  }

  private fileOf(id: string): string {
    if (!SAFE_ID.test(id)) throw new Error('非法会话 ID')
    return join(this.dir, `${id}.json`)
  }

  private toSummary(conversation: Conversation): ConversationSummary {
    return {
      id: conversation.id,
      title: conversation.title,
      updatedAt: conversation.updatedAt,
      profileId: conversation.profileId,
      personaId: conversation.personaId
    }
  }

  private normalize(conversation: Conversation): {
    conversation: Conversation
    changed: boolean
  } {
    let changed = false
    if (!Array.isArray(conversation.messages)) {
      conversation.messages = []
      changed = true
    }
    if (conversation.personaId === undefined) {
      conversation.personaId = null
      changed = true
    }
    if (conversation.wallpaper !== undefined) {
      const { source, ref } = conversation.wallpaper as Partial<WallpaperSelection>
      const valid =
        (source === 'file' || source === 'preset') &&
        typeof ref === 'string' &&
        ref.length > 0
      if (!valid) {
        delete conversation.wallpaper
        changed = true
      }
    }
    return { conversation, changed }
  }
}
