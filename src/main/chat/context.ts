import type { ChatMessage, ChatRequestMessage } from '../../shared/types'
import { estimateTokens } from '../../shared/tokens'

export const DEFAULT_CONTEXT_BUDGET = 12_000
const MIN_HISTORY_BUDGET = 2_000

export interface ContextInput {
  personaPrompt?: string | null
  stickerInstruction?: string | null
  memoryBlock?: string | null
  activeRecallBlock?: string | null
  diaryBlock?: string | null
  messages: ChatMessage[]
  budget?: number
}

function nonEmpty(value: string | null | undefined): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function toRequestMessage(message: ChatMessage): ChatRequestMessage | null {
  if (message.kind === 'image') return null
  if (message.status !== 'done' && message.status !== 'aborted') return null

  if (message.kind === 'sticker') {
    const name = message.sticker?.name
    if (!name) return null
    return { role: message.role, content: `[sticker:${name}]` }
  }

  if (!message.content.trim()) return null
  return { role: message.role, content: message.content }
}

export function buildContextMessages(
  input: ContextInput
): ChatRequestMessage[] {
  const budget = input.budget ?? DEFAULT_CONTEXT_BUDGET
  const instruction = [input.personaPrompt, input.stickerInstruction]
    .filter(nonEmpty)
    .join('\n\n')
  const systemText = [
    instruction,
    input.memoryBlock,
    input.activeRecallBlock,
    input.diaryBlock
  ]
    .filter(nonEmpty)
    .join('\n\n')

  const historyBudget = Math.max(
    MIN_HISTORY_BUDGET,
    budget - estimateTokens(instruction)
  )

  const eligible: ChatRequestMessage[] = []
  for (const message of input.messages) {
    const converted = toRequestMessage(message)
    if (converted) eligible.push(converted)
  }

  const selected: ChatRequestMessage[] = []
  let used = 0
  for (let index = eligible.length - 1; index >= 0; index -= 1) {
    const message = eligible[index]
    const cost = estimateTokens(message.content)
    if (selected.length > 0 && used + cost > historyBudget) break
    selected.unshift(message)
    used += cost
  }

  while (selected.length > 0 && selected[0].role === 'assistant') {
    selected.shift()
  }

  return systemText ? [{ role: 'system', content: systemText }, ...selected] : selected
}
