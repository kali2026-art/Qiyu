import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type {
  ConversationSummary,
  MemoryKind,
  MemoryRebuildResult
} from '../../shared/types'
import {
  MEMORY_DOMAINS,
  UNCATEGORIZED_LABEL,
  type MemoryDomainId,
  type MemorySubcategoryId
} from '../../shared/memory-taxonomy'
import { normalizeMemoryContent } from '../../shared/memory'
import type { ConfigStore } from '../storage/config'
import type { ConversationRepo } from '../storage/conversations'
import { MEMORY_ARCHIVE_DIR } from './archive'
import type { ArchiveSnapshotEntry, MemoryStore } from './store'

export interface RebuildMemoryIndexDeps {
  dataDir: string
  memoryStore: Pick<MemoryStore, 'readAll' | 'applyArchiveSnapshot'>
  repo?: Pick<ConversationRepo, 'list'>
  configStore?: Pick<ConfigStore, 'getAllPersonas'>
}

interface ParsedEntry {
  content: string
  kind: MemoryKind
  domain?: MemoryDomainId
  subcategory?: MemorySubcategoryId
  conversationId: string | null
  conversationTitle: string | null
  personaName: string | null
  avoid: boolean
}

interface ResolveContext {
  byId: Map<string, ConversationSummary>
  byTitle: Map<string, ConversationSummary[]>
  personaByName: Map<string, string>
  repoProvided: boolean
}

interface SnapshotBucket {
  conversationId: string
  personaId: string | null
  entries: ArchiveSnapshotEntry[]
}

const DOMAIN_BY_LABEL = new Map<string, MemoryDomainId>(
  MEMORY_DOMAINS.map((domain) => [domain.label, domain.id])
)

const SUBCATEGORY_BY_LABEL = new Map<string, MemorySubcategoryId>(
  MEMORY_DOMAINS.flatMap((domain) =>
    domain.subcategories.map(
      (subcategory) => [subcategory.label, subcategory.id] as const
    )
  )
)

let tail: Promise<unknown> = Promise.resolve()

export function rebuildMemoryIndex(
  deps: RebuildMemoryIndexDeps
): Promise<MemoryRebuildResult> {
  const run = (): Promise<MemoryRebuildResult> => doRebuild(deps)
  const next = tail.then(run, run)
  tail = next.catch(() => undefined)
  return next
}

function emptyResult(dir: string, message: string): MemoryRebuildResult {
  return {
    ok: false,
    dir,
    added: 0,
    updated: 0,
    removed: 0,
    skipped: 0,
    filesChanged: 0,
    message
  }
}

async function doRebuild(
  deps: RebuildMemoryIndexDeps
): Promise<MemoryRebuildResult> {
  const dir = join(deps.dataDir, MEMORY_ARCHIVE_DIR)
  const parsed = await readArchive(dir)
  if (!parsed) {
    return emptyResult(dir, '还没有生成记忆档案，请先导出档案')
  }

  const files = await deps.memoryStore.readAll()
  const activeCount = files.reduce(
    (total, file) =>
      total +
      (file.corrupted
        ? 0
        : file.memory.items.filter(
            (item) => item.enabled && item.status !== 'retired'
          ).length),
    0
  )

  if (parsed.length === 0) {
    if (activeCount > 0) {
      return emptyResult(dir, '档案里没有可识别的记忆，已取消重建')
    }
    return {
      ok: true,
      dir,
      added: 0,
      updated: 0,
      removed: 0,
      skipped: 0,
      filesChanged: 0,
      message: '档案里没有可识别的记忆'
    }
  }

  const context = await buildResolveContext(deps)
  const archiveByKey = new Map<string, ParsedEntry>()
  for (const entry of parsed) {
    const key = entry.content.toLowerCase()
    if (!archiveByKey.has(key)) archiveByKey.set(key, entry)
  }

  const existingKeys = new Set<string>()
  for (const file of files) {
    if (file.corrupted) continue
    for (const item of file.memory.items) {
      existingKeys.add(item.content.toLowerCase())
    }
  }

  const buckets = new Map<string, SnapshotBucket>()
  const bucketOf = (
    conversationId: string,
    personaId: string | null
  ): SnapshotBucket => {
    const key = `${conversationId}\u0000${personaId ?? ''}`
    const existing = buckets.get(key)
    if (existing) return existing
    const bucket: SnapshotBucket = { conversationId, personaId, entries: [] }
    buckets.set(key, bucket)
    return bucket
  }

  for (const file of files) {
    if (file.corrupted) continue
    const bucket = bucketOf(file.conversationId, file.memory.personaId)
    for (const item of file.memory.items) {
      if (!item.enabled || item.status === 'retired') continue
      const archived = archiveByKey.get(item.content.toLowerCase())
      if (!archived) continue
      bucket.entries.push({ kind: archived.kind, content: item.content })
    }
  }

  let skipped = 0
  for (const entry of parsed) {
    if (existingKeys.has(entry.content.toLowerCase())) continue
    const target = resolveTarget(entry, context)
    if (!target) {
      skipped += 1
      continue
    }
    bucketOf(target.conversationId, target.personaId).entries.push({
      kind: entry.kind,
      content: entry.content,
      ...(entry.domain ? { domain: entry.domain } : {}),
      ...(entry.subcategory ? { subcategory: entry.subcategory } : {}),
      ...(entry.avoid ? { sensitivity: 'avoid' as const } : {})
    })
  }

  let added = 0
  let updated = 0
  let removed = 0
  let filesChanged = 0

  for (const bucket of buckets.values()) {
    const result = await deps.memoryStore.applyArchiveSnapshot({
      conversationId: bucket.conversationId,
      personaId: bucket.personaId,
      entries: bucket.entries
    })
    added += result.added
    updated += result.updated
    removed += result.removed
    skipped += result.skipped
    if (result.changed) filesChanged += 1
  }

  return {
    ok: true,
    dir,
    added,
    updated,
    removed,
    skipped,
    filesChanged
  }
}

