import type { ChatRequestMessage, MemoryItem } from '../../shared/types'
import {
  isInjectable,
  jaccardSimilarity,
  memoryMeta,
  recallScore
} from './score'

export const MIRROR_CHECK_INTERVAL_TURNS = 20
export const CONTRADICTION_SIMILARITY_THRESHOLD = 0.35
export const CONTRADICTION_MIN_WEIGHT = 1.5
export const PERIODIC_CONTRADICTION_SAMPLE_PAIRS = 3

export interface ContradictionPair {
  a: MemoryItem
  b: MemoryItem
  similarity: number
}

/**
 * 周期镜面检查：在高权重、可注入的记忆里找措辞相近的对子，
 * 交给模型判断是否真的互相矛盾。标注「别主动提」的记忆不参与。
 */
export function pickContradictionPairs(
  items: MemoryItem[],
  now: number
): ContradictionPair[] {
  const candidates = items.filter(
    (item) =>
      item.sensitivity !== 'avoid' &&
      isInjectable(item, now) &&
      memoryMeta(item).weight >= CONTRADICTION_MIN_WEIGHT
  )

  const pairs: ContradictionPair[] = []
  for (let left = 0; left < candidates.length; left += 1) {
    for (let right = left + 1; right < candidates.length; right += 1) {
      const similarity = jaccardSimilarity(
        candidates[left].content,
        candidates[right].content
      )
      if (similarity < CONTRADICTION_SIMILARITY_THRESHOLD) continue
      pairs.push({ a: candidates[left], b: candidates[right], similarity })
    }
  }

  pairs.sort((left, right) => right.similarity - left.similarity)

  const used = new Set<string>()
  const result: ContradictionPair[] = []
  for (const pair of pairs) {
    if (result.length >= PERIODIC_CONTRADICTION_SAMPLE_PAIRS) break
    if (used.has(pair.a.id) || used.has(pair.b.id)) continue
    used.add(pair.a.id)
    used.add(pair.b.id)
    result.push(pair)
  }
  return result
}

const SYSTEM_PROMPT = [
  '你是记忆审校助手。下面给出若干对关于同一个人的记忆条目，请判断每一对是否互相矛盾。',
  '要求：',
  '1. 只输出 JSON 数组，不要输出解释、前后缀或代码块标记。',
  '2. 元素形如 {"pair":1,"contradictory":true}，pair 是记忆对的序号（从 1 开始）。',
  '3. 只有两条记忆不可能同时成立时才判为矛盾；措辞不同但意思一致、或描述不同方面，都不算矛盾。',
  '4. 每一对都要给出判断。'
].join('\n')

export function buildContradictionMessages(
  pairs: ContradictionPair[]
): ChatRequestMessage[] {
  const body = pairs
    .map(
      (pair, index) =>
        `记忆对 ${index + 1}：\nA. ${pair.a.content}\nB. ${pair.b.content}`
    )
    .join('\n\n')
  return [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: body }
  ]
}

/** 解析模型判断，返回与记忆对一一对应的矛盾标记；任一有效判断缺失时返回 null。 */
export function parseContradictionOutput(
  raw: string,
  pairCount: number
): boolean[] | null {
  const text = raw.trim()
  if (!text) return null

  let payload: unknown
  try {
    payload = JSON.parse(text)
  } catch {
    const fenced = text.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i)
    if (!fenced) return null
    try {
      payload = JSON.parse(fenced[1])
    } catch {
      return null
    }
  }

  if (!Array.isArray(payload)) return null

  const verdicts: boolean[] = new Array<boolean>(pairCount).fill(false)
  let seen = 0
  for (const entry of payload) {
    if (typeof entry !== 'object' || entry === null) continue
    const record = entry as Record<string, unknown>
    if (typeof record.pair !== 'number' || !Number.isInteger(record.pair)) continue
    if (record.pair < 1 || record.pair > pairCount) continue
    verdicts[record.pair - 1] = record.contradictory === true
    seen += 1
  }
  return seen > 0 ? verdicts : null
}

/** 矛盾对里该退役的一方：回忆分低者；打平时保留较新的。 */
export function weakerOfPair(pair: ContradictionPair, now: number): MemoryItem {
  const scoreA = recallScore(pair.a, now)
  const scoreB = recallScore(pair.b, now)
  if (scoreA !== scoreB) return scoreA < scoreB ? pair.a : pair.b
  return pair.a.updatedAt <= pair.b.updatedAt ? pair.a : pair.b
}
