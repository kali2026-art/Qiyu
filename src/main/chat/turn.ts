import { randomUUID } from 'node:crypto'
import type {
  ChatMessage,
  ChatProfileSecret,
  ChatRequestMessage,
  Conversation,
  ErrorCode,
  Sticker
} from '../../shared/types'
import type { DiaryService } from '../diary/service'
import { AppError, mapFetchError } from '../errors'
import {
  pickActiveRecallItem,
  renderActiveRecallBlock,
  shouldAttemptActiveRecall
} from '../memory/active-recall'
import { completedTurns } from '../memory/extractor'
import { buildMemoryBlock } from '../memory/inject'
import type { MemoryStore } from '../memory/store'
import type { ConfigStore } from '../storage/config'
import type { ConversationRepo } from '../storage/conversations'
import type { StickerService } from '../stickers/service'
import { buildContextMessages } from './context'
import { buildStickerInstruction } from './prompt'
import type { ChatService } from './service'
import { DEFAULT_CONVERSATION_TITLE, deriveTitle } from './title'

export interface TurnInput {
  conversationId: string
  userMessageId?: string
  assistantMessageId?: string
  content: string
  stickerId?: string
}

export interface TurnResult {
  conversationId: string
  messageId: string
  content: string
  status: 'done' | 'aborted' | 'error'
  error?: { code: ErrorCode; message: string }
}

export interface TurnServiceDeps {
  configStore: ConfigStore
  repo: ConversationRepo
  chatService: ChatService
  stickerService: StickerService
  memoryStore: MemoryStore
  diaryService: DiaryService
  emit: (channel: string, payload: unknown) => void
  onTurnComplete?: (conversationId: string, personaId: string | null) => void
  isBlocked?: () => boolean
}

interface ActiveTask {
  conversationId: string
  controller: AbortController
}

export class TurnService {
  private active: ActiveTask | null = null

  constructor(private readonly deps: TurnServiceDeps) {}

  isBusy(): boolean {
    return this.active !== null
  }

  isConversationBusy(conversationId: string): boolean {
    return this.active?.conversationId === conversationId
  }

  abort(conversationId: string): void {
    if (this.active?.conversationId === conversationId) {
      this.active.controller.abort()
    }
  }

  /**
   * 校验并落库本轮消息，随后在后台开始流式生成。
   * 校验失败直接抛错；返回的 result 在本轮结束时给出最终文本。
   */
  async start(input: TurnInput): Promise<{ result: Promise<TurnResult> }> {
    const { configStore, repo, stickerService, isBlocked } = this.deps
    if (this.active || isBlocked?.()) {
      throw new AppError('server', '请先停止当前生成')
    }

    const conversation = await repo.get(input.conversationId)
    const sticker = input.stickerId
      ? stickerService.resolve(input.stickerId)
      : null
    if (input.stickerId && !sticker) {
      throw new AppError('not_found', '表情包不存在')
    }

    const profile = configStore.getProfileSecret(conversation.profileId)
    if (!profile) {
      throw new AppError('not_found', '所用模型已删除，请到设置中重新选择')
    }

    const userMessageId = input.userMessageId ?? randomUUID()
    const assistantMessageId = input.assistantMessageId ?? randomUUID()
    const updated = await repo.mutate(input.conversationId, (draft) => {
      applyUserMessage(draft, { ...input, userMessageId }, sticker)
      draft.messages.push({
        id: assistantMessageId,
        role: 'assistant',
        kind: 'text',
        content: '',
        personaId: draft.personaId,
        status: 'streaming',
        createdAt: Date.now()
      })
      if (draft.title === DEFAULT_CONVERSATION_TITLE) {
        draft.title = deriveTitle({
          kind: sticker ? 'sticker' : 'text',
          content: input.content,
          stickerName: sticker?.name
        })
      }
    })

    const controller = new AbortController()
    this.active = { conversationId: input.conversationId, controller }

    let messages: ChatRequestMessage[]
    try {
      messages = await this.buildMessages(updated, input.content, sticker)
    } catch (error) {
      if (this.active?.controller === controller) this.active = null
      throw error
    }

    const result = this.runStream({
      conversationId: input.conversationId,
      messageId: assistantMessageId,
      personaId: updated.personaId,
      profile,
      messages,
      controller
    })

    return { result }
  }

