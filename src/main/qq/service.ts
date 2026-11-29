import { readFile } from 'node:fs/promises'
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse
} from 'node:http'
import { join } from 'node:path'
import { parseStickerTokens } from '../../shared/sticker'
import type { QqConfig, QqStatus } from '../../shared/types'
import { voiceTextLength } from '../../shared/voice'
import type { TurnService } from '../chat/turn'
import type { ConfigStore } from '../storage/config'
import type { ConversationRepo } from '../storage/conversations'
import type { StickerService } from '../stickers/service'
import type { VoiceService } from '../voice/service'
import {
  OneBotClient,
  parseQqMessage,
  type OneBotOutMessage
} from './onebot'
import { QqSessionStore } from './sessions'

const MAX_BODY_BYTES = 1024 * 1024
const MAX_DEDUPE_IDS = 200

export interface QqEvent {
  post_type?: string
  message_type?: string
  self_id?: number | string
  user_id?: number | string
  group_id?: number | string
  message_id?: number | string
  message?: unknown
  raw_message?: string
  sender?: { nickname?: string; card?: string }
}

export interface QqServiceDeps {
  dataDir: string
  configStore: ConfigStore
  repo: ConversationRepo
  turnService: TurnService
  stickerService: StickerService
  voiceService: VoiceService
  voiceDir: string
  emit: (channel: string, payload: unknown) => void
  onStatus?: (status: QqStatus) => void
  log?: (message: string, error?: unknown) => void
}

interface QqTarget {
  key: string
  kind: 'private' | 'group'
  id: string
  title: string
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * QQ 机器人通道：在本地起一个 HTTP 服务接收 NapCat / LLOneBot 的事件上报，
 * 复用主进程的对话能力（人设、记忆、日记、会话持久化），通过 OneBot HTTP API 回复。
 */
export class QqService {
  private server: Server | null = null
  private readonly sessions: QqSessionStore
  private readonly client: OneBotClient
  private readonly pending = new Map<string, Promise<void>>()
  private readonly recentIds = new Set<string>()
  private readonly status: QqStatus = {
    running: false,
    port: null,
    lastError: null,
    lastMessageAt: null,
    handled: 0,
    failed: 0
  }

  constructor(private readonly deps: QqServiceDeps) {
    this.sessions = new QqSessionStore(deps.dataDir, deps.repo)
    this.client = new OneBotClient(() => this.deps.configStore.getQqConfig())
  }

  getStatus(): QqStatus {
    return { ...this.status }
  }

  async restart(): Promise<void> {
    await this.stop(false)
    this.status.lastError = null
    this.status.running = false
    this.status.port = null
    const config = this.deps.configStore.getQqConfig()
    if (!config.enabled) {
      this.publish()
      return
    }
    try {
      await this.start(config)
    } catch (error) {
      this.status.lastError = errorMessage(error)
      this.status.running = false
      this.status.port = null
      this.deps.log?.('QQ 通道启动失败', error)
      this.publish()
    }
  }

  async stop(publish = true): Promise<void> {
    const server = this.server
    this.server = null
    if (server) {
      await new Promise<void>((resolve) => {
        server.close(() => resolve())
        server.closeAllConnections?.()
      })
    }
    this.status.running = false
    this.status.port = null
    if (publish) this.publish()
  }

  async handleEvent(event: QqEvent): Promise<void> {
    if (!event || event.post_type !== 'message') return

    const selfId = event.self_id != null ? String(event.self_id) : ''
    const userId = event.user_id != null ? String(event.user_id) : ''
    if (!userId) return
    // 自己发出的消息不再回应，避免自问自答
    if (selfId && userId === selfId) return

    const isGroup = event.message_type === 'group'
    const groupId = event.group_id != null ? String(event.group_id) : ''
    if (isGroup && !groupId) return

    const parsed = parseQqMessage(event.message ?? event.raw_message, selfId)
    if (!parsed.text) return
    if (isGroup && !parsed.mentionsSelf) return

    const target: QqTarget = isGroup
      ? { key: `group:${groupId}`, kind: 'group', id: groupId, title: `QQ群 · ${groupId}` }
      : {
          key: `private:${userId}`,
          kind: 'private',
          id: userId,
          title: `QQ · ${event.sender?.card || event.sender?.nickname || userId}`
        }

    await this.enqueue(target.key, () => this.runTurn(target, parsed.text, event))
  }

