import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { MemoryArchiveResult, MemoryItem } from '../../shared/types'
import {
  MEMORY_DOMAINS,
  memoryDomainLabel,
  memorySubcategoryLabel
} from '../../shared/memory-taxonomy'
import type { ConfigStore } from '../storage/config'
import type { ConversationRepo } from '../storage/conversations'
import { ensureDir, removeIfExists } from '../storage/fs'
import type { MemoryFileEntry, MemoryStore } from './store'
import { memoryLifecycle, memoryMeta, type MemoryLifecycle } from './score'

export const MEMORY_ARCHIVE_DIR = 'memory-archive'

export interface ExportMemoryArchiveDeps {
  dataDir: string
  memoryStore: Pick<MemoryStore, 'readAll'>
  repo?: Pick<ConversationRepo, 'list'>
  configStore?: Pick<ConfigStore, 'getPersona'>
  now?: () => number
}

interface ArchiveEntry {
  item: MemoryItem
  conversationId: string
  conversationTitle: string | null
  personaName: string | null
  lifecycle: MemoryLifecycle
}

interface ArchiveGroup {
  domain: string | null
  subcategory: string | null
  entries: ArchiveEntry[]
}

let tail: Promise<unknown> = Promise.resolve()

export function exportMemoryArchive(
  deps: ExportMemoryArchiveDeps
): Promise<MemoryArchiveResult> {
  const run = (): Promise<MemoryArchiveResult> => doExport(deps)
  const next = tail.then(run, run)
  tail = next.catch(() => undefined)
  return next
}

async function doExport(
  deps: ExportMemoryArchiveDeps
): Promise<MemoryArchiveResult> {
  const exportedAt = (deps.now ?? Date.now)()
  const dir = join(deps.dataDir, MEMORY_ARCHIVE_DIR)

  const titles = await loadConversationTitles(deps)
  const files = await deps.memoryStore.readAll()
  const entries = dedupeEntries(
    collectEntries(
      files,
      titles,
      (personaId) => {
        if (!personaId || !deps.configStore) return null
        return deps.configStore.getPersona(personaId)?.name ?? null
      },
      exportedAt
    )
  )
  const activeEntries = entries.filter((entry) => entry.lifecycle === 'active')
  const retiredEntries = entries.filter((entry) => entry.lifecycle === 'retired')
  const groups = groupEntries(entries)

  await removeIfExists(dir)
  await ensureDir(dir)

  let filesWritten = 0
  for (const group of groups) {
    const domainLabel = memoryDomainLabel(group.domain)
    const subcategoryLabel = memorySubcategoryLabel(group.subcategory)
    await writeMarkdown(
      join(dir, domainLabel),
      `${subcategoryLabel}.md`,
      renderGroup(group, exportedAt)
    )
    filesWritten += 1
  }

  const coreEntries = activeEntries
    .filter((entry) => entry.item.kind === 'core')
    .sort((a, b) => b.item.updatedAt - a.item.updatedAt)

  await writeMarkdown(dir, '核心记忆精选.md', renderCore(coreEntries))
  await writeMarkdown(
    dir,
    'README.md',
    renderReadme(groups, activeEntries, retiredEntries.length, exportedAt)
  )
  filesWritten += 2

  await writeFile(
    join(dir, '_meta.json'),
    JSON.stringify(
      {
        version: 1,
        lastExportAt: exportedAt,
        conversationCount: countConversations(activeEntries),
        itemCount: activeEntries.length,
        coreCount: coreEntries.length,
        retiredCount: retiredEntries.length,
        filesWritten
      },
      null,
      2
    ),
    'utf8'
  )

  return {
    ok: true,
    dir,
    itemCount: activeEntries.length,
    conversationCount: countConversations(activeEntries),
    filesWritten,
    exportedAt
  }
}

async function loadConversationTitles(
  deps: ExportMemoryArchiveDeps
): Promise<Map<string, string>> {
  if (!deps.repo) return new Map()
  try {
    const summaries = await deps.repo.list()
    return new Map(summaries.map((summary) => [summary.id, summary.title]))
  } catch {
    return new Map()
  }
}

function collectEntries(
  files: MemoryFileEntry[],
  titles: Map<string, string>,
  personaNameOf: (personaId: string | null) => string | null,
  now: number
): ArchiveEntry[] {
  const entries: ArchiveEntry[] = []
  for (const file of files) {
    if (file.corrupted) continue
    const personaName = personaNameOf(file.memory.personaId)
    for (const item of file.memory.items) {
      if (!item.enabled) continue
      const lifecycle = memoryLifecycle(item, now)
      if (lifecycle === 'expired') continue
      entries.push({
        item,
        conversationId: file.conversationId,
        conversationTitle: titles.get(file.conversationId) ?? null,
        personaName,
        lifecycle
      })
    }
  }
  return entries
}

