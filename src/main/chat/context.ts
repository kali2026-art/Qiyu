import type {
  ChatContentPart,
  ChatMessage,
  ChatRequestMessage,
  Sticker
} from '../../shared/types'
import {
  createStickerResolver,
  type StickerResolver
} from '../../shared/sticker'
import { estimateTokens } from '../../shared/tokens'

export const DEFAULT_CONTEXT_BUDGET = 12_000
const MIN_HISTORY_BUDGET = 2_000
const STICKER_MARKER = /\[sticker:([^\]\n]{1,32})\]/gi

export interface ContextInput {
  personaPrompt?: string | null
  stickerInstruction?: string | null
  memoryBlock?: string | null
  activeRecallBlock?: string | null
  diaryBlock?: string | null
  stickers?: Sticker[]
  messages: ChatMessage[]
  budget?: number
  /** 按消息 id 提供图片 data URL；只有开启了视觉的模型才会传入 */
  imageData?: Map<string, string[]>
}

function nonEmpty(value: string | null | undefined): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

/**
 * 历史里的表情标记可能指向已删除的表情包（例如早期的内置表情）。
 * 保留能对上的标记并改写为当前配置中的名称，其余剔除，
 * 避免模型照着旧名称生造标记。
 */
function sanitizeStickerMarkers(text: string, resolve: StickerResolver): string {
  return text.replace(STICKER_MARKER, (_marker, raw: string) => {
    const sticker = resolve(raw)
    return sticker ? `[sticker:${sticker.name}]` : ''
  })
}

function contentTokens(content: ChatRequestMessage['content']): number {
  if (typeof content === 'string') return estimateTokens(content)
  return content.reduce(
    (sum, part) => (part.type === 'text' ? sum + estimateTokens(part.text) : sum),
    0
  )
}

function toRequestMessage(
  message: ChatMessage,
  resolve: StickerResolver | null,
  imageData: Map<string, string[]> | undefined
): ChatRequestMessage | null {
  // kind=image 是生图产出的消息，生图不进入对话上下文
  if (message.kind === 'image') return null
  if (message.status !== 'done' && message.status !== 'aborted') return null

  if (message.kind === 'sticker') {
    const name = message.sticker?.name
    if (!name) return null
    if (!resolve) return { role: message.role, content: `[sticker:${name}]` }
    const sticker = resolve(name)
    return sticker ? { role: message.role, content: `[sticker:${sticker.name}]` } : null
  }

  const text =
    resolve && message.role === 'assistant'
      ? sanitizeStickerMarkers(message.content, resolve)
      : message.content
  const imageUrls = imageData?.get(message.id) ?? []

  const parts: ChatContentPart[] = []
  if (text.trim()) parts.push({ type: 'text', text })
  for (const url of imageUrls) {
    parts.push({ type: 'image_url', image_url: { url } })
  }
  if (parts.length === 0) return null

  const only = parts[0]
  if (parts.length === 1 && only.type === 'text') {
    return { role: message.role, content: only.text }
  }
  return { role: message.role, content: parts }
}

export function buildContextMessages(
  input: ContextInput
): ChatRequestMessage[] {
  const budget = input.budget ?? DEFAULT_CONTEXT_BUDGET
  const resolve =
    input.stickers && input.stickers.length > 0
      ? createStickerResolver(input.stickers)
      : null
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
    const converted = toRequestMessage(message, resolve, input.imageData)
    if (converted) eligible.push(converted)
  }

  const selected: ChatRequestMessage[] = []
  let used = 0
  for (let index = eligible.length - 1; index >= 0; index -= 1) {
    const message = eligible[index]
    const cost = contentTokens(message.content)
    if (selected.length > 0 && used + cost > historyBudget) break
    selected.unshift(message)
    used += cost
  }

  while (selected.length > 0 && selected[0].role === 'assistant') {
    selected.shift()
  }

  return systemText ? [{ role: 'system', content: systemText }, ...selected] : selected
}
