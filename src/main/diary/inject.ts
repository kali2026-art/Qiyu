import type { DiaryEntry } from '../../shared/types'
import { localDateKey } from './digest'

const DAY_MS = 24 * 60 * 60 * 1000
/** 每篇日记注入时的最大字数。 */
export const DIARY_INJECT_ENTRY_CHARS = 300
/** 日记注入块的最大字数。 */
export const DIARY_INJECT_MAX_CHARS = 600
/** 只注入最近若干天内的日记。 */
export const DIARY_INJECT_MAX_AGE_DAYS = 7
/** 最多注入的篇数。 */
export const DIARY_INJECT_MAX_ENTRIES = 2

const HEADER = [
  '【最近的日记】',
  '以下是你最近写下的日记，仅供保持叙事连续，不要主动复述或提及日记本身。'
].join('\n')

function formatDate(date: string): string {
  const [year, month, day] = date.split('-').map(Number)
  return `${year}年${month}月${day}日`
}

function render(entry: DiaryEntry): string {
  const content = Array.from(entry.content)
    .slice(0, DIARY_INJECT_ENTRY_CHARS)
    .join('')
  return `${formatDate(entry.date)} ${entry.title}\n${content}`
}

/** 组装最近的日记注入块；没有可注入内容时返回 null。 */
export function buildDiaryBlock(
  entries: DiaryEntry[],
  now = Date.now()
): string | null {
  const since = localDateKey(now - (DIARY_INJECT_MAX_AGE_DAYS - 1) * DAY_MS)
  const recent = [...entries]
    .filter((entry) => entry.date >= since)
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, DIARY_INJECT_MAX_ENTRIES)

  if (recent.length === 0) return null

  let body = recent.map(render).join('\n\n')
  if (Array.from(body).length > DIARY_INJECT_MAX_CHARS) {
    body = render(recent[0])
  }
  return `${HEADER}\n\n${body}`
}