function dedupeEntries(entries: ArchiveEntry[]): ArchiveEntry[] {
  const byContent = new Map<string, ArchiveEntry>()

  for (const entry of entries) {
    const key = entry.item.content.toLowerCase()
    const existing = byContent.get(key)
    if (!existing) {
      byContent.set(key, entry)
      continue
    }
    if (existing.item.kind === 'detail' && entry.item.kind === 'core') {
      byContent.set(key, entry)
      continue
    }
    if (
      existing.item.kind === entry.item.kind &&
      entry.item.updatedAt > existing.item.updatedAt
    ) {
      byContent.set(key, entry)
    }
  }

  return [...byContent.values()]
}

function compareEntries(a: ArchiveEntry, b: ArchiveEntry): number {
  if (a.item.kind !== b.item.kind) return a.item.kind === 'core' ? -1 : 1
  return b.item.updatedAt - a.item.updatedAt
}

function groupEntries(entries: ArchiveEntry[]): ArchiveGroup[] {
  const groups = new Map<string, ArchiveGroup>()

  for (const entry of entries) {
    const domain = entry.item.domain ?? null
    const subcategory = entry.item.subcategory ?? null
    const key = `${domain ?? ''}/${subcategory ?? ''}`
    const group = groups.get(key) ?? { domain, subcategory, entries: [] }
    group.entries.push(entry)
    groups.set(key, group)
  }

  const order = (group: ArchiveGroup): number => {
    if (!group.domain) return MEMORY_DOMAINS.length + 1
    const domainIndex = MEMORY_DOMAINS.findIndex(
      (domain) => domain.id === group.domain
    )
    return domainIndex === -1 ? MEMORY_DOMAINS.length : domainIndex
  }

  return [...groups.values()].sort((a, b) => {
    const diff = order(a) - order(b)
    if (diff !== 0) return diff
    const domainA = MEMORY_DOMAINS.find((domain) => domain.id === a.domain)
    const domainB = MEMORY_DOMAINS.find((domain) => domain.id === b.domain)
    const indexA = domainA?.subcategories.findIndex(
      (subcategory) => subcategory.id === a.subcategory
    )
    const indexB = domainB?.subcategories.findIndex(
      (subcategory) => subcategory.id === b.subcategory
    )
    return (indexA ?? 0) - (indexB ?? 0)
  })
}

function renderGroup(group: ArchiveGroup, exportedAt: number): string {
  const domainLabel = memoryDomainLabel(group.domain)
  const subcategoryLabel = memorySubcategoryLabel(group.subcategory)
  const entries = [...group.entries].sort(compareEntries)
  const active = entries.filter((entry) => entry.lifecycle === 'active')
  const retired = entries.filter((entry) => entry.lifecycle === 'retired')
  const core = active.filter((entry) => entry.item.kind === 'core')
  const detail = active.filter((entry) => entry.item.kind === 'detail')

  const lines = [
    `# ${domainLabel} / ${subcategoryLabel}`,
    '',
    `> 记忆档案 · 导出于 ${formatDateTime(exportedAt)}`,
    '',
    `共 ${active.length} 条：核心 ${core.length} · 细节 ${detail.length}` +
      (retired.length > 0 ? ` · 已退役 ${retired.length}` : ''),
    ''
  ]

  if (core.length > 0) {
    lines.push('## 核心记忆', '')
    lines.push(...core.map(renderEntry))
    lines.push('')
  }

  if (detail.length > 0) {
    lines.push('## 细节记忆', '')
    lines.push(...detail.map(renderEntry))
    lines.push('')
  }

  if (retired.length > 0) {
    lines.push(
      '## 已退役',
      '',
      '> 超过子类退役期限，已不再注入对话；保留 30 天后会被自动删除。若仍然重要，可以在应用内重新添加。',
      '',
      ...retired.map(renderEntry),
      ''
    )
  }

  return lines.join('\n')
}

function renderEntry(entry: ArchiveEntry): string {
  const marker = entry.item.kind === 'core' ? '★ ' : ''
  return `- ${marker}${entry.item.content}\n  - ${entryMeta(entry)}`
}

function formatNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/0+$/, '').replace(/\.$/, '')
}

