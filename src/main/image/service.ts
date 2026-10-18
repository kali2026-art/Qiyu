import { randomUUID } from 'node:crypto'
import { rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  IMAGE_TIMEOUT_MS,
  type ChatMessage,
  type Conversation,
  type ImageAttachment,
  type ImageDonePayload,
  type ImageErrorPayload,
  type ImageGenerateInput,
  type ImageProfileSecret,
  type ImageProgressPayload,
  type ImageProvider
} from '../../shared/types'
import { AppError, mapFetchError } from '../errors'
import { DEFAULT_CONVERSATION_TITLE, deriveTitle } from '../chat/title'
import { ensureDir, removeIfExists } from '../storage/fs'
import type { ConversationRepo } from '../storage/conversations'
import { assertPng } from './png'
import { createAdapter } from './index'
import type { ImageAdapter } from './types'

export interface ImageConfigReader {
  getActiveImageProfileView(): { id: string } | null
  getImageProfileSecret(id: string): ImageProfileSecret | null
}

export interface ImageServiceDeps {
  config: ImageConfigReader
  repo: Pick<ConversationRepo, 'mutate'>
  imagesRoot: string
  emit: (channel: string, payload: unknown) => void
  createAdapter?: (provider: ImageProvider) => ImageAdapter
  isChatBusy?: () => boolean
  timeoutMs?: number
}

interface ActiveImageTask {
  conversationId: string
  messageId: string
  controller: AbortController
  profile: ImageProfileSecret
  adapter: ImageAdapter
}

function applyImageTurn(
  conversation: Conversation,
  input: ImageGenerateInput
): void {
  const now = Date.now()
  const index = conversation.messages.findIndex(
    (message) => message.id === input.userMessageId
  )

  const userMessage: ChatMessage = {
    id: input.userMessageId,
    role: 'user',
    kind: 'image',
    content: input.prompt,
    personaId: conversation.personaId,
    status: 'done',
    createdAt: index === -1 ? now : conversation.messages[index].createdAt
  }
  const assistantMessage: ChatMessage = {
    id: input.assistantMessageId,
    role: 'assistant',
    kind: 'image',
    content: '',
    images: [],
    personaId: conversation.personaId,
    status: 'streaming',
    createdAt: now
  }

  if (index === -1) {
    conversation.messages.push(userMessage, assistantMessage)
  } else {
    conversation.messages = [
      ...conversation.messages.slice(0, index),
      userMessage,
      assistantMessage
    ]
  }

  if (conversation.title === DEFAULT_CONVERSATION_TITLE) {
    conversation.title = deriveTitle({ kind: 'text', content: input.prompt })
  }
}

export class ImageService {
  private active: ActiveImageTask | null = null
  private task: Promise<void> | null = null

  constructor(private readonly deps: ImageServiceDeps) {}

  isBusy(): boolean {
    return this.active !== null
  }

  busyConversationId(): string | null {
    return this.active?.conversationId ?? null
  }

  async whenIdle(): Promise<void> {
    const task = this.task
    if (task) await task
  }

  async generate(input: ImageGenerateInput): Promise<{ ok: true }> {
    if (this.active || this.deps.isChatBusy?.()) {
      throw new AppError('server', '请先停止当前生成')
    }

    const view = this.deps.config.getActiveImageProfileView()
    const profile = view
      ? this.deps.config.getImageProfileSecret(view.id)
      : null
    if (!profile) throw new AppError('not_found', '请先添加生图配置')

    const prompt = input.prompt.trim()
    if (!prompt) throw new AppError('server', '请输入生图提示词')

    const adapter =
      this.deps.createAdapter?.(profile.provider) ??
      createAdapter(profile.provider)
    const controller = new AbortController()

    this.active = {
      conversationId: input.conversationId,
      messageId: input.assistantMessageId,
      controller,
      profile,
      adapter
    }

    try {
      await this.deps.repo.mutate(input.conversationId, (draft) => {
        applyImageTurn(draft, { ...input, prompt })
      })
    } catch (error) {
      this.active = null
      throw error
    }

    this.task = this.run(
      { ...input, prompt },
      profile,
      adapter,
      controller
    ).finally(() => {
      this.active = null
      this.task = null
    })

    return { ok: true }
  }