  /** 由本地 HTTP 服务调用：解析上报事件并立即返回 204。 */
  private async handleRequest(
    req: IncomingMessage,
    res: ServerResponse
  ): Promise<void> {
    if (req.method !== 'POST') {
      res.writeHead(405).end()
      return
    }
    if (!this.isAuthorized(req)) {
      res.writeHead(401).end()
      return
    }

    let body: string
    try {
      body = await this.readBody(req)
    } catch {
      res.writeHead(413).end()
      return
    }

    let event: QqEvent
    try {
      event = JSON.parse(body) as QqEvent
    } catch {
      res.writeHead(400).end()
      return
    }

    const id = event.message_id != null ? String(event.message_id) : ''
    if (id && !this.rememberId(id)) {
      res.writeHead(204).end()
      return
    }

    res.writeHead(204).end()
    void this.handleEvent(event).catch((error) => {
      this.deps.log?.('QQ 消息处理失败', error)
    })
  }

  private isAuthorized(req: IncomingMessage): boolean {
    const token = this.deps.configStore.getQqConfig().accessToken
    if (!token) return true

    const header = req.headers.authorization
    if (typeof header === 'string') {
      const value = header.replace(/^(Bearer|Token)\s+/i, '').trim()
      if (value === token) return true
    }
    try {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      return url.searchParams.get('access_token') === token
    } catch {
      return false
    }
  }