  private async buildMessages(
    conversation: Conversation,
    content: string,
    sticker: Sticker | null
  ): Promise<ChatRequestMessage[]> {
    const { configStore, memoryStore, stickerService, diaryService } = this.deps
    const persona = configStore.getPersona(conversation.personaId)
    const memory = await memoryStore.read(conversation.id, conversation.personaId)
    const now = Date.now()
    const completed = completedTurns(conversation.messages, conversation.personaId)
    // 最近日记只用于保持叙事连续，读取失败不影响本轮回复
    const diaryBlock = await diaryService.recentBlock(conversation.personaId)

    // 主动回忆：隔满 8 轮后以 15% 概率唤起一条旧事，交给模型自然提起
    let activeRecallBlock: string | null = null
    if (
      shouldAttemptActiveRecall(
        completed,
        memory.memory.lastActiveRecallTurn,
        Math.random
      )
    ) {
      const recalled = pickActiveRecallItem(memory.memory.items, now)
      if (recalled) {
        activeRecallBlock = renderActiveRecallBlock(recalled)
        await memoryStore.noteActiveRecall({
          conversationId: conversation.id,
          personaId: conversation.personaId,
          turn: completed
        })
      }
    }

    return buildContextMessages({
      messages: conversation.messages,
      personaPrompt: persona?.systemPrompt,
      stickerInstruction: buildStickerInstruction(stickerService.list()),
      memoryBlock: buildMemoryBlock(memory.memory.items, {
        query: content,
        now,
        episodes: memory.memory.episodes,
        triples: memory.memory.triples
      }),
      activeRecallBlock,
      diaryBlock
    })
  }

  private async runStream(params: {
    conversationId: string
    messageId: string
    personaId: string | null
    profile: ChatProfileSecret
    messages: ChatRequestMessage[]
    controller: AbortController
  }): Promise<TurnResult> {
    const { chatService, emit, onTurnComplete } = this.deps
    const { conversationId, messageId, personaId, profile, messages, controller } =
      params
    let content = ''

    try {
      content = await chatService.stream({
        profile,
        messages,
        signal: controller.signal,
        onDelta: (delta) => {
          content += delta
          emit('chat:delta', { conversationId, messageId, delta })
        }
      })

      await this.persistMessage(conversationId, messageId, {
        content,
        status: 'done',
        error: undefined
      })
      emit('chat:done', { conversationId, messageId, content })
      onTurnComplete?.(conversationId, personaId)
      return { conversationId, messageId, content, status: 'done' }
    } catch (error) {
      const appError = mapFetchError(error)
      const status = appError.code === 'aborted' ? 'aborted' : 'error'
      await this.persistMessage(conversationId, messageId, {
        content,
        status,
        error:
          status === 'error'
            ? { code: appError.code, message: appError.message }
            : undefined
      })
      emit('chat:error', {
        conversationId,
        messageId,
        code: appError.code,
        message: appError.message,
        content
      })
      if (status === 'aborted') {
        onTurnComplete?.(conversationId, personaId)
      }
      return {
        conversationId,
        messageId,
        content,
        status,
        error:
          status === 'error'
            ? { code: appError.code, message: appError.message }
            : undefined
      }
    } finally {
      if (this.active?.controller === controller) this.active = null
    }
  }

  private async persistMessage(
    conversationId: string,
    messageId: string,
    patch: Partial<ChatMessage>
  ): Promise<void> {
    try {
      await this.deps.repo.mutate(conversationId, (draft) => {
        const message = draft.messages.find((item) => item.id === messageId)
        if (message) Object.assign(message, patch)
      })
    } catch {
      // 会话可能已被删除，落盘失败不影响事件收尾
    }
  }
}

function applyUserMessage(
  conversation: Conversation,
  input: TurnInput & { userMessageId: string },
  sticker: Sticker | null
): void {
  const index = conversation.messages.findIndex(
    (message) => message.id === input.userMessageId
  )

  if (index !== -1) {
    conversation.messages = conversation.messages.slice(0, index + 1)
    conversation.messages[index].content = input.content
    return
  }

  conversation.messages.push({
    id: input.userMessageId,
    role: 'user',
    kind: sticker ? 'sticker' : 'text',
    content: input.content,
    ...(sticker ? { sticker } : {}),
    personaId: conversation.personaId,
    status: 'done',
    createdAt: Date.now()
  })
}