  async abort(conversationId: string): Promise<{ ok: true }> {
    const active = this.active
    if (!active || active.conversationId !== conversationId) return { ok: true }

    active.controller.abort()
    try {
      await active.adapter.interrupt(active.profile)
    } catch {
      // 停止接口失败不阻断本地中止
    }
    return { ok: true }
  }

  private progress(
    conversationId: string,
    messageId: string,
    progress: number,
    phase: string
  ): void {
    this.deps.emit('image:progress', {
      conversationId,
      messageId,
      progress: Math.max(0, Math.min(100, Math.round(progress))),
      phase
    } satisfies ImageProgressPayload)
  }

  private async run(
    input: ImageGenerateInput,
    profile: ImageProfileSecret,
    adapter: ImageAdapter,
    controller: AbortController
  ): Promise<void> {
    const { conversationId, assistantMessageId: messageId } = input
    const negativePrompt = input.negativePrompt?.trim() || profile.negativePrompt
    const timeoutMs = this.deps.timeoutMs ?? IMAGE_TIMEOUT_MS
    let timedOut = false
    let timer: NodeJS.Timeout | undefined

    this.progress(conversationId, messageId, 0, '准备中')

    try {
      const generation = adapter.generate({
        profile,
        prompt: input.prompt,
        negativePrompt,
        signal: controller.signal,
        onProgress: (progress, phase) => {
          this.progress(conversationId, messageId, progress, phase)
        }
      })
      generation.catch(() => undefined)

      const timeout = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          timedOut = true
          controller.abort()
          reject(new AppError('server', '生图超时，请稍后重试'))
        }, timeoutMs)
      })

      const result = await Promise.race([generation, timeout])
      const size = assertPng(result.png)
      const image = await this.saveImage(
        conversationId,
        input.prompt,
        negativePrompt,
        profile,
        result.png,
        size
      )

      await this.persist(conversationId, (draft) => {
        const message = draft.messages.find((item) => item.id === messageId)
        if (!message) return
        message.images = [image]
        message.status = 'done'
        message.error = undefined
      })

      this.deps.emit('image:done', {
        conversationId,
        messageId,
        image
      } satisfies ImageDonePayload)
    } catch (error) {
      const appError = timedOut
        ? new AppError('server', '生图超时，请稍后重试')
        : mapFetchError(error)
      const status = appError.code === 'aborted' ? 'aborted' : 'error'

      await this.persist(conversationId, (draft) => {
        const message = draft.messages.find((item) => item.id === messageId)
        if (!message) return
        message.status = status
        message.error =
          status === 'error'
            ? { code: appError.code, message: appError.message }
            : undefined
      })

      this.deps.emit('image:error', {
        conversationId,
        messageId,
        code: appError.code,
        message: appError.message
      } satisfies ImageErrorPayload)
    } finally {
      if (timer) clearTimeout(timer)
    }
  }

  private async saveImage(
    conversationId: string,
    prompt: string,
    negativePrompt: string | undefined,
    profile: ImageProfileSecret,
    png: Buffer,
    size: { width: number; height: number }
  ): Promise<ImageAttachment> {
    const imageId = randomUUID()
    const file = `${imageId}.png`
    const dir = join(this.deps.imagesRoot, conversationId)
    const target = join(dir, file)
    const tmp = `${target}.tmp`

    try {
      await ensureDir(dir)
      await writeFile(tmp, png)
      await rename(tmp, target)
    } catch {
      try {
        await removeIfExists(tmp)
      } catch {
        // 清理失败时保留原始的磁盘错误提示
      }
      throw new AppError('server', '图片保存失败，请检查磁盘空间')
    }

    return {
      id: imageId,
      file,
      width: size.width,
      height: size.height,
      prompt,
      negativePrompt,
      provider: profile.provider,
      model: profile.model
    }
  }

  private async persist(
    conversationId: string,
    fn: (draft: Conversation) => void
  ): Promise<void> {
    try {
      await this.deps.repo.mutate(conversationId, fn)
    } catch {
      // 会话可能已被删除，落盘失败不影响事件收尾
    }
  }
}
