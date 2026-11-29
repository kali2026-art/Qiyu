const STICKER_TOKEN = /\[sticker:[^\]\n]{1,32}\]/gi
const FENCED_CODE = /```[\s\S]*?```/g
const INLINE_CODE = /`[^`\n]*`/g
const IMAGE_MARKDOWN = /!\[[^\]]*\]\([^)]*\)/g
const LINK_MARKDOWN = /\[([^\]]*)\]\([^)]*\)/g
const HTML_TAG = /<[^>\n]{1,40}>/g
const URL_PATTERN = /(?:https?:\/\/|www\.)[^\s)）]+/gi

const LINE_PREFIX = /^(?:#{1,6}\s*>?\s*|>+\s*|(?:[-*+]|\d+[.)、])\s+)/

/**
 * 把 Markdown / 表情包标记清洗成适合朗读的纯文本。
 * 主进程合成与渲染层字数判定共用。
 */
export function cleanVoiceText(input: string): string {
  if (!input) return ''

  let text = input
    .replace(FENCED_CODE, ' ')
    .replace(INLINE_CODE, ' ')
    .replace(STICKER_TOKEN, ' ')
    .replace(IMAGE_MARKDOWN, ' ')
    .replace(LINK_MARKDOWN, '$1')
    .replace(HTML_TAG, ' ')
    .replace(URL_PATTERN, ' ')

  text = text
    .split('\n')
    .map((line) => line.trim().replace(LINE_PREFIX, ''))
    .filter((line) => line.length > 0)
    .join('\n')

  text = text
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/\*([^*\n]+)\*/g, '$1')
    .replace(/[*_~`]+/g, '')
    .replace(/\|/g, ' ')

  text = text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => /[\p{L}\p{N}]/u.test(line))
    .join(' ')

  return text.replace(/\s+/g, ' ').trim()
}

/** 朗读字数：清洗后的非空白字符数 */
export function voiceTextLength(input: string): number {
  return Array.from(cleanVoiceText(input).replace(/\s+/g, '')).length
}

export function voiceMediaUrl(file: string): string {
  return `media://voice/${encodeURIComponent(file)}`
}