  private readBody(req: IncomingMessage): Promise<string> {
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = []
      let size = 0
      req.on('data', (chunk: Buffer) => {
        size += chunk.length
        if (size > MAX_BODY_BYTES) {
          reject(new Error('请求体过大'))
          req.destroy()
          return
        }
        chunks.push(chunk)
      })
      req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
      req.on('error', reject)
    })
  }

  private rememberId(id: string): boolean {
    if (this.recentIds.has(id)) return false
    this.recentIds.add(id)
    if (this.recentIds.size > MAX_DEDUPE_IDS) {
      const oldest = this.recentIds.values().next().value
      if (oldest) this.recentIds.delete(oldest)
    }
    return true
  }

  private async start(config: QqConfig): Promise<void> {
    const server = createServer((req, res) => {
      void this.handleRequest(req, res).catch((error) => {
        this.deps.log?.('QQ 上报处理失败', error)
        if (!res.headersSent) res.writeHead(500).end()
      })
    })

    await new Promise<void>((resolve, reject) => {
      const onError = (error: Error): void => {
        server.off('listening', onListening)
        reject(error)
      }
      const onListening = (): void => {
        server.off('error', onError)
        resolve()
      }
      server.once('error', onError)
      server.once('listening', onListening)
      server.listen(config.listenPort, '127.0.0.1')
    })

    this.server = server
    this.status.running = true
    this.status.port = config.listenPort
    this.status.lastError = null

    server.on('error', (error) => {
      this.status.lastError = errorMessage(error)
      this.publish()
    })

    this.publish()
  }

  private enqueue(key: string, task: () => Promise<void>): Promise<void> {
    const previous = this.pending.get(key) ?? Promise.resolve()
    const next = previous.then(task, task)
    const tracked = next.catch(() => undefined)
    this.pending.set(key, tracked)
    void tracked.finally(() => {
      if (this.pending.get(key) === tracked) this.pending.delete(key)
    })
    return next
  }

  private async runTurn(
    target: QqTarget,
    text: string,
    event: QqEvent
  ): Promise<void> {
    this.status.lastMessageAt = Date.now()
    try {
      const conversationId = await this.sessions.ensure(target.key, () =>
        this.createConversation(target, event)
      )
      const { result } = await this.deps.turnService.start({
        conversationId,
        content: text
      })
      this.deps.emit('conversations:changed', null)
      const turn = await result

      if (turn.status === 'done') {
        if (turn.content.trim()) {
          await this.send(target, turn.content)
          await this.sendVoice(target, conversationId, turn.content).catch((error) => {
            this.deps.log?.('QQ 语音发送失败，已跳过', error)
          })
        }
        this.status.handled += 1
      } else if (turn.status === 'error') {
        this.status.failed += 1
        await this.send(
          target,
          `回复生成失败：${turn.error?.message ?? '未知错误'}`
        ).catch(() => undefined)
      }
    } catch (error) {
      this.status.failed += 1
      this.status.lastError = errorMessage(error)
      this.deps.log?.('QQ 回复失败', error)
      await this.send(target, `出错了：${errorMessage(error)}`).catch(
        () => undefined
      )
    } finally {
      this.deps.emit('conversations:changed', null)
      this.publish()
    }
  }

  private async createConversation(
    target: QqTarget,
    event: QqEvent
  ): Promise<string> {
    const config = this.deps.configStore.getConfig()
    if (!config.activeProfileId) {
      throw new Error('还没有配置对话模型，请先在设置里添加')
    }
    const conversation = await this.deps.repo.create(
      config.activeProfileId,
      config.qq.personaId
    )
    await this.deps.repo.rename(conversation.id, target.title)
    return conversation.id
  }

  /** 文字发送成功后再补一条语音；未启用、超阈值或失败都只发文字 */
  private async sendVoice(
    target: QqTarget,
    conversationId: string,
    text: string
  ): Promise<void> {
    const voiceConfig = this.deps.configStore.getVoiceConfig()
    if (!voiceConfig.enabled || !voiceConfig.qqEnabled) return

    const { voiceService } = this.deps
    if (!voiceService.isReady()) return

    const length = voiceTextLength(text)
    if (length <= 0 || length > voiceConfig.maxChars) return

    const conversation = await this.deps.repo.get(conversationId)
    const voice = await voiceService.synthesize({
      text,
      personaId: conversation.personaId
    })

    // 用 base64 传音频，避免本地中文路径在 NapCat 侧解析失败；NapCat 会自动转 silk
    const bytes = await readFile(join(this.deps.voiceDir, voice.file))
    const message: OneBotOutMessage = [
      {
        type: 'record',
        data: { file: `base64://${bytes.toString('base64')}` }
      }
    ]
    if (target.kind === 'group') {
      await this.client.sendGroup(target.id, message)
    } else {
      await this.client.sendPrivate(target.id, message)
    }
  }

  private async send(target: QqTarget, text: string): Promise<void> {
    // 回复里的 [sticker:名称] 标记转成真实图片发送；识别不了的标记直接剔除
    const { stickerService } = this.deps
    const segments = parseStickerTokens(text, {
      stickers: stickerService.list()
    })

    const parts: OneBotOutMessage[] = []
    let buffer = ''
    const flush = (): void => {
      const cleaned = buffer.replace(/\[sticker:[^\]\n]*\]/gi, '').trim()
      if (cleaned) parts.push(cleaned)
      buffer = ''
    }

    for (const segment of segments) {
      if (segment.type === 'text') {
        buffer += segment.text
        continue
      }
      flush()
      // 用 base64 传图，避免本地路径（含中文）在 NapCat 侧解析失败；
      // 图片缺失时只跳过这一个表情，不影响整条回复
      try {
        const bytes = await readFile(stickerService.resolveFile(segment.sticker))
        parts.push([
          {
            type: 'image',
            data: { file: `base64://${bytes.toString('base64')}` }
          }
        ])
      } catch (error) {
        this.deps.log?.('表情包读取失败，已跳过', error)
      }
    }
    flush()

    for (const part of parts) {
      if (target.kind === 'group') {
        await this.client.sendGroup(target.id, part)
      } else {
        await this.client.sendPrivate(target.id, part)
      }
    }
  }

  private publish(): void {
    this.deps.onStatus?.(this.getStatus())
  }
}
