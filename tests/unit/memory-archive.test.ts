import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  exportMemoryArchive,
  MEMORY_ARCHIVE_DIR
} from '../../src/main/memory/archive'
import { personaKeyOf } from '../../src/main/memory/persona-key'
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
  dataDir = await mkdtemp(join(tmpdir(), 'memory-archive-'))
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

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

function deps() {
  const summaries: ConversationSummary[] = [
    {
      id: 'conv-a',
      title: '周末计划',
      updatedAt: 3,
      profileId: 'p1',
      personaId: 'persona-1'
    },
    {
      id: 'conv-b',
      title: '工作记录',
      updatedAt: 2,
      profileId: 'p1',
      personaId: null
    }
  ]
  const persona: Persona = {
    id: 'persona-1',
    name: '编程搭子',
    description: '',
    systemPrompt: '',
    builtin: false
  }

  return {
    dataDir,
    memoryStore: new MemoryStore(dataDir),
    repo: { list: async () => summaries },
    configStore: { getPersona: (id: string | null | undefined) =>
      id === persona.id ? persona : null },
    now: () => NOW
  }
}

describe('exportMemoryArchive', () => {
  it('按领域 / 子类生成 Markdown 档案与元数据', async () => {
    await writeMemory('conv-a', 'persona-1', [
      item({
        id: 'core-1',
        kind: 'core',
        content: '用户叫小林',
        domain: 'identity',
        subcategory: 'basic_profile',
        updatedAt: 300
      }),
      item({
        id: 'detail-1',
        content: '用户每周五写周报',
        domain: 'daily',
        subcategory: 'routines',
        updatedAt: 200
      }),
      item({
        id: 'detail-2',
        content: '用户最近在学吉他',
        updatedAt: 100
      }),
      item({
        id: 'detail-3',
        content: '已停用的记忆不应出现',
        enabled: false,
        updatedAt: 50
      })
    ])
    await writeMemory('conv-b', null, [
      item({ id: 'detail-4', content: '用户叫小林', updatedAt: 10 })
    ])
    const corrupted = join(dataDir, 'memories', 'conv-c', 'broken.json')
    await mkdir(dirname(corrupted), { recursive: true })
    await writeFile(corrupted, '{not json', 'utf8')

    const result = await exportMemoryArchive(deps())

    expect(result.ok).toBe(true)
    expect(result.itemCount).toBe(3)
    expect(result.conversationCount).toBe(1)
    expect(result.filesWritten).toBe(5)
    expect(result.exportedAt).toBe(NOW)

    const dir = join(dataDir, MEMORY_ARCHIVE_DIR)
    const identity = await readFile(join(dir, '自我认知', '基本档案.md'), 'utf8')
    expect(identity).toContain('用户叫小林')
    expect(identity).toContain('会话「周末计划」')
    expect(identity).toContain('人格 编程搭子')
    expect(identity.match(/用户叫小林/g)).toHaveLength(1)

    const routines = await readFile(join(dir, '日常生活', '日常习惯.md'), 'utf8')
    expect(routines).toContain('用户每周五写周报')

    const uncategorized = await readFile(join(dir, '未分类', '未分类.md'), 'utf8')
    expect(uncategorized).toContain('用户最近在学吉他')

    const core = await readFile(join(dir, '核心记忆精选.md'), 'utf8')
    expect(core).toContain('用户叫小林')
    expect(core).toContain('分类：自我认知 / 基本档案')

    const readme = await readFile(join(dir, 'README.md'), 'utf8')
    expect(readme).toContain('记忆条目：3 条（核心 1 · 细节 2）')
    expect(readme).toContain('自我认知/基本档案.md')
    expect(readme).toContain('重建索引')

    const meta = JSON.parse(await readFile(join(dir, '_meta.json'), 'utf8'))
    expect(meta).toEqual({
      version: 1,
      lastExportAt: NOW,
      conversationCount: 1,
      itemCount: 3,
      coreCount: 1,
      retiredCount: 0,
      filesWritten: 5
    })

    expect(identity).not.toContain('已停用的记忆不应出现')
  })

  it('标注 avoid 与整合洞察条目', async () => {
    await writeMemory('conv-b', null, [
      item({ id: 'avoid-1', content: '用户的家庭矛盾', sensitivity: 'avoid' }),
      item({
        id: 'insight-1',
        kind: 'core',
        content: '用户整体偏好简洁高效的工具',
        factLayer: 'consolidated'
      })
    ])

    await exportMemoryArchive(deps())

    const dir = join(dataDir, MEMORY_ARCHIVE_DIR)
    const uncategorized = await readFile(join(dir, '未分类', '未分类.md'), 'utf8')
    expect(uncategorized).toContain('用户的家庭矛盾')
    expect(uncategorized).toContain('不主动提起')
    expect(uncategorized).toContain('用户整体偏好简洁高效的工具')
    expect(uncategorized).toContain('整合洞察')
  })

  it('退役条目单独分区且不计入活跃条目数', async () => {
    const day = 86_400_000
    await writeMemory('conv-a', 'persona-1', [
      item({
        id: 'active-1',
        content: '用户这周在赶版本',
        domain: 'temporal',
        subcategory: 'now',
        updatedAt: NOW - day
      }),
      item({
        id: 'retired-1',
        content: '用户上周在搬家',
        domain: 'temporal',
        subcategory: 'now',
        updatedAt: NOW - 10 * day
      })
    ])

    const result = await exportMemoryArchive(deps())
    expect(result.itemCount).toBe(1)

    const file = await readFile(
      join(dataDir, MEMORY_ARCHIVE_DIR, '时效信息', '近期状态.md'),
      'utf8'
    )
    expect(file).toContain('## 已退役')
    expect(file).toContain('用户上周在搬家')
    expect(file).toContain('已退役')

    const meta = JSON.parse(
      await readFile(join(dataDir, MEMORY_ARCHIVE_DIR, '_meta.json'), 'utf8')
    )
    expect(meta.itemCount).toBe(1)
    expect(meta.retiredCount).toBe(1)
  })

  it('重复导出会清理上次留下的文件', async () => {
    await writeMemory('conv-a', 'persona-1', [
      item({
        kind: 'core',
        content: '用户叫小林',
        domain: 'identity',
        subcategory: 'basic_profile'
      })
    ])

    await exportMemoryArchive(deps())
    const dir = join(dataDir, MEMORY_ARCHIVE_DIR)
    const stale = join(dir, '过期的分类.md')
    await writeFile(stale, 'stale', 'utf8')

    await exportMemoryArchive(deps())

    expect(await exists(stale)).toBe(false)
    expect(await exists(join(dir, '自我认知', '基本档案.md'))).toBe(true)
  })

  it('没有记忆时仍然生成说明文件', async () => {
    const result = await exportMemoryArchive(deps())

    expect(result.ok).toBe(true)
    expect(result.itemCount).toBe(0)
    expect(result.conversationCount).toBe(0)
    expect(result.filesWritten).toBe(2)

    const dir = join(dataDir, MEMORY_ARCHIVE_DIR)
    const readme = await readFile(join(dir, 'README.md'), 'utf8')
    expect(readme).toContain('（暂无已启用的记忆）')
    const core = await readFile(join(dir, '核心记忆精选.md'), 'utf8')
    expect(core).toContain('（暂无核心记忆）')
  })
})
