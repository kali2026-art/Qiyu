import type { ChatRequestMessage, KnowledgeTriple } from '../../shared/types'
import {
  clampMemoryNumber,
  memoryContentLength,
  normalizeMemoryContent
} from '../../shared/memory'

export const KG_QUERY_MAX_TRIPLES = 8
export const KG_CHAR_BUDGET = 800
export const KG_ENTITY_MATCH_WEIGHT = 3
export const KG_KEYWORD_MATCH_WEIGHT = 1
export const KG_EXTRACTION_INTERVAL_TURNS = 10
export const KG_EXTRACTION_MAX_TRIPLES = 8
export const KG_EXTRACTION_MAX_FACTS = 10
export const KG_MAX_TRIPLES = 200
export const KG_MAX_WEIGHT = 5
export const KG_MERGE_WEIGHT_BONUS = 0.5

const KG_ENTITY_MAX_CHARS = 20
const KG_RELATION_MAX_CHARS = 12

export interface TripleDraft {
  subject: string
  relation: string
  object: string
  weight?: number
}

export function tripleKeyOf(
  triple: Pick<KnowledgeTriple, 'subject' | 'relation' | 'object'>
): string {
  return [triple.subject, triple.relation, triple.object]
    .map((part) => normalizeMemoryContent(part).toLowerCase())
    .join('|')
}

const SYSTEM_PROMPT = [
  '你是知识图谱助手。请从下面的记忆条目中抽取实体-关系三元组。',
  '要求：',
  '1. 只输出 JSON 数组，不要输出解释、前后缀或代码块标记。',
  '2. 元素形如 {"subject":"妈妈","relation":"生日是","object":"10月16日","weight":2}。',
  '3. subject 是具体实体（人、宠物、地点、项目等），relation 是短关系词，object 是关系指向的值或实体。',
  '4. weight 是 0 到 4 的重要性，可省略，默认 1。',
  `5. 最多 ${KG_EXTRACTION_MAX_TRIPLES} 条；只抽取条目中明确存在的实体关系，不要编造；无法抽取时输出 []。`
].join('\n')

export function buildTripleExtractionMessages(
  facts: string[]
): ChatRequestMessage[] {
  return [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: facts.map((fact) => `- ${fact}`).join('\n') }
  ]
}

export function parseTripleOutput(raw: string): TripleDraft[] | null {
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

  const triples: TripleDraft[] = []
  const seen = new Set<string>()
  for (const entry of payload) {
    if (triples.length >= KG_EXTRACTION_MAX_TRIPLES) break
    if (typeof entry !== 'object' || entry === null) continue
    const record = entry as Record<string, unknown>
    if (
      typeof record.subject !== 'string' ||
      typeof record.relation !== 'string' ||
      typeof record.object !== 'string'
    ) {
      continue
    }

    const subject = normalizeMemoryContent(record.subject)
    const relation = normalizeMemoryContent(record.relation)
    const object = normalizeMemoryContent(record.object)
    if (!subject || !relation || !object) continue
    if (
      memoryContentLength(subject) > KG_ENTITY_MAX_CHARS ||
      memoryContentLength(object) > KG_ENTITY_MAX_CHARS ||
      memoryContentLength(relation) > KG_RELATION_MAX_CHARS
    ) {
      continue
    }

    const draft: TripleDraft = { subject, relation, object }
    const key = tripleKeyOf(draft)
    if (seen.has(key)) continue
    seen.add(key)

    const weight = clampMemoryNumber(record.weight, 0, KG_MAX_WEIGHT)
    if (weight !== undefined) draft.weight = weight
    triples.push(draft)
  }

  return triples.length > 0 ? triples : null
}

export interface MergeTriplesResult {
  triples: KnowledgeTriple[]
  added: number
  bumped: number
}

/** 合并新抽取的三元组：完全同键的刷新时间并加权，超出容量时淘汰权重最低、最旧的。 */
export function mergeTriples(input: {
  existing: KnowledgeTriple[]
  incoming: TripleDraft[]
  now: number
  createId: () => string
}): MergeTriplesResult {
  const next = input.existing.map((triple) => ({ ...triple }))
  const indexByKey = new Map<string, number>()
  next.forEach((triple, index) => indexByKey.set(tripleKeyOf(triple), index))

  let added = 0
  let bumped = 0
  for (const draft of input.incoming) {
    const key = tripleKeyOf(draft)
    const index = indexByKey.get(key)
    if (index !== undefined) {
      const current = next[index]
      next[index] = {
        ...current,
        weight: Math.min(
          KG_MAX_WEIGHT,
          Math.max(current.weight, draft.weight ?? 1) + KG_MERGE_WEIGHT_BONUS
        ),
        updatedAt: input.now
      }
      bumped += 1
      continue
    }
    next.push({
      id: input.createId(),
      subject: draft.subject,
      relation: draft.relation,
      object: draft.object,
      weight: draft.weight ?? 1,
      createdAt: input.now,
      updatedAt: input.now
    })
    indexByKey.set(key, next.length - 1)
    added += 1
  }

  if (next.length > KG_MAX_TRIPLES) {
    const order = next
      .map((triple, index) => ({ triple, index }))
      .sort(
        (left, right) =>
          left.triple.weight - right.triple.weight ||
          left.triple.updatedAt - right.triple.updatedAt
      )
    const removed = new Set(
      order.slice(0, next.length - KG_MAX_TRIPLES).map((entry) => entry.index)
    )
    return {
      triples: next.filter((_, index) => !removed.has(index)),
      added,
      bumped
    }
  }

  return { triples: next, added, bumped }
}

/** 查询打分：实体名直接命中算 3 分，仅关键词擦边算 1 分。 */
export function scoreTripleForQuery(
  triple: KnowledgeTriple,
  query: string
): number {
  const text = normalizeMemoryContent(query).toLowerCase()
  if (!text) return 0

  let score = 0
  for (const entity of [triple.subject, triple.object]) {
    const normalized = entity.toLowerCase()
    if (memoryContentLength(normalized) >= 2 && text.includes(normalized)) {
      score += KG_ENTITY_MATCH_WEIGHT
    }
  }
  if (score > 0) return score

  const whole =
    `${triple.subject}${triple.relation}${triple.object}`.toLowerCase()
  const chars = Array.from(whole)
  for (let index = 0; index < chars.length - 1; index += 1) {
    if (text.includes(chars[index] + chars[index + 1])) {
      return KG_KEYWORD_MATCH_WEIGHT
    }
  }
  return 0
}

export function renderTriple(triple: KnowledgeTriple): string {
  return `${triple.subject} · ${triple.relation} · ${triple.object}`
}

/** 一跳查询：只注入与当前话题相关的三元组，最多 8 条、800 字。 */
export function pickTriplesForInjection(
  triples: KnowledgeTriple[],
  query: string
): string[] {
  const picked = triples
    .map((triple) => ({ triple, score: scoreTripleForQuery(triple, query) }))
    .filter((entry) => entry.score > 0)
    .sort(
      (left, right) =>
        right.score - left.score ||
        right.triple.weight - left.triple.weight ||
        right.triple.updatedAt - left.triple.updatedAt
    )
    .slice(0, KG_QUERY_MAX_TRIPLES)
    .map((entry) => renderTriple(entry.triple))

  const totalChars = (list: string[]): number =>
    list.reduce((total, entry) => total + memoryContentLength(entry) + 2, 0)
  while (picked.length > 1 && totalChars(picked) > KG_CHAR_BUDGET) {
    picked.pop()
  }
  return picked
}
