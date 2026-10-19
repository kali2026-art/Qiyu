const FENCED_CODE = /```[^\n]*\n?([\s\S]*?)```/g

/**
 * 把一条 Markdown 消息转成适合写入记忆的纯文本。
 * 代码正文保留，图片丢弃，链接只保留文字。
 */
export function messagePlainText(content: string): string {
  return content
    .replace(FENCED_CODE, '$1')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/!\[[^\]\n]*\]\([^)\n]*\)/g, '')
    .replace(/\[([^\]\n]*)\]\([^)\n]*\)/g, '$1')
    .replace(/\[sticker:[^\]\n]*\]/gi, '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s{0,3}>\s?/gm, '')
    .replace(/^\s*(?:[-*+]|\d+\.)\s+/gm, '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/\*(.+?)\*/g, '$1')
    .replace(/~~(.+?)~~/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}
