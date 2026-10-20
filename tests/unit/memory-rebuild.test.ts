import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  exportMemoryArchive,
  MEMORY_ARCHIVE_DIR
} from '../../src/main/memory/archive'
import { personaKeyOf } from '../../src/main/memory/persona-key'
import { rebuildMemoryIndex } from '../../src/main/memory/rebuild'
import { MemoryStore } from '../../src/main/memory/store'
import type {
  ConversationMemory,
  ConversationSummary,
  MemoryItem,
  Persona
} from '../../src/shared/types'

const NOW = 1_756_000_000_000

let dataDir = ''

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'memory-rebuild-'))
})

afterEach(async () => {
  await rm(dataDir, { recursive: true, force: true })
})

function item(overrides: Partial<MemoryItem> = {}): MemoryItem {
  return {
    id: 'm1',
    kind: 'detail',
    content: '用户喜欢喝咖啡',
    source: 'auto',
    enabled: true,
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  }
}

async function writeMemory(
  conversationId: string,
  personaId: string | null,
  items: MemoryItem[]
): Promise<void> {
  const file = join(
    dataDir,
    'memories',
    conversationId,
    `${personaKeyOf(personaId)}.json`
  )
  await mkdir(dirname(file), { recursive: true })
  const memory: ConversationMemory = {
    conversationId,
    personaId,
    lastExtractedMessageId: null,
    items
  }
  await writeFile(file, JSON.stringify(memory), 'utf8')
}

const summaries: ConversationSummary[] = [
  {
    id: 'conv-a',
    title: '周末计划',
    updatedAt: 3,
    profileId: 'p1',
    personaId: 'persona-1'
  }
]

const persona: Persona = {
  id: 'persona-1',
  name: '编程搭子',
  description: '',
  systemPrompt: '',
  builtin: false
}

function exportDeps() {
  return {
    dataDir,
    memoryStore: new MemoryStore(dataDir),
    repo: { list: async () => summaries },
    configStore: {
      getPersona: (id: string | null | undefined) =>
        id === persona.id ? persona : null
    },
    now: () => NOW
  }
}

function rebuildDeps(options: { withRepo?: boolean } = {}) {
  return {
    dataDir,
    memoryStore: new MemoryStore(dataDir),
    ...(options.withRepo === false
      ? {}
      : { repo: { list: async () => summaries } }),
    configStore: { getAllPersonas: () => [persona] }
  }
}

async function archivePath(...segments: string[]): Promise<string> {
  return join(dataDir, MEMORY_ARCHIVE_DIR, ...segments)
}

