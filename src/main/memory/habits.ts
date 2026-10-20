import type { ChatMessage } from '../../shared/types'

/** 每 30 轮检测一次习惯 */
export const HABIT_DETECTION_INTERVAL_TURNS = 30
/** 至少积累 12 条用户消息才给出结论 */
export const HABIT_MIN_SAMPLES = 12
/** 某个时段占比达到 60% 才算习惯 */
export const HABIT_TIME_SHARE = 0.6
/** 某个星期占比达到 50% 且至少 6 次才算习惯 */
export const HABIT_WEEKDAY_SHARE = 0.5
export const HABIT_WEEKDAY_MIN = 6
export const HABIT_CONTENT_PREFIX = '习惯观察：'
export const HABIT_MEMORY_WEIGHT = 2.5

interface TimeBucket {
  label: string
  start: number
  end: number
}

export const HABIT_TIME_BUCKETS: TimeBucket[] = [
  { label: '深夜', start: 0, end: 5 },
  { label: '上午', start: 6, end: 11 },
  { label: '下午', start: 12, end: 17 },
  { label: '晚上', start: 18, end: 23 }
]

const WEEKDAY_LABELS = [
  '周日',
  '周一',
  '周二',
  '周三',
  '周四',
  '周五',
  '周六'
]

export function shouldDetectHabits(completed: number): boolean {
  return completed > 0 && completed % HABIT_DETECTION_INTERVAL_TURNS === 0
}

/**
 * 纯统计检测：看用户消息的本地时间落在哪个时段 / 星期。
 * 不调用模型，样本不足或没有明显倾向时返回空数组。
 */
export function detectHabits(messages: ChatMessage[]): string[] {
  const samples = messages.filter(
    (message) =>
      message.role === 'user' &&
      message.kind === 'text' &&
      Number.isFinite(message.createdAt) &&
      message.createdAt > 0
  )
  if (samples.length < HABIT_MIN_SAMPLES) return []

  const dates = samples.map((message) => new Date(message.createdAt))
  const total = dates.length
  const habits: string[] = []

  const hourCounts = new Map<string, number>()
  for (const date of dates) {
    const hour = date.getHours()
    const bucket = HABIT_TIME_BUCKETS.find(
      (item) => hour >= item.start && hour <= item.end
    )
    if (!bucket) continue
    hourCounts.set(bucket.label, (hourCounts.get(bucket.label) ?? 0) + 1)
  }

  let bestBucket: TimeBucket | null = null
  let bestCount = 0
  for (const bucket of HABIT_TIME_BUCKETS) {
    const count = hourCounts.get(bucket.label) ?? 0
    if (count > bestCount) {
      bestBucket = bucket
      bestCount = count
    }
  }
  if (bestBucket && bestCount / total >= HABIT_TIME_SHARE) {
    habits.push(
      `${HABIT_CONTENT_PREFIX}用户常在${bestBucket.label} ${bestBucket.start}–${bestBucket.end} 点发消息（${bestCount}/${total}）。`
    )
  }

  const weekdays = new Array<number>(7).fill(0)
  for (const date of dates) weekdays[date.getDay()] += 1

  let bestWeekday = -1
  let bestWeekdayCount = 0
  weekdays.forEach((count, index) => {
    if (count > bestWeekdayCount) {
      bestWeekday = index
      bestWeekdayCount = count
    }
  })
  if (
    bestWeekday >= 0 &&
    bestWeekdayCount >= HABIT_WEEKDAY_MIN &&
    bestWeekdayCount / total >= HABIT_WEEKDAY_SHARE
  ) {
    habits.push(
      `${HABIT_CONTENT_PREFIX}用户常在${WEEKDAY_LABELS[bestWeekday]}发消息（${bestWeekdayCount}/${total}）。`
    )
  }

  return habits
}
