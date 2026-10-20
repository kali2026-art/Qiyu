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

export function pickMemoryContents(
  items: MemoryItem[],
  kind: MemoryKind,
  options: MemoryInjectOptions = {}
): string[] {
  const now = options.now ?? Date.now()
  const contents = items
    .filter((item) => item.kind === kind && isInjectable(item, now))
    .map((item) => ({
      item,
      score: searchScore(item, { query: options.query, now })
    }))
    .sort(
      (a, b) => b.score - a.score || b.item.updatedAt - a.item.updatedAt
    )
    .map((entry) => entry.item.content)

  while (
    contents.length > 1 &&
    estimateTokens(renderMemorySection(kind, contents)) >
      MEMORY_INJECT_TOKENS[kind]
  ) {
    contents.pop()
  }
  return contents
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