function entryMeta(entry: ArchiveEntry): string {
  const parts: string[] = []
  if (entry.conversationTitle) {
    parts.push(`会话「${entry.conversationTitle}」`)
  } else {
    parts.push(`会话 ${entry.conversationId}`)
  }
  if (entry.personaName) parts.push(`人格 ${entry.personaName}`)

  const meta = memoryMeta(entry.item)
  parts.push(`权重 ${formatNumber(meta.weight)}`)
  parts.push(`置信度 ${formatNumber(meta.confidence)}`)
  if (entry.item.sensitivity === 'avoid') parts.push('不主动提起')
  if (entry.item.factLayer === 'consolidated') parts.push('整合洞察')

  parts.push(`更新于 ${formatDay(entry.item.updatedAt)}`)
  if (entry.lifecycle === 'retired') parts.push('已退役')
  return parts.join(' · ')
}

function renderCore(entries: ArchiveEntry[]): string {
  const lines = ['# 核心记忆精选', '', '> 从全部记忆中挑选的长期事实与偏好', '']

  if (entries.length === 0) {
    lines.push('（暂无核心记忆）', '')
    return lines.join('\n')
  }

  lines.push(`共 ${entries.length} 条`, '')
  for (const entry of entries) {
    const domainLabel = memoryDomainLabel(entry.item.domain)
    const subcategoryLabel = memorySubcategoryLabel(entry.item.subcategory)
    lines.push(
      `- ★ ${entry.item.content}`,
      `  - 分类：${domainLabel} / ${subcategoryLabel}`,
      `  - ${entryMeta(entry)}`
    )
  }
  lines.push('')

  return lines.join('\n')
}

function renderReadme(
  groups: ArchiveGroup[],
  entries: ArchiveEntry[],
  retiredCount: number,
  exportedAt: number
): string {
  const coreCount = entries.filter((entry) => entry.item.kind === 'core').length
  const detailCount = entries.length - coreCount
  const lines = [
    '# 记忆档案',
    '',
    `> 由 AI Chat 自动生成 · 最近导出：${formatDateTime(exportedAt)}`,
    '',
    '这份档案把当前保存的记忆按「领域 / 子类」重新组织，方便直接阅读或迁移到其他工具。★ 标记核心记忆，只包含已启用的记忆。',
    '',
    '修改或删除任意分类文件里的条目后，回到应用的记忆面板点击「重建索引」即可回写到记忆存储。重建以「领域 / 子类」下的分类文件为准，核心记忆精选.md 只是概览。',
    '',
    '## 概览',
    '',
    `- 记忆条目：${entries.length} 条（核心 ${coreCount} · 细节 ${detailCount}）`,
    `- 涉及会话：${countConversations(entries)} 个`,
    `- 分类文件：${groups.length} 个`
  ]

  if (retiredCount > 0) {
    lines.push(`- 已退役：${retiredCount} 条（不再注入对话，保留 30 天后删除）`)
  }

  lines.push('')

  if (entries.length === 0 && retiredCount === 0) {
    lines.push('（暂无已启用的记忆）', '')
  } else {
    for (const domain of MEMORY_DOMAINS) {
      const domainGroups = groups.filter((group) => group.domain === domain.id)
      if (domainGroups.length === 0) continue

      lines.push(`### ${domain.label}`, '')
      for (const group of domainGroups) {
        const subcategoryLabel = memorySubcategoryLabel(group.subcategory)
        lines.push(
          `- ${subcategoryLabel}（${countActive(group)} 条）：[${domain.label}/${subcategoryLabel}.md](${domain.label}/${subcategoryLabel}.md)`
        )
      }
      lines.push('')
    }

    const uncategorized = groups.filter((group) => !group.domain)
    if (uncategorized.length > 0) {
      lines.push('### 未分类', '')
      for (const group of uncategorized) {
        lines.push(
          `- 未分类（${countActive(group)} 条）：[未分类/未分类.md](未分类/未分类.md)`
        )
      }
      lines.push('')
    }
  }

  lines.push(
    '## 其他文件',
    '',
    '- [核心记忆精选.md](核心记忆精选.md)',
    '- [_meta.json](_meta.json)',
    ''
  )

  return lines.join('\n')
}

function countActive(group: ArchiveGroup): number {
  return group.entries.filter((entry) => entry.lifecycle === 'active').length
}

function countConversations(entries: ArchiveEntry[]): number {
  return new Set(entries.map((entry) => entry.conversationId)).size
}

async function writeMarkdown(
  dir: string,
  name: string,
  content: string
): Promise<void> {
  await ensureDir(dir)
  await writeFile(
    join(dir, name),
    content.endsWith('\n') ? content : `${content}\n`,
    'utf8'
  )
}

function formatDay(timestamp: number): string {
  const date = new Date(timestamp)
  if (Number.isNaN(date.getTime())) return '未知时间'
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function formatDateTime(timestamp: number): string {
  const date = new Date(timestamp)
  if (Number.isNaN(date.getTime())) return '未知时间'
  return `${formatDay(timestamp)} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function pad(value: number): string {
  return String(value).padStart(2, '0')
}
