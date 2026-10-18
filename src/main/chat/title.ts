import type { MessageKind } from '../../shared/types'

export const DEFAULT_CONVERSATION_TITLE = '新对话'

export function deriveTitle(input: {
  kind: MessageKind
  content: string
  stickerName?: string
}): string {
  if (input.kind === 'sticker') {
    return `表情包：${input.stickerName?.trim() || '未命名'}`
  }

  const normalized = input.content.replace(/\s+/g, ' ').trim()
  if (!normalized) return DEFAULT_CONVERSATION_TITLE
  return Array.from(normalized).slice(0, 30).join('')
}
