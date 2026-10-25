import { join } from 'node:path'
import type { ConversationRepo } from '../storage/conversations'
import { KeyedQueue, atomicWriteJson, ensureDir, readJson } from '../storage/fs'

interface QqSessionFile {
  version: 1
  sessions: Record<string, string>
}

/**
 * 把 QQ 会话（private:<QQ号> / group:<群号>）映射到本地会话 ID。
 * 映射落盘到 userData/qq-sessions.json；本地会话被删除后会自动重建。
 */
export class QqSessionStore {
  private readonly file: string
  private readonly queue = new KeyedQueue()
  private sessions: Record<string, string> = {}
  private loaded = false

  constructor(
    private readonly dataDir: string,
    private readonly repo: ConversationRepo
  ) {
    this.file = join(dataDir, 'qq-sessions.json')
  }

  async load(): Promise<void> {
    if (this.loaded) return
    await ensureDir(this.dataDir)
    try {
      const data = await readJson<QqSessionFile>(this.file)
      this.sessions = data?.sessions ?? {}
    } catch {
      this.sessions = {}
    }
    this.loaded = true
  }

  async ensure(key: string, factory: () => Promise<string>): Promise<string> {
    await this.load()
    const existing = this.sessions[key]
    if (existing) {
      try {
        await this.repo.get(existing)
        return existing
      } catch {
        delete this.sessions[key]
        await this.persist()
      }
    }

    const conversationId = await factory()
    this.sessions[key] = conversationId
    await this.persist()
    return conversationId
  }

  async snapshot(): Promise<Record<string, string>> {
    await this.load()
    return { ...this.sessions }
  }

  private async persist(): Promise<void> {
    const data: QqSessionFile = { version: 1, sessions: { ...this.sessions } }
    await this.queue.run('qq-sessions', () => atomicWriteJson(this.file, data))
  }
}