/**
 * 读取档案目录：只解析「领域目录 / 子类文件.md」。
 * README、核心记忆精选等根级文件不参与重建，避免重复条目。
 */
async function readArchive(dir: string): Promise<ParsedEntry[] | null> {
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch {
    return null
  }

  const parsed: ParsedEntry[] = []

  for (const domainEntry of entries) {
    if (!domainEntry.isDirectory()) continue
    const domain = DOMAIN_BY_LABEL.get(domainEntry.name)

    let files
    try {
      files = await readdir(join(dir, domainEntry.name), { withFileTypes: true })
    } catch {
      continue
    }

    for (const file of files) {
      if (!file.isFile() || !file.name.endsWith('.md')) continue
      const subcategoryLabel = file.name.slice(0, -'.md'.length)
      const subcategory =
        subcategoryLabel === UNCATEGORIZED_LABEL
          ? undefined
          : SUBCATEGORY_BY_LABEL.get(subcategoryLabel)

      const content = await readText(join(dir, domainEntry.name, file.name))
      if (content === null) continue
      parsed.push(...parseMarkdown(content, domain, subcategory))
    }
  }

  return parsed
}

async function readText(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8')
  } catch {
    return null
  }
}

function parseMarkdown(
  text: string,
  domain: MemoryDomainId | undefined,
  subcategory: MemorySubcategoryId | undefined
): ParsedEntry[] {
  const entries: ParsedEntry[] = []
  let section: MemoryKind | 'retired' | null = null
  let current: ParsedEntry | null = null

  for (const line of text.split(/\r?\n/)) {
    const heading = /^##\s+(.+)$/.exec(line)
    if (heading) {
      const title = heading[1].trim()
      current = null
      if (title === '核心记忆') section = 'core'
      else if (title === '细节记忆') section = 'detail'
      else if (title === '已退役') section = 'retired'
      else section = null
      continue
    }

    if (section !== 'core' && section !== 'detail') continue

    const meta = /^\s+-\s+(.*)$/.exec(line)
    if (meta) {
      if (current) applyMeta(current, meta[1])
      continue
    }

    const item = /^-\s+(?:★\s+)?(.*)$/.exec(line)
    if (!item) continue

    const content = normalizeMemoryContent(item[1])
    if (!content) {
      current = null
      continue
    }
    current = {
      content,
      kind: line.startsWith('- ★') ? 'core' : section === 'core' ? 'core' : 'detail',
      ...(domain ? { domain } : {}),
      ...(subcategory ? { subcategory } : {}),
      conversationId: null,
      conversationTitle: null,
      personaName: null,
      avoid: false
    }
    entries.push(current)
  }

  return entries
}

function applyMeta(entry: ParsedEntry, text: string): void {
  const title = /会话「([^」]+)」/.exec(text)
  if (title) {
    entry.conversationTitle = title[1].trim() || null
  } else {
    const raw = /会话\s+([^\s·]+)/.exec(text)
    if (raw) entry.conversationId = raw[1].trim() || null
  }

  const persona = /人格\s+([^·]+)/.exec(text)
  if (persona) entry.personaName = persona[1].trim() || null

  if (text.includes('不主动提起')) entry.avoid = true
}

async function buildResolveContext(
  deps: RebuildMemoryIndexDeps
): Promise<ResolveContext> {
  let summaries: ConversationSummary[] = []
  if (deps.repo) {
    try {
      summaries = await deps.repo.list()
    } catch {
      summaries = []
    }
  }

  const byId = new Map<string, ConversationSummary>()
  const byTitle = new Map<string, ConversationSummary[]>()
  for (const summary of summaries) {
    byId.set(summary.id, summary)
    const list = byTitle.get(summary.title) ?? []
    list.push(summary)
    byTitle.set(summary.title, list)
  }

  const personaByName = new Map<string, string>()
  if (deps.configStore) {
    for (const persona of deps.configStore.getAllPersonas()) {
      if (!persona.name) continue
      if (!personaByName.has(persona.name)) personaByName.set(persona.name, persona.id)
    }
  }

  return {
    byId,
    byTitle,
    personaByName,
    repoProvided: Boolean(deps.repo)
  }
}

function resolveTarget(
  entry: ParsedEntry,
  context: ResolveContext
): { conversationId: string; personaId: string | null } | null {
  let summary: ConversationSummary | null = null

  if (entry.conversationTitle) {
    const candidates = context.byTitle.get(entry.conversationTitle) ?? []
    if (candidates.length === 1) {
      summary = candidates[0]
    } else if (candidates.length > 1) {
      const personaId = entry.personaName
        ? context.personaByName.get(entry.personaName)
        : undefined
      const matched = personaId
        ? candidates.filter((item) => item.personaId === personaId)
        : []
      if (matched.length === 1) summary = matched[0]
    }
  } else if (entry.conversationId) {
    summary = context.byId.get(entry.conversationId) ?? null
  }

  if (!summary) {
    // 没有会话档案信息时，仍允许直接把内容写进会话 id（档案由本应用导出时才成立）
    if (entry.conversationId && !context.repoProvided) {
      return {
        conversationId: entry.conversationId,
        personaId: entry.personaName
          ? context.personaByName.get(entry.personaName) ?? null
          : null
      }
    }
    return null
  }

  const personaId = entry.personaName
    ? context.personaByName.get(entry.personaName) ?? summary.personaId
    : summary.personaId

  return { conversationId: summary.id, personaId }
}
