import { estimateTokens } from '../../shared/tokens'
import {
  MEMORY_INJECT_TOKENS,
  type KnowledgeTriple,
  type MemoryEpisode,
  type MemoryItem,
  type MemoryKind
} from '../../shared/types'
import { pickEpisodesForInjection } from './episode'
import { pickTriplesForInjection } from './knowledge'
import { isInjectable, searchScore } from './score'

const HEADER =
  '以下为本会话已积累的记忆，仅供理解上下文，不要主动复述或逐条确认'

const LABELS: Record<MemoryKind, string> = {
  core: '【核心】',
  detail: '【细节】'
}

const ORDER: MemoryKind[] = ['core', 'detail']

export interface MemoryInjectOptions {
  query?: string
  now?: number
  episodes?: MemoryEpisode[]
  triples?: KnowledgeTriple[]
}

export function renderMemorySection(
  kind: MemoryKind,
  contents: string[]
): string {
  return [LABELS[kind], ...contents.map((content) => `- ${content}`)].join('\n')
}

export function pickMemoryItems(
  items: MemoryItem[],
  kind: MemoryKind,
  options: MemoryInjectOptions = {}
): MemoryItem[] {
  const now = options.now ?? Date.now()
  const picked = items
    .filter((item) => item.kind === kind && isInjectable(item, now))
    .map((item) => ({
      item,
      score: searchScore(item, { query: options.query, now })
    }))
    .sort(
      (a, b) => b.score - a.score || b.item.updatedAt - a.item.updatedAt
    )
    .map((entry) => entry.item)

  while (
    picked.length > 1 &&
    estimateTokens(
      renderMemorySection(
        kind,
        picked.map((item) => item.content)
      )
    ) > MEMORY_INJECT_TOKENS[kind]
  ) {
    picked.pop()
  }
  return picked
}

export function pickMemoryContents(
  items: MemoryItem[],
  kind: MemoryKind,
  options: MemoryInjectOptions = {}
): string[] {
  return pickMemoryItems(items, kind, options).map((item) => item.content)
}

/** 本轮真正会被注入上下文的记忆 id，用于累加「被想起次数」 */
export function pickInjectedMemoryIds(
  items: MemoryItem[],
  options: MemoryInjectOptions = {}
): string[] {
  return ORDER.flatMap((kind) =>
    pickMemoryItems(items, kind, options).map((item) => item.id)
  )
}

export function buildMemoryBlock(
  items: MemoryItem[],
  options: MemoryInjectOptions = {}
): string | null {
  const sections: string[] = []
  for (const kind of ORDER) {
    const contents = pickMemoryContents(items, kind, options)
    if (contents.length > 0) {
      sections.push(renderMemorySection(kind, contents))
    }
  }

  const episodes = pickEpisodesForInjection(options.episodes ?? [], {
    query: options.query
  })
  if (episodes.length > 0) {
    sections.push(['【情节】', ...episodes.map((summary) => `- ${summary}`)].join('\n'))
  }

  const triples = pickTriplesForInjection(
    options.triples ?? [],
    options.query ?? ''
  )
  if (triples.length > 0) {
    sections.push(['【关系图谱】', ...triples.map((line) => `- ${line}`)].join('\n'))
  }

  if (sections.length === 0) return null
  return [HEADER, ...sections].join('\n\n')
}
