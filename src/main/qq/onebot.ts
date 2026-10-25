import { QQ_TEXT_CHUNK_MAX, type QqConfig } from '../../shared/types'

export interface QqMessageSegment {
  type: string
  data?: Record<string, unknown>
}

export interface ParsedQqMessage {
  text: string
  mentionsSelf: boolean
}

const SEGMENT_PLACEHOLDERS: Record<string, string> = {
  image: '[图片]',
  record: '[语音]',
  video: '[视频]',
  file: '[文件]',
  face: '[表情]',
  mface: '[表情]',
  json: '[卡片]',
  xml: '[卡片]',
  forward: '[聊天记录]',
  markdown: '[卡片]',
  dice: '[骰子]',
  rps: '[猜拳]'
}

function placeholderOf(type: string): string {
  return SEGMENT_PLACEHOLDERS[type] ?? `[${type}]`
}

function decodeCqText(text: string): string {
  return text
    .replace(/&#91;/g, '[')
    .replace(/&#93;/g, ']')
    .replace(/&#44;/g, ',')
    .replace(/&amp;/g, '&')
}

function parseCqAttributes(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {}
  for (const part of raw.split(',')) {
    if (!part) continue
    const index = part.indexOf('=')
    if (index <= 0) continue
    attrs[part.slice(0, index)] = decodeCqText(part.slice(index + 1))
  }
  return attrs
}

function normalizeText(value: string): string {
  return value.replace(/[ \t]{2,}/g, ' ').replace(/\n{3,}/g, '\n\n').trim()
}

function parseCqString(raw: string, selfId: string): ParsedQqMessage {
  let text = ''
  let mentionsSelf = false
  let cursor = 0
  const pattern = /\[CQ:([A-Za-z0-9_.-]+)((?:,[^\]]*)?)\]/g

  for (let match = pattern.exec(raw); match; match = pattern.exec(raw)) {
    text += raw.slice(cursor, match.index)
    cursor = match.index + match[0].length
    const type = match[1]
    const attrs = parseCqAttributes(match[2].replace(/^,/, ''))

    if (type === 'at') {
      const qq = attrs.qq ?? ''
      if (qq === selfId) {
        mentionsSelf = true
      } else if (qq === 'all') {
        text += '@全体成员 '
      } else if (qq) {
        text += `@${qq} `
      }
      continue
    }
    if (type === 'reply') continue
    text += placeholderOf(type)
  }

  text += raw.slice(cursor)
  return { text: normalizeText(decodeCqText(text)), mentionsSelf }
}

function parseSegments(raw: QqMessageSegment[], selfId: string): ParsedQqMessage {
  let text = ''
  let mentionsSelf = false

  for (const segment of raw) {
    if (!segment || typeof segment.type !== 'string') continue
    const data = segment.data ?? {}
    if (segment.type === 'text') {
      if (typeof data.text === 'string') text += data.text
      continue
    }
    if (segment.type === 'at') {
      const qq = typeof data.qq === 'string' || typeof data.qq === 'number' ? String(data.qq) : ''
      if (qq === selfId) {
        mentionsSelf = true
      } else if (qq === 'all') {
        text += '@全体成员 '
      } else if (qq) {
        text += `@${qq} `
      }
      continue
    }
    if (segment.type === 'reply') continue
    text += placeholderOf(segment.type)
  }

  return { text: normalizeText(text), mentionsSelf }
}

/**
 * 把 OneBot 11 上报的 message 字段（CQ 码字符串或消息段数组）转成纯文本，
 * 同时判断群里是否 @ 了机器人。
 */
export function parseQqMessage(
  raw: unknown,
  selfId: string
): ParsedQqMessage {
  if (Array.isArray(raw)) return parseSegments(raw as QqMessageSegment[], selfId)
  if (typeof raw === 'string') return parseCqString(raw, selfId)
  return { text: '', mentionsSelf: false }
}

/** 按长度切分长回复，尽量在换行或空格处断开。 */
export function splitQqText(
  text: string,
  max: number = QQ_TEXT_CHUNK_MAX
): string[] {
  const value = text.trim()
  if (!value) return []
  if (value.length <= max) return [value]

  const chunks: string[] = []
  let rest = value
  while (rest.length > max) {
    const window = rest.slice(0, max)
    const candidates = [
      window.lastIndexOf('\n'),
      window.lastIndexOf(' '),
      window.lastIndexOf('，'),
      window.lastIndexOf('。')
    ]
    const cut = candidates.find((index) => index >= Math.floor(max * 0.5))
    const end = cut && cut > 0 ? cut + 1 : max
    chunks.push(rest.slice(0, end).trim())
    rest = rest.slice(end).trim()
  }
  if (rest) chunks.push(rest)
  return chunks.filter((chunk) => chunk.length > 0)
}

export interface OneBotResponse {
  status?: string
  retcode?: number
  message?: string
  wording?: string
}

/** 发给 OneBot 的消息段（如图片）。 */
export interface OneBotOutSegment {
  type: string
  data?: Record<string, unknown>
}

export type OneBotOutMessage = string | OneBotOutSegment[]

export class OneBotClient {
  constructor(private readonly getConfig: () => QqConfig) {}

  private async call(
    action: string,
    params: Record<string, unknown>
  ): Promise<void> {
    const config = this.getConfig()
    const headers: Record<string, string> = {
      'Content-Type': 'application/json'
    }
    if (config.accessToken) {
      headers.Authorization = `Bearer ${config.accessToken}`
    }

    const response = await fetch(`${config.apiBaseUrl}/${action}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(params),
      signal: AbortSignal.timeout(15_000)
    })
    if (!response.ok) {
      throw new Error(`NapCat 接口返回 HTTP ${response.status}`)
    }
    const data = (await response.json().catch(() => ({}))) as OneBotResponse
    if (typeof data.retcode === 'number' && data.retcode !== 0) {
      throw new Error(
        data.wording || data.message || `NapCat 返回错误码 ${data.retcode}`
      )
    }
  }

  async sendPrivate(userId: string, message: OneBotOutMessage): Promise<void> {
    await this.deliver('send_private_msg', { user_id: toNumberOrString(userId) }, message)
  }

  async sendGroup(groupId: string, message: OneBotOutMessage): Promise<void> {
    await this.deliver('send_group_msg', { group_id: toNumberOrString(groupId) }, message)
  }

  /** 文本按长度切分逐条发送；消息段数组（含图片）整体作为一条消息发送。 */
  private async deliver(
    action: string,
    base: Record<string, unknown>,
    message: OneBotOutMessage
  ): Promise<void> {
    if (typeof message === 'string') {
      for (const chunk of splitQqText(message)) {
        await this.call(action, { ...base, message: chunk })
      }
      return
    }
    await this.call(action, { ...base, message })
  }
}

function toNumberOrString(value: string): number | string {
  const num = Number(value)
  return Number.isSafeInteger(num) && num > 0 ? num : value
}
