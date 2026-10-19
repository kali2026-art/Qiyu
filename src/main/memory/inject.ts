import { estimateTokens } from '../../shared/tokens'
import {
  MEMORY_INJECT_TOKENS,
  type MemoryItem,
  type MemoryKind
} from '../../shared/types'

const HEADER =
  '以下为本会话已积累的记忆，仅供理解上下文，不要主动复述或逐条确认'

const LABELS: Record<MemoryKind, string> = {
  core: '【核心】',
  detail: '【细节】'
}

const ORDER: MemoryKind[] = ['core', 'detail']

export function renderMemorySection(
  kind: MemoryKind,
  contents: string[]
): string {
  return [LABELS[kind], ...contents.map((content) => `- ${content}`)].join('\n')
}

export function pickMemoryContents(
  items: MemoryItem[],
  kind: MemoryKind
): string[] {
  const contents = items
    .filter((item) => item.enabled && item.kind === kind)
    .slice()
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map((item) => item.content)

  while (
    contents.length > 1 &&
    estimateTokens(renderMemorySection(kind, contents)) >
      MEMORY_INJECT_TOKENS[kind]
  ) {
    contents.pop()
  }
  return contents
}

export function buildMemoryBlock(items: MemoryItem[]): string | null {
  const sections: string[] = []
  for (const kind of ORDER) {
    const contents = pickMemoryContents(items, kind)
    if (contents.length > 0) {
      sections.push(renderMemorySection(kind, contents))
    }
  }
  if (sections.length === 0) return null
  return [HEADER, ...sections].join('\n\n')
}
