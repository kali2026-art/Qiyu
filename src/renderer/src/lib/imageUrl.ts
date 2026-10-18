import type { ImageAttachment } from '@shared/types'

export function imageUrl(conversationId: string, image: ImageAttachment): string {
  return `media://images/${encodeURIComponent(conversationId)}/${encodeURIComponent(image.file)}`
}
