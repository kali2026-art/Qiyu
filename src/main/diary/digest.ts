import type { ChatMessage } from '../../shared/types'

export interface DiarySourceConversation {
  id: string
  personaId: string | null
  messages: ChatMessage[]
}

export interface DiaryMessage {
  role: 'user' | 'assistant'
  content: string
  createdAt: number
  conversationId: string
}

/** 单条消息在摘要中的最大字数。 */
export const DIARY_MESSAGE_MAX_CHARS = 300
/** 整份摘要的最大字数。 */
export const DIARY_DIGEST_MAX_CHARS = 4000
/** 少于该条数的有效对话不生成日记。 */
export const DIARY_MIN_MESSAGES = 2

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

/** 以本地时区把时间戳转成 YYYY-MM-DD。 */
export function localDateKey(timestamp: number): string {
  const date = new Date(timestamp)
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function localTimeKey(timestamp: number): string {
  const date = new Date(timestamp)
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function clip(text: string, max: number): string {
  const chars = Array.from(text)
  if (chars.length <= max) return text
  return `${chars.slice(0, max - 1).join('')}…`
}

/** 汇总某人格在指定日期内的有效文本消息，按时间升序。 */
export function collectDayMessages(
  conversations: DiarySourceConversation[],
  personaId: string | null,
  date: string
): DiaryMessage[] {
  const result: DiaryMessage[] = []
  for (const conversation of conversations) {
    if (conversation.personaId !== personaId) continue
    for (const message of conversation.messages) {
      if (message.kind !== 'text') continue
      if (message.status !== 'done') continue
      if (message.role !== 'user' && message.role !== 'assistant') continue
      const content = message.content.trim()
      if (!content) continue
      if (localDateKey(message.createdAt) !== date) continue
      result.push({
        role: message.role,
        content,
        createdAt: message.createdAt,
        conversationId: conversation.id
      })
    }
  }
  return result.sort(
    (a, b) =>
      a.createdAt - b.createdAt ||
      a.conversationId.localeCompare(b.conversationId)
  )
}

function render(messages: DiaryMessage[]): string {
  return messages
    .map((message) => {
      const speaker = message.role === 'user' ? '用户' : '人格'
      return `${localTimeKey(message.createdAt)} ${speaker}：${clip(
        message.content,
        DIARY_MESSAGE_MAX_CHARS
      )}`
    })
    .join('\n')
}

/** 逐轮折半采样，尽量保留首尾与均匀分布。 */
function sample(messages: DiaryMessage[]): DiaryMessage[] {
  if (messages.length <= 2) return messages
  const result: DiaryMessage[] = []
  for (let index = 0; index < messages.length; index += 1) {
    if (index === 0 || index === messages.length - 1 || index % 2 === 0) {
      result.push(messages[index])
    }
  }
  return result.length < messages.length ? result : messages
}

/** 把当日消息压成可供模型阅读的摘要，超长时均匀采样。 */
export function buildDiaryDigest(messages: DiaryMessage[]): string {
  let current = messages
  let text = render(current)
  while (
    Array.from(text).length > DIARY_DIGEST_MAX_CHARS &&
    current.length > 2
  ) {
    const next = sample(current)
    if (next.length === current.length) break
    current = next
    text = render(current)
  }
  return text
}

/** 至少两条消息且包含用户发言，才值得写入日记。 */
export function meetsDiaryThreshold(messages: DiaryMessage[]): boolean {
  return (
    messages.length >= DIARY_MIN_MESSAGES &&
    messages.some((message) => message.role === 'user')
  )
}
