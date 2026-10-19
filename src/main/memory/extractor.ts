import type { ChatProfileSecret } from '../../shared/types'
import type { ChatService } from '../chat/service'
import type { ConfigStore } from '../storage/config'
import type { ConversationRepo } from '../storage/conversations'
import {
  buildExtractionMessages,
  collectTurns,
  meetsExtractionThreshold,
  parseExtractionOutput
} from './extract'
import type { MemoryStore } from './store'

export interface MemoryExtractorDeps {
  store: Pick<MemoryStore, 'read' | 'applyExtraction'>
  repo: Pick<ConversationRepo, 'get'>
  configStore: Pick<ConfigStore, 'getProfileSecret'>
  chatService: Pick<ChatService, 'complete'>
  onUpdated?: (conversationId: string, personaId: string | null) => void
  onError?: (error: unknown) => void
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
    const result = await store.applyExtraction({
      conversationId,
      personaId,
      candidates,
      lastExtractedMessageId: lastTurn.assistantMessageId
    })

    if (result.ok) this.deps.onUpdated?.(conversationId, personaId)
  }
}