describe('rebuildMemoryIndex', () => {
  it('把 Markdown 里的修改、新增与删除回写到记忆文件', async () => {
    await writeMemory('conv-a', 'persona-1', [
      item({
        id: 'core-1',
        kind: 'core',
        content: '用户叫小林',
        domain: 'identity',
        subcategory: 'basic_profile',
        updatedAt: 300
      }),
      item({ id: 'detail-1', content: '用户喜欢喝咖啡', updatedAt: 200 })
    ])
    await exportMemoryArchive(exportDeps())

    const identityPath = await archivePath('自我认知', '基本档案.md')
    const identity = await readFile(identityPath, 'utf8')
    await writeFile(
      identityPath,
      identity.replace('用户叫小林', '用户叫小林，是一名前端工程师'),
      'utf8'
    )

    const miscPath = await archivePath('未分类', '未分类.md')
    const misc = await readFile(miscPath, 'utf8')
    await writeFile(
      miscPath,
      misc
        .split('\n')
        .filter((line) => !line.includes('用户喜欢喝咖啡'))
        .join('\n'),
      'utf8'
    )

    const result = await rebuildMemoryIndex(rebuildDeps())

    expect(result.ok).toBe(true)
    expect(result.added).toBe(1)
    expect(result.updated).toBe(0)
    expect(result.removed).toBe(2)
    expect(result.skipped).toBe(0)
    expect(result.filesChanged).toBe(1)

    const { memory } = await new MemoryStore(dataDir).read('conv-a', 'persona-1')
    expect(memory.items.map((entry) => entry.content)).toEqual([
      '用户叫小林，是一名前端工程师'
    ])
    expect(memory.items[0]).toMatchObject({
      kind: 'core',
      source: 'manual',
      enabled: true,
      domain: 'identity',
      subcategory: 'basic_profile'
    })
  })

  it('把条目移动到核心段后重建会升级类型', async () => {
    await writeMemory('conv-a', 'persona-1', [
      item({ id: 'detail-1', content: '用户养了一只猫' })
    ])
    await exportMemoryArchive(exportDeps())

    const path = await archivePath('未分类', '未分类.md')
    const text = await readFile(path, 'utf8')
    await writeFile(path, text.replace('## 细节记忆', '## 核心记忆'), 'utf8')

    const result = await rebuildMemoryIndex(rebuildDeps())

    expect(result).toMatchObject({
      ok: true,
      added: 0,
      updated: 1,
      removed: 0,
      skipped: 0,
      filesChanged: 1
    })

    const { memory } = await new MemoryStore(dataDir).read('conv-a', 'persona-1')
    expect(memory.items).toHaveLength(1)
    expect(memory.items[0].kind).toBe('core')
  })

  it('没有档案目录时提示先导出', async () => {
    const result = await rebuildMemoryIndex(rebuildDeps())

    expect(result.ok).toBe(false)
    expect(result.message).toBe('还没有生成记忆档案，请先导出档案')
    expect(result.added).toBe(0)
    expect(result.removed).toBe(0)
  })

  it('档案为空但已有活跃记忆时取消重建', async () => {
    await writeMemory('conv-a', 'persona-1', [
      item({ id: 'detail-1', content: '用户喜欢喝咖啡' })
    ])
    const dir = join(dataDir, MEMORY_ARCHIVE_DIR, '自我认知')
    await mkdir(dir, { recursive: true })
    await writeFile(
      join(dir, '基本档案.md'),
      '# 自我认知 / 基本档案\n\n## 核心记忆\n',
      'utf8'
    )

    const result = await rebuildMemoryIndex(rebuildDeps())

    expect(result.ok).toBe(false)
    expect(result.message).toBe('档案里没有可识别的记忆，已取消重建')

    const { memory } = await new MemoryStore(dataDir).read('conv-a', 'persona-1')
    expect(memory.items.map((entry) => entry.content)).toEqual(['用户喜欢喝咖啡'])
  })

  it('禁用条目与退役条目不被档案同步删除', async () => {
    await writeMemory('conv-a', 'persona-1', [
      item({
        id: 'active-1',
        content: '用户每天七点起床',
        domain: 'daily',
        subcategory: 'routines'
      }),
      item({ id: 'disabled-1', content: '用户不吃香菜', enabled: false }),
      item({
        id: 'retired-1',
        content: '用户上个月在准备考试',
        domain: 'temporal',
        subcategory: 'now',
        status: 'retired',
        updatedAt: NOW
      })
    ])
    await exportMemoryArchive(exportDeps())

    const retiredFile = await readFile(
      await archivePath('时效信息', '近期状态.md'),
      'utf8'
    )
    expect(retiredFile).toContain('## 已退役')

    const result = await rebuildMemoryIndex(rebuildDeps())

    expect(result).toMatchObject({
      ok: true,
      added: 0,
      updated: 0,
      removed: 0,
      skipped: 0,
      filesChanged: 0
    })

    const { memory } = await new MemoryStore(dataDir).read('conv-a', 'persona-1')
    expect(memory.items.map((entry) => entry.content).sort()).toEqual(
      ['用户不吃香菜', '用户上个月在准备考试', '用户每天七点起床'].sort()
    )
    expect(memory.items.find((entry) => entry.id === 'disabled-1')?.enabled).toBe(
      false
    )
    expect(
      memory.items.find((entry) => entry.id === 'retired-1')?.status
    ).toBe('retired')
  })

  it('无法定位会话的新条目会被跳过', async () => {
    const dir = join(dataDir, MEMORY_ARCHIVE_DIR, '日常生活')
    await mkdir(dir, { recursive: true })
    await writeFile(
      join(dir, '日常习惯.md'),
      [
        '# 日常生活 / 日常习惯',
        '',
        '## 细节记忆',
        '',
        '- 用户养了一只叫团子的猫',
        '  - 会话「不存在的会话」 · 人格 编程搭子 · 权重 3 · 置信度 0.9 · 更新于 2026-10-18',
        ''
      ].join('\n'),
      'utf8'
    )

    const result = await rebuildMemoryIndex(rebuildDeps())

    expect(result.ok).toBe(true)
    expect(result.added).toBe(0)
    expect(result.skipped).toBe(1)
    expect(await new MemoryStore(dataDir).readAll()).toHaveLength(0)
  })

  it('没有会话列表时按档案里的会话 id 直接写入', async () => {
    const dir = join(dataDir, MEMORY_ARCHIVE_DIR, '日常生活')
    await mkdir(dir, { recursive: true })
    await writeFile(
      join(dir, '日常习惯.md'),
      [
        '# 日常生活 / 日常习惯',
        '',
        '## 细节记忆',
        '',
        '- 用户养了一只叫团子的猫',
        '  - 会话 conv-remote · 人格 编程搭子 · 权重 3 · 置信度 0.9 · 更新于 2026-10-18',
        ''
      ].join('\n'),
      'utf8'
    )

    const result = await rebuildMemoryIndex(rebuildDeps({ withRepo: false }))

    expect(result.ok).toBe(true)
    expect(result.added).toBe(1)
    expect(result.skipped).toBe(0)

    const { memory } = await new MemoryStore(dataDir).read(
      'conv-remote',
      'persona-1'
    )
    expect(memory.items[0]).toMatchObject({
      content: '用户养了一只叫团子的猫',
      kind: 'detail',
      domain: 'daily',
      subcategory: 'routines'
    })
  })
})
