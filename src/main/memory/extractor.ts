import type {
  ChatMessage,
  ChatProfileSecret,
  ConversationMemory
} from '../../shared/types'
import type { ChatService } from '../chat/service'
import type { ConfigStore } from '../storage/config'
import type { ConversationRepo } from '../storage/conversations'
import {
  buildConsolidationMessages,
  parseConsolidationOutput,
  pickConsolidationFacts,
  shouldConsolidate
} from './consolidate'
import {
  buildContradictionMessages,
  MIRROR_CHECK_INTERVAL_TURNS,
  parseContradictionOutput,
  pickContradictionPairs,
  weakerOfPair
} from './contradiction'
import {
  buildExtractionMessages,
  collectTurns,
  meetsExtractionThreshold,
  parseExtractionOutput
} from './extract'
import type { MemoryStore } from './store'

export interface MemoryExtractorDeps {
  store: Pick<
    MemoryStore,
    'read' | 'applyExtraction' | 'applyConsolidation' | 'applyContradictions'
  >
  repo: Pick<ConversationRepo, 'get'>
  configStore: Pick<ConfigStore, 'getProfileSecret'>
  chatService: Pick<ChatService, 'complete'>
  onUpdated?: (conversationId: string, personaId: string | null) => void
  onArchive?: () => void | Promise<unknown>
  onError?: (error: unknown) => void
}

export const ARCHIVE_EVERY_TURNS = 10

function completedTurns(
  messages: ChatMessage[],
  personaId: string | null
): number {
  return messages.filter(
    (message) =>
      message.role === 'assistant' &&
      message.kind === 'text' &&
      (message.status === 'done' || message.status === 'aborted') &&
      (message.personaId ?? null) === personaId
  ).length
}

export class MemoryExtractor {
  private readonly pending = new Map<string, string | null>()
  private running = false

  constructor(private readonly deps: MemoryExtractorDeps) {}

  schedule(conversationId: string, personaId: string | null): void {
    this.pending.set(conversationId, personaId)
    void this.loop()
  }

  async drainForTest(): Promise<void> {
    while (this.running || this.pending.size > 0) {
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
  }

  private async loop(): Promise<void> {
    if (this.running) return
    this.running = true
    try {
      while (this.pending.size > 0) {
        const next = this.pending.entries().next()
        if (next.done) break
        const [conversationId, personaId] = next.value
        this.pending.delete(conversationId)
        await this.runOne(conversationId, personaId)
      }
    } finally {
      this.running = false
    }
  }

  private async runOne(
    conversationId: string,
    personaId: string | null
  ): Promise<void> {
    try {
      await this.extract(conversationId, personaId)
    } catch (error) {
      this.deps.onError?.(error)
    }
  }

  private async extract(
    conversationId: string,
    personaId: string | null
  ): Promise<void> {
    const { store, repo, configStore, chatService } = this.deps

    let conversation
    try {
      conversation = await repo.get(conversationId)
    } catch {
      return
    }

    const { memory, corrupted } = await store.read(conversationId, personaId)
    if (corrupted) return

    const turns = collectTurns(
      conversation.messages,
      personaId,
      memory.lastExtractedMessageId
    )
    if (!meetsExtractionThreshold(turns)) return

    const profile: ChatProfileSecret | null = configStore.getProfileSecret(
      conversation.profileId
    )
    if (!profile) return

    const raw = await chatService.complete({
      profile,
      messages: buildExtractionMessages({ turns, memory }),
      temperature: 0.2,
      maxTokens: 600
    })

    const candidates = parseExtractionOutput(raw)
    if (!candidates) return

    const lastTurn = turns[turns.length - 1]
    const completed = completedTurns(conversation.messages, personaId)
    const result = await store.applyExtraction({
      conversationId,
      personaId,
      candidates,
      lastExtractedMessageId: lastTurn.assistantMessageId,
      turnIndex: completed
    })

    if (!result.ok) return
    this.deps.onUpdated?.(conversationId, personaId)

    await this.consolidate(conversationId, personaId, result.memory, completed, profile)
    await this.checkContradictions(
      conversationId,
      personaId,
      result.memory,
      completed,
      profile
    )

    if (!this.deps.onArchive) return
    if (completed === 0 || completed % ARCHIVE_EVERY_TURNS !== 0) return

    try {
      await this.deps.onArchive()
    } catch (error) {
      this.deps.onError?.(error)
    }
  }

  private async consolidate(
    conversationId: string,
    personaId: string | null,
    memory: ConversationMemory,
    completed: number,
    profile: ChatProfileSecret
  ): Promise<void> {
    const now = Date.now()
    const facts = pickConsolidationFacts(memory.items, now)
    if (!shouldConsolidate(completed, memory.lastConsolidatedTurn, facts.length)) {
      return
    }

    try {
      const raw = await this.deps.chatService.complete({
        profile,
        messages: buildConsolidationMessages(facts),
        temperature: 0.2,
        maxTokens: 400
      })
      const insights = parseConsolidationOutput(raw) ?? []
      await this.deps.store.applyConsolidation({
        conversationId,
        personaId,
        insights,
        derivedFrom: facts.map((fact) => fact.id),
        turn: completed
      })
    } catch (error) {
      this.deps.onError?.(error)
    }
  }

  private async checkContradictions(
    conversationId: string,
    personaId: string | null,
    memory: ConversationMemory,
    completed: number,
    profile: ChatProfileSecret
  ): Promise<void> {
    if (completed === 0 || completed % MIRROR_CHECK_INTERVAL_TURNS !== 0) return

    const now = Date.now()
    const pairs = pickContradictionPairs(memory.items, now)
    if (pairs.length === 0) return

    try {
      const raw = await this.deps.chatService.complete({
        profile,
        messages: buildContradictionMessages(pairs),
        temperature: 0.2,
        maxTokens: 200
      })
      const verdicts = parseContradictionOutput(raw, pairs.length)
      if (!verdicts) return

      const retiredIds: string[] = []
      verdicts.forEach((contradictory, index) => {
        if (!contradictory) return
        retiredIds.push(weakerOfPair(pairs[index], now).id)
      })
      if (retiredIds.length === 0) return

      await this.deps.store.applyContradictions({
        conversationId,
        personaId,
        retiredIds
      })
    } catch (error) {
      this.deps.onError?.(error)
    }
  }
}
