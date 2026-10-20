import type { ChatRequestMessage, MemoryItem } from '../../shared/types'
import { MEMORY_CONTENT_LIMITS } from '../../shared/types'
import {
  clampMemoryNumber,
  memoryContentLength,
  normalizeMemoryContent,
  normalizeTriggers
} from '../../shared/memory'
import { isInjectable, recallScore } from './score'

export const CONSOLIDATION_INTERVAL_TURNS = 30
export const CONSOLIDATION_MIN_FACTS = 6
export const CONSOLIDATION_MAX_FACTS_INPUT = 30
export const CONSOLIDATION_MAX_INSIGHTS = 4
export const CONSOLIDATION_INSIGHT_WEIGHT = 4.0
export const CONSOLIDATION_INSIGHT_CONFIDENCE = 0.85

export interface ConsolidationInsight {
  content: string
  emotion?: number
  triggers?: string[]
}

const SYSTEM_PROMPT = [
  '你是记忆整合助手。下面是一个人的长期记忆条目，请把它们提炼成少量更抽象、更稳定的洞察。',
  '要求：',
  '1. 只输出 JSON 数组，不要输出解释、前后缀或代码块标记。',
  '2. 元素形如 {"content":"...","emotion":0.6,"triggers":["关键词"]}，emotion 与 triggers 可省略。',
  '3. 每条洞察必须是单句陈述，不要换行，要能由多条原始记忆归纳得出，不要编造。',
  '4. 不要照抄某一条原始记忆，要写跨条目的共性或结论。',
  '5. 最多 4 条；无法归纳时输出 []。'
].join('\n')

export function shouldConsolidate(
  completedTurns: number,
  lastConsolidatedTurn: number | undefined,
  activeFactCount: number
): boolean {
  if (activeFactCount < CONSOLIDATION_MIN_FACTS) return false
  return (
    completedTurns - (lastConsolidatedTurn ?? 0) >= CONSOLIDATION_INTERVAL_TURNS
  )
}

/** 按当前回忆分挑出最值得参与整合的事实，并记录其 id 供溯源。 */
export function pickConsolidationFacts(
  items: MemoryItem[],
  now: number
): MemoryItem[] {
  return items
    .filter((item) => isInjectable(item, now))
    .map((item) => ({ item, score: recallScore(item, now) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, CONSOLIDATION_MAX_FACTS_INPUT)
    .map((entry) => entry.item)
}

export function buildConsolidationMessages(
  facts: MemoryItem[]
): ChatRequestMessage[] {
  return [
    { role: 'system', content: SYSTEM_PROMPT },
    {
      role: 'user',
      content: ['已有记忆：', ...facts.map((fact) => `- ${fact.content}`)].join(
        '\n'
      )
    }
  ]
}

export function parseConsolidationOutput(
  raw: string
): ConsolidationInsight[] | null {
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

  if (!Array.isArray(payload) || payload.length === 0) return null

  const insights: ConsolidationInsight[] = []
  const seen = new Set<string>()
  for (const entry of payload) {
    if (insights.length >= CONSOLIDATION_MAX_INSIGHTS) break
    if (typeof entry !== 'object' || entry === null) continue
    const record = entry as Record<string, unknown>
    if (typeof record.content !== 'string') continue

    const content = normalizeMemoryContent(record.content)
    if (!content) continue
    if (memoryContentLength(content) > MEMORY_CONTENT_LIMITS.core) continue

    const key = content.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)

    const emotion = clampMemoryNumber(record.emotion, 0, 1)
    const triggers = normalizeTriggers(record.triggers)
    const insight: ConsolidationInsight = { content }
    if (emotion !== undefined) insight.emotion = emotion
    if (triggers !== undefined) insight.triggers = triggers
    insights.push(insight)
  }

  return insights.length > 0 ? insights : null
}
