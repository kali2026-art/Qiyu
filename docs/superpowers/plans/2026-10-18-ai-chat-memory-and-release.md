# AI 聊天应用实施计划 C：长期记忆与打包交付

> **REQUIRED SUB-SKILL:** Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** 在 Plan A/B 已完成的应用上落地按「会话 × 人格」隔离的长期记忆（自动抽取、手动维护、注入上下文），并补齐 Windows 安装包交付（图标、author、NSIS 验收）。

**Architecture:** 主进程新增 `src/main/memory/` 子系统：`MemoryStore` 负责 `memories/<conversationId>/<personaKey>.json` 的读写与容量规则，`MemoryExtractor` 在文本回合结束后用非流式请求异步整理记忆，`inject.ts` 把记忆渲染成 system 段。渲染层通过 5 个 IPC 方法维护抽屉 UI，记忆状态并入 `chatStore`。打包沿用 electron-builder + NSIS x64。

**Tech Stack:** Electron 33.2.1、electron-vite、React 18、TypeScript 5、Zustand 5、Tailwind 3、Vitest + RTL、Playwright `_electron`。本计划不新增任何运行时依赖。

---

## 执行前置

- 先完成 `2026-10-18-ai-chat-foundation-and-chat.md` Task 1–15 与 `2026-10-18-ai-chat-persona-sticker-image.md` Task 1–14，且 `npm run typecheck`、`npx vitest run`、`npm run test:e2e` 全部通过。
- 工作目录固定为仓库根目录：`d:\trae.cn开发项目文件夹\新建文件夹`。
- 设计依据：`docs/superpowers/specs/2026-10-17-ai-chat-app-design.md`（v0.4.0）第 5.6、6、7.9、8.5、10、11、12 节。
- 运行环境：Windows、Node v24、npm 10、Electron 33.2.1。
- 每个任务结束执行一次提交；提交前必须通过该任务列出的测试命令。
- 代码风格沿用 Plan A/B：渲染层与组件测试统一用 `@shared/*`、`@renderer/*` 别名；主进程与被 `tsconfig.node.json` 收录的单元测试使用相对路径——`src/main/*.ts` 用 `../shared/types`，`src/main/<子目录>/*.ts` 用 `../../shared/types`，`tests/unit/*.ts` 用 `../../src/...`。
- `vitest.config.ts` 的全局环境是 `node`；任何需要 DOM 的测试文件必须在首行写 `// @vitest-environment jsdom`，并同步更新 `tsconfig.node.json` 的 `exclude` 与 `tsconfig.web.json` 的 `include`。
- 本计划不新增运行时依赖，不实现 §13 已知限制中的多设备同步、记忆导入导出、记忆搜索。

## Plan C 结束时的 AppApi 目标形状

以下是本计划全部完成后 `src/shared/types.ts` 中 `AppApi` 的最终形态。Task 3 一次性补齐 memory 方法，保证每一步 `npm run typecheck` 都是绿的。

```ts
export interface AppApi {
  getConfig(): Promise<{
    config: AppConfigView
    activeProfile: ModelProfileView | null
    activeImageProfile: ImageProfileView | null
    builtinPersonas: Persona[]
  }>
  saveProfile(profile: ModelProfileInput): Promise<ModelProfileView>
  deleteProfile(id: string): Promise<{ ok: true }>
  setActiveProfile(id: string): Promise<{ ok: true }>
  testConnection(profile: ModelProfileInput): Promise<{ ok: boolean; message: string }>
  saveImageProfile(profile: ImageProfileInput): Promise<ImageProfileView>
  deleteImageProfile(id: string): Promise<{ ok: true }>
  setActiveImageProfile(id: string): Promise<{ ok: true }>
  testImageConnection(
    profile: ImageProfileInput
  ): Promise<{ ok: boolean; message: string }>
  listComfyCheckpoints(
    profile: ImageProfileInput
  ): Promise<{ ok: boolean; checkpoints: string[]; message?: string }>
  setSidebarCollapsed(collapsed: boolean): Promise<{ ok: true }>
  savePersona(input: PersonaInput): Promise<Persona>
  deletePersona(id: string): Promise<{ ok: true }>
  duplicatePersona(id: string): Promise<Persona>
  listStickers(): Promise<Sticker[]>
  importStickers(): Promise<StickerImportResult>
  renameSticker(id: string, name: string): Promise<Sticker>
  deleteSticker(id: string): Promise<{ ok: true }>
  listConversations(): Promise<ConversationSummary[]>
  getConversation(id: string): Promise<Conversation>
  createConversation(profileId: string, personaId?: string | null): Promise<Conversation>
  renameConversation(id: string, title: string): Promise<ConversationSummary>
  deleteConversation(id: string): Promise<{ ok: true }>
  setConversationProfile(id: string, profileId: string): Promise<{ ok: true }>
  setConversationPersona(
    id: string,
    personaId: string | null
  ): Promise<{ ok: true }>
  sendChat(input: {
    conversationId: string
    userMessageId: string
    assistantMessageId: string
    content: string
    stickerId?: string
  }): Promise<{ ok: true }>
  abortChat(conversationId: string): Promise<{ ok: true }>
  onChatDelta(
    cb: (payload: { conversationId: string; messageId: string; delta: string }) => void
  ): () => void
  onChatDone(
    cb: (payload: { conversationId: string; messageId: string; content: string }) => void
  ): () => void
  onChatError(
    cb: (payload: {
      conversationId: string
      messageId: string
      code: ErrorCode
      message: string
      content: string
    }) => void
  ): () => void
  generateImage(input: ImageGenerateInput): Promise<{ ok: true }>
  abortImage(conversationId: string): Promise<{ ok: true }>
  onImageProgress(cb: (payload: ImageProgressPayload) => void): () => void
  onImageDone(cb: (payload: ImageDonePayload) => void): () => void
  onImageError(cb: (payload: ImageErrorPayload) => void): () => void
  listMemory(input: MemoryQuery): Promise<MemoryListResult>
  addMemory(input: MemoryAddInput): Promise<MemoryMutationResult>
  updateMemory(input: MemoryUpdateInput): Promise<MemoryMutationResult>
  deleteMemory(input: MemoryDeleteInput): Promise<{ ok: true }>
  clearMemory(input: MemoryQuery): Promise<{ ok: true }>
  onMemoryUpdated(cb: (payload: MemoryUpdatedPayload) => void): () => void
  revealImage(conversationId: string, file: string): Promise<{ ok: true }>
}
```

## 共享约定

- **作用域**：记忆属于「会话 × 人格」。同一会话切换人格即切换记忆文件；`personaId === null` 使用单独文件。
- **文件路径**：`<dataDir>/memories/<conversationId>/<personaKey>.json`。`conversationId` 必须匹配 `/^[A-Za-z0-9_-]+$/`，否则抛 `AppError('not_found', '会话不存在')`（`ErrorCode` 没有 `invalid`）。
- **`personaKey` 必须做文件系统转义**。设计文档写「`personaKey` 为 `personaId`」，但内置人格 id 含冒号（如 `builtin:coder`），Windows 文件名不允许。规则：`[A-Za-z0-9-]` 原样保留；`_` 编码为 `__`；其他字符按 UTF-8 字节编码为 `_<hex>_`；`null` → `__none__`。示例：`builtin:coder` → `builtin_3a_coder`，`人` → `_e4baba_`，`a_b` → `a__b`。
- **内容规范化**：保存前统一执行 `replace(/\r\n?/g, '\n').replace(/\s+/g, ' ').trim()`；记忆条目必须是单行陈述。长度按 Unicode 码点计数（`Array.from`），core 上限 120 字，detail 上限 200 字。
- **容量**：core 最多 60 条，detail 最多 300 条，两层独立计数。超限时从该层最旧的、`source === 'auto'` 且 `enabled` 的条目开始淘汰；没有可淘汰条目时，手动添加被拒绝，自动抽取静默丢弃该条但仍前移游标。
- **自动抽取**：只在文本回合落盘后触发；`done` 与 `aborted` 都触发，`error` 不触发。新增回合 ≥ 1、消息 ≥ 2、文本合计 ≥ 40 字符才发起。全局单任务串行；同一「会话 × 人格」重复调度合并为一次。失败不写盘、不前移游标。
- **抽取请求**：使用会话当前模型配置，非流式，`temperature: 0.2`、`max_tokens: 600`，不注入人格提示词与表情包指令；输入为固定提示词 + 已有记忆摘要（全部 core + 最近 40 条 detail，含停用）+ 新增对话片段。
- **抽取输出**：JSON 数组 `[{ "kind": "core" | "detail", "content": "..." }]`，最多取前 8 条，core 最多 3 条；逐条校验，非法条目丢弃；数组非空但全非法按失败处理；空数组 `[]` 视为成功并前移游标。
- **去重与升级**：按规范化 content 的小写形式比较。已存在 core 时，候选 detail 跳过；已存在 detail 时，候选 core 升级为 core（core 满则先淘汰，无 auto 可淘汰则放弃升级）。
- **注入**：只注入 `enabled` 条目；core 预算 1200 tokens、detail 800 tokens，各自按 `updatedAt` 倒序；裁剪时从最旧开始，每层至少保留最新 1 条。记忆段拼在人格 + 表情包指令之后，不占 12,000 tokens 历史预算。生图请求不注入。
- **事件**：主进程写入记忆后发送 `memory:updated`，payload 为 `{ conversationId, personaId }`；只在 `changed === true` 时发送。
- **测试数据**：内置人格实际名称是「通用助手（`builtin:general`）、文字编辑（`builtin:writer`）、编程搭子（`builtin:coder`）、聊天搭子（`builtin:companion`）、灵感搭档（`builtin:brainstorm`）」。计划中的示例一律使用实际名称。

---

### Task 1: 共享契约与记忆文件存储

**Files:**

- Modify: `src/shared/types.ts`
- Create: `src/shared/memory.ts`
- Create: `src/main/memory/persona-key.ts`
- Create: `src/main/memory/store.ts`
- Test: `tests/unit/memory-content.test.ts`
- Test: `tests/unit/memory-persona-key.test.ts`
- Test: `tests/unit/memory-store.test.ts`

- [ ] **Step 1: 写失败测试**

`tests/unit/memory-content.test.ts`

```ts
import { describe, expect, it } from 'vitest'
import {
  countOfKind,
  findEvictionIndex,
  fullLayerMessage,
  isValidConversationId,
  memoryContentError,
  memoryContentLength,
  normalizeMemoryContent,
  truncateMemoryContent
} from '../../src/shared/memory'
import type { MemoryItem } from '../../src/shared/types'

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

describe('记忆内容规则', () => {
  it('规范化换行与连续空白', () => {
    expect(normalizeMemoryContent('  喜欢\r\n喝\t咖啡  ')).toBe('喜欢 喝 咖啡')
    expect(normalizeMemoryContent('a\n\nb')).toBe('a b')
  })

  it('按码点计长度', () => {
    expect(memoryContentLength('咖啡')).toBe(2)
    expect(memoryContentLength('😀')).toBe(1)
  })

  it('校验空内容与分层长度上限', () => {
    expect(memoryContentError('detail', '   ')).toBe('记忆内容不能为空')
    expect(memoryContentError('core', '字'.repeat(121))).toBe('核心记忆最多 120 字')
    expect(memoryContentError('detail', '字'.repeat(201))).toBe('细节记忆最多 200 字')
    expect(memoryContentError('core', '字'.repeat(120))).toBeNull()
  })

  it('超长内容按码点截断', () => {
    expect(memoryContentLength(truncateMemoryContent('字'.repeat(250), 'detail'))).toBe(200)
    expect(truncateMemoryContent('短内容', 'core')).toBe('短内容')
  })

  it('统计某一层条目数', () => {
    const items = [
      item({ id: 'a', kind: 'core' }),
      item({ id: 'b', kind: 'detail' }),
      item({ id: 'c', kind: 'detail' })
    ]
    expect(countOfKind(items, 'core')).toBe(1)
    expect(countOfKind(items, 'detail')).toBe(2)
  })

  it('只把启用且自动的条目视为可淘汰', () => {
    const items = [
      item({ id: 'manual', source: 'manual', updatedAt: 1 }),
      item({ id: 'disabled', enabled: false, updatedAt: 2 }),
      item({ id: 'core', kind: 'core', updatedAt: 3 }),
      item({ id: 'old-auto', updatedAt: 4 }),
      item({ id: 'new-auto', updatedAt: 9 })
    ]
    expect(findEvictionIndex(items, 'detail')).toBe(3)
    expect(findEvictionIndex([items[0], items[1]], 'detail')).toBe(-1)
  })

  it('生成满层提示与校验会话 ID', () => {
    expect(fullLayerMessage('core')).toBe('核心记忆已满 60 条，请先删除或停用部分记忆')
    expect(fullLayerMessage('detail')).toBe('细节记忆已满 300 条，请先删除或停用部分记忆')
    expect(isValidConversationId('c1_a-2')).toBe(true)
    expect(isValidConversationId('../etc')).toBe(false)
    expect(isValidConversationId('中文')).toBe(false)
    expect(isValidConversationId('')).toBe(false)
  })
})
```

`tests/unit/memory-persona-key.test.ts`

```ts
import { describe, expect, it } from 'vitest'
import { PERSONA_KEY_NONE, personaKeyOf } from '../../src/main/memory/persona-key'

describe('personaKeyOf', () => {
  it('空人格使用保留名', () => {
    expect(personaKeyOf(null)).toBe(PERSONA_KEY_NONE)
    expect(PERSONA_KEY_NONE).toBe('__none__')
  })

  it('保留安全字符', () => {
    expect(personaKeyOf('builtin-coder')).toBe('builtin-coder')
    expect(personaKeyOf('abc123')).toBe('abc123')
  })

  it('转义下划线', () => {
    expect(personaKeyOf('a_b')).toBe('a__b')
  })

  it('转义冒号等非安全字符', () => {
    expect(personaKeyOf('builtin:coder')).toBe('builtin_3a_coder')
  })

  it('非 ASCII 字符按 UTF-8 字节连写', () => {
    expect(personaKeyOf('人')).toBe('_e4baba_')
  })

  it('结果不含 Windows 非法字符', () => {
    const key = personaKeyOf('a:b/c\\d*e?f"g<h>i|j')
    expect(key).not.toMatch(/[:/\\*?"<>|]/)
  })
})
```

`tests/unit/memory-store.test.ts`

```ts
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MemoryStore } from '../../src/main/memory/store'
import { personaKeyOf } from '../../src/main/memory/persona-key'
import { fullLayerMessage } from '../../src/shared/memory'
import {
  MEMORY_LIMITS,
  type ConversationMemory,
  type MemoryItem
} from '../../src/shared/types'

let dataDir = ''
let clock = 0
let seq = 0

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'memory-store-'))
  clock = 1_000
  seq = 0
})

afterEach(async () => {
  await rm(dataDir, { recursive: true, force: true })
})

function store(): MemoryStore {
  return new MemoryStore(dataDir, {
    now: () => clock++,
    createId: () => `id-${++seq}`
  })
}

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
  items: MemoryItem[],
  cursor: string | null = null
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
    lastExtractedMessageId: cursor,
    items
  }
  await writeFile(file, JSON.stringify(memory), 'utf8')
}

describe('MemoryStore', () => {
  it('文件不存在时返回空记忆且不写盘', async () => {
    const result = await store().list({ conversationId: 'c1', personaId: null })
    expect(result).toEqual({
      items: [],
      limits: { core: 60, detail: 300 },
      corrupted: false
    })
    await expect(
      readFile(join(dataDir, 'memories', 'c1', '__none__.json'))
    ).rejects.toThrow()
  })

  it('按人格分文件保存并规范化内容', async () => {
    const result = await store().add({
      conversationId: 'c1',
      personaId: 'builtin:coder',
      kind: 'core',
      content: '  喜欢\r\nTypeScript  '
    })

    expect(result.ok).toBe(true)
    expect(result.item).toMatchObject({
      kind: 'core',
      content: '喜欢 TypeScript',
      source: 'manual',
      enabled: true
    })

    const raw = JSON.parse(
      await readFile(
        join(dataDir, 'memories', 'c1', 'builtin_3a_coder.json'),
        'utf8'
      )
    )
    expect(raw.personaId).toBe('builtin:coder')
    expect(raw.items).toHaveLength(1)
  })

  it('拒绝空内容与超长内容', async () => {
    const s = store()
    expect(
      (
        await s.add({
          conversationId: 'c1',
          personaId: null,
          kind: 'detail',
          content: '   '
        })
      ).message
    ).toBe('记忆内容不能为空')
    expect(
      (
        await s.add({
          conversationId: 'c1',
          personaId: null,
          kind: 'detail',
          content: '字'.repeat(201)
        })
      ).message
    ).toBe('细节记忆最多 200 字')
  })

  it('满层时淘汰最旧的启用自动记忆', async () => {
    const items = Array.from({ length: MEMORY_LIMITS.detail }, (_, index) =>
      item({ id: `auto-${index}`, updatedAt: index + 1 })
    )
    await writeMemory('c1', null, items)

    const result = await store().add({
      conversationId: 'c1',
      personaId: null,
      kind: 'detail',
      content: '新细节'
    })

    expect(result.ok).toBe(true)
    const listed = await store().list({ conversationId: 'c1', personaId: null })
    expect(listed.items).toHaveLength(MEMORY_LIMITS.detail)
    expect(listed.items.some((entry) => entry.id === 'auto-0')).toBe(false)
    expect(listed.items.some((entry) => entry.content === '新细节')).toBe(true)
  })

  it('满层且没有可淘汰条目时拒绝添加', async () => {
    const items = Array.from({ length: MEMORY_LIMITS.core }, (_, index) =>
      item({
        id: `manual-${index}`,
        kind: 'core',
        source: 'manual',
        updatedAt: index + 1
      })
    )
    await writeMemory('c1', null, items)

    const result = await store().add({
      conversationId: 'c1',
      personaId: null,
      kind: 'core',
      content: '新核心'
    })

    expect(result).toEqual({ ok: false, message: fullLayerMessage('core') })
  })

  it('内容变化推进 updatedAt，仅切换启用状态不推进', async () => {
    await writeMemory('c1', null, [item({ id: 'm1', updatedAt: 10 })])
    const s = store()

    const toggled = await s.update({
      conversationId: 'c1',
      personaId: null,
      item: {
        id: 'm1',
        kind: 'detail',
        content: '用户喜欢喝咖啡',
        enabled: false
      }
    })
    expect(toggled.item?.enabled).toBe(false)
    expect(toggled.item?.updatedAt).toBe(10)

    const before = clock
    const edited = await s.update({
      conversationId: 'c1',
      personaId: null,
      item: {
        id: 'm1',
        kind: 'detail',
        content: '用户喜欢手冲咖啡',
        enabled: false
      }
    })
    expect(edited.item?.updatedAt).toBe(before)
    expect(edited.item?.content).toBe('用户喜欢手冲咖啡')
  })

  it('切换到已满的层时拒绝更新', async () => {
    const coreItems = Array.from({ length: MEMORY_LIMITS.core }, (_, index) =>
      item({ id: `c${index}`, kind: 'core' })
    )
    await writeMemory('c1', null, [...coreItems, item({ id: 'd1' })])

    const result = await store().update({
      conversationId: 'c1',
      personaId: null,
      item: { id: 'd1', kind: 'core', content: '用户喜欢喝咖啡' }
    })

    expect(result.ok).toBe(false)
    expect(result.message).toBe(fullLayerMessage('core'))
  })

  it('删除条目与清空记忆保留抽取游标', async () => {
    await writeMemory(
      'c1',
      null,
      [item({ id: 'm1' }), item({ id: 'm2', content: '用户住在杭州' })],
      'a1'
    )
    const s = store()

    await s.remove({ conversationId: 'c1', personaId: null, id: 'm1' })
    expect(
      (await s.list({ conversationId: 'c1', personaId: null })).items.map(
        (entry) => entry.id
      )
    ).toEqual(['m2'])

    await s.clear({ conversationId: 'c1', personaId: null })
    const after = await s.read('c1', null)
    expect(after.memory.items).toEqual([])
    expect(after.memory.lastExtractedMessageId).toBe('a1')
  })

  it('损坏文件按空记忆加载', async () => {
    const file = join(dataDir, 'memories', 'c1', '__none__.json')
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, '{ broken', 'utf8')

    const result = await store().list({ conversationId: 'c1', personaId: null })
    expect(result).toEqual({
      items: [],
      limits: { core: 60, detail: 300 },
      corrupted: true
    })
  })

  it('非法会话 ID 抛出 not_found', async () => {
    await expect(
      store().list({ conversationId: '../etc', personaId: null })
    ).rejects.toMatchObject({ code: 'not_found' })
  })
})
```

- [ ] **Step 2: 运行确认失败**

Run:

```powershell
npx vitest run tests/unit/memory-content.test.ts tests/unit/memory-persona-key.test.ts tests/unit/memory-store.test.ts
```

Expected: FAIL，提示无法解析 `../../src/shared/memory`、`../../src/main/memory/persona-key`、`../../src/main/memory/store`。

- [ ] **Step 3: 实现**

先在 `src/shared/types.ts` 的 `MEMORY_INJECT_TOKENS`（当前第 75 行）之后追加：

```ts
export const MEMORY_CONTENT_LIMITS = { core: 120, detail: 200 } as const

export interface MemoryLimits {
  core: number
  detail: number
}

export interface MemoryQuery {
  conversationId: string
  personaId: string | null
}

export interface MemoryListResult {
  items: MemoryItem[]
  limits: MemoryLimits
  corrupted: boolean
}

export interface MemoryMutationResult {
  ok: boolean
  item?: MemoryItem
  message?: string
}

export interface MemoryAddInput extends MemoryQuery {
  kind: MemoryKind
  content: string
}

export interface MemoryUpdateInput extends MemoryQuery {
  item: MemoryItemInput & { id: string }
}

export interface MemoryDeleteInput extends MemoryQuery {
  id: string
}

export type MemoryUpdatedPayload = MemoryQuery
```

新建 `src/shared/memory.ts`：

```ts
import {
  MEMORY_CONTENT_LIMITS,
  MEMORY_LIMITS,
  type MemoryItem,
  type MemoryKind
} from './types'

const CONVERSATION_ID = /^[A-Za-z0-9_-]+$/

export function normalizeMemoryContent(content: string): string {
  return content
    .replace(/\r\n?/g, '\n')
    .replace(/\s+/g, ' ')
    .trim()
}

export function memoryContentLength(content: string): number {
  return Array.from(content).length
}

export function memoryKindLabel(kind: MemoryKind): string {
  return kind === 'core' ? '核心' : '细节'
}

export function memoryContentError(
  kind: MemoryKind,
  content: string
): string | null {
  const text = normalizeMemoryContent(content)
  if (!text) return '记忆内容不能为空'
  const limit = MEMORY_CONTENT_LIMITS[kind]
  if (memoryContentLength(text) > limit) {
    return `${memoryKindLabel(kind)}记忆最多 ${limit} 字`
  }
  return null
}

export function truncateMemoryContent(
  content: string,
  kind: MemoryKind
): string {
  const limit = MEMORY_CONTENT_LIMITS[kind]
  const chars = Array.from(normalizeMemoryContent(content))
  return chars.length > limit ? chars.slice(0, limit).join('') : chars.join('')
}

export function countOfKind(items: MemoryItem[], kind: MemoryKind): number {
  return items.filter((item) => item.kind === kind).length
}

export function findEvictionIndex(
  items: MemoryItem[],
  kind: MemoryKind
): number {
  let index = -1
  let oldest = Number.POSITIVE_INFINITY
  items.forEach((item, current) => {
    if (item.kind !== kind) return
    if (!item.enabled || item.source !== 'auto') return
    if (item.updatedAt < oldest) {
      oldest = item.updatedAt
      index = current
    }
  })
  return index
}

export function fullLayerMessage(kind: MemoryKind): string {
  return `${memoryKindLabel(kind)}记忆已满 ${MEMORY_LIMITS[kind]} 条，请先删除或停用部分记忆`
}

export function isValidConversationId(id: string): boolean {
  return CONVERSATION_ID.test(id)
}
```

新建 `src/main/memory/persona-key.ts`：

```ts
import { Buffer } from 'node:buffer'

export const PERSONA_KEY_NONE = '__none__'

const SAFE_CHAR = /^[A-Za-z0-9-]$/

export function personaKeyOf(personaId: string | null): string {
  if (!personaId) return PERSONA_KEY_NONE
  let key = ''
  for (const char of personaId) {
    if (char === '_') {
      key += '__'
    } else if (SAFE_CHAR.test(char)) {
      key += char
    } else {
      key += `_${Buffer.from(char, 'utf8').toString('hex')}_`
    }
  }
  return key
}
```

新建 `src/main/memory/store.ts`：

```ts
import { randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'
import type {
  ConversationMemory,
  MemoryAddInput,
  MemoryDeleteInput,
  MemoryItem,
  MemoryKind,
  MemoryListResult,
  MemoryMutationResult,
  MemoryQuery,
  MemoryUpdateInput
} from '../../shared/types'
import { MEMORY_LIMITS } from '../../shared/types'
import {
  countOfKind,
  findEvictionIndex,
  fullLayerMessage,
  isValidConversationId,
  memoryContentError,
  normalizeMemoryContent
} from '../../shared/memory'
import { AppError } from '../errors'
import {
  atomicWriteJson,
  ensureDir,
  KeyedQueue,
  readJson
} from '../storage/fs'
import { personaKeyOf } from './persona-key'

export interface MemoryStoreOptions {
  now?: () => number
  createId?: () => string
}

export interface MemoryReadResult {
  memory: ConversationMemory
  corrupted: boolean
  exists: boolean
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function toItem(raw: unknown): MemoryItem | null {
  if (!isRecord(raw)) return null
  const id = typeof raw.id === 'string' && raw.id ? raw.id : ''
  const content =
    typeof raw.content === 'string' ? normalizeMemoryContent(raw.content) : ''
  if (!id || !content) return null
  const kind: MemoryKind = raw.kind === 'core' ? 'core' : 'detail'
  return {
    id,
    kind,
    content,
    source: raw.source === 'manual' ? 'manual' : 'auto',
    enabled: raw.enabled !== false,
    createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : 0,
    updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : 0
  }
}

export class MemoryStore {
  private readonly root: string
  private readonly queue = new KeyedQueue()
  private readonly now: () => number
  private readonly createId: () => string

  constructor(dataDir: string, options: MemoryStoreOptions = {}) {
    this.root = join(dataDir, 'memories')
    this.now = options.now ?? Date.now
    this.createId = options.createId ?? (() => randomUUID())
  }

  async read(
    conversationId: string,
    personaId: string | null
  ): Promise<MemoryReadResult> {
    const file = this.fileOf(conversationId, personaId)
    return this.readAt(file, conversationId, personaId)
  }

  async list(input: MemoryQuery): Promise<MemoryListResult> {
    const { memory, corrupted } = await this.read(
      input.conversationId,
      input.personaId
    )
    return {
      items: [...memory.items].sort((a, b) => b.updatedAt - a.updatedAt),
      limits: { ...MEMORY_LIMITS },
      corrupted
    }
  }

  async add(input: MemoryAddInput): Promise<MemoryMutationResult> {
    const file = this.fileOf(input.conversationId, input.personaId)
    return this.queue.run(file, async () => {
      const { memory, corrupted } = await this.readAt(
        file,
        input.conversationId,
        input.personaId
      )
      if (corrupted) {
        return { ok: false, message: '记忆文件损坏，请先清空并重建' }
      }
      const error = memoryContentError(input.kind, input.content)
      if (error) return { ok: false, message: error }

      const content = normalizeMemoryContent(input.content)
      if (countOfKind(memory.items, input.kind) >= MEMORY_LIMITS[input.kind]) {
        const index = findEvictionIndex(memory.items, input.kind)
        if (index === -1) {
          return { ok: false, message: fullLayerMessage(input.kind) }
        }
        memory.items.splice(index, 1)
      }

      const now = this.now()
      const item: MemoryItem = {
        id: this.createId(),
        kind: input.kind,
        content,
        source: 'manual',
        enabled: true,
        createdAt: now,
        updatedAt: now
      }
      memory.items.push(item)
      await this.write(memory)
      return { ok: true, item }
    })
  }

  async update(input: MemoryUpdateInput): Promise<MemoryMutationResult> {
    const file = this.fileOf(input.conversationId, input.personaId)
    return this.queue.run(file, async () => {
      const { memory, corrupted } = await this.readAt(
        file,
        input.conversationId,
        input.personaId
      )
      if (corrupted) {
        return { ok: false, message: '记忆文件损坏，请先清空并重建' }
      }

      const index = memory.items.findIndex((item) => item.id === input.item.id)
      if (index === -1) return { ok: false, message: '记忆不存在' }

      const current = memory.items[index]
      const content = normalizeMemoryContent(input.item.content)
      const error = memoryContentError(input.item.kind, content)
      if (error) return { ok: false, message: error }

      const contentChanged = content !== current.content
      const kindChanged = input.item.kind !== current.kind
      if (
        kindChanged &&
        countOfKind(memory.items, input.item.kind) >=
          MEMORY_LIMITS[input.item.kind]
      ) {
        return { ok: false, message: fullLayerMessage(input.item.kind) }
      }

      const updated: MemoryItem = {
        ...current,
        kind: input.item.kind,
        content,
        enabled: input.item.enabled ?? current.enabled,
        updatedAt:
          contentChanged || kindChanged ? this.now() : current.updatedAt
      }
      memory.items[index] = updated
      await this.write(memory)
      return { ok: true, item: updated }
    })
  }

  async remove(input: MemoryDeleteInput): Promise<{ ok: true }> {
    const file = this.fileOf(input.conversationId, input.personaId)
    return this.queue.run(file, async () => {
      const { memory, corrupted } = await this.readAt(
        file,
        input.conversationId,
        input.personaId
      )
      if (corrupted) return { ok: true as const }

      const next = memory.items.filter((item) => item.id !== input.id)
      if (next.length === memory.items.length) return { ok: true as const }
      memory.items = next
      await this.write(memory)
      return { ok: true as const }
    })
  }

  async clear(input: MemoryQuery): Promise<{ ok: true }> {
    const file = this.fileOf(input.conversationId, input.personaId)
    return this.queue.run(file, async () => {
      const { memory, corrupted, exists } = await this.readAt(
        file,
        input.conversationId,
        input.personaId
      )
      if (!exists && !corrupted) return { ok: true as const }
      memory.items = []
      await this.write(memory)
      return { ok: true as const }
    })
  }

  private fileOf(conversationId: string, personaId: string | null): string {
    if (!isValidConversationId(conversationId)) {
      throw new AppError('not_found', '会话不存在')
    }
    return join(this.root, conversationId, `${personaKeyOf(personaId)}.json`)
  }

  private async readAt(
    file: string,
    conversationId: string,
    personaId: string | null
  ): Promise<MemoryReadResult> {
    const empty: ConversationMemory = {
      conversationId,
      personaId,
      lastExtractedMessageId: null,
      items: []
    }

    let raw: unknown
    try {
      raw = await readJson<unknown>(file)
    } catch {
      return { memory: empty, corrupted: true, exists: true }
    }
    if (raw === null) return { memory: empty, corrupted: false, exists: false }
    if (!isRecord(raw) || !Array.isArray(raw.items)) {
      return { memory: empty, corrupted: true, exists: true }
    }

    return {
      memory: {
        conversationId,
        personaId,
        lastExtractedMessageId:
          typeof raw.lastExtractedMessageId === 'string'
            ? raw.lastExtractedMessageId
            : null,
        items: raw.items
          .map(toItem)
          .filter((item): item is MemoryItem => item !== null)
      },
      corrupted: false,
      exists: true
    }
  }

  private async write(memory: ConversationMemory): Promise<void> {
    const file = this.fileOf(memory.conversationId, memory.personaId)
    await ensureDir(dirname(file))
    await atomicWriteJson(file, memory)
  }
}
```

- [ ] **Step 4: 运行确认通过**

Run:

```powershell
npx vitest run tests/unit/memory-content.test.ts tests/unit/memory-persona-key.test.ts tests/unit/memory-store.test.ts
npm run typecheck
```

Expected: 3 个测试文件全绿；typecheck 无新增错误。

- [ ] **Step 5: 提交**

```powershell
git add src/shared/types.ts src/shared/memory.ts src/main/memory/persona-key.ts src/main/memory/store.ts tests/unit/memory-content.test.ts tests/unit/memory-persona-key.test.ts tests/unit/memory-store.test.ts
git commit -m "feat: add memory contracts and file store"
```

---

### Task 2: 记忆注入块与上下文接线

**Files:**

- Create: `src/main/memory/inject.ts`
- Modify: `src/main/ipc.ts`
- Modify: `src/main/index.ts`
- Test: `tests/unit/memory-inject.test.ts`

- [ ] **Step 1: 写失败测试**

`tests/unit/memory-inject.test.ts`

```ts
import { describe, expect, it } from 'vitest'
import { buildContextMessages } from '../../src/main/chat/context'
import {
  buildMemoryBlock,
  pickMemoryContents,
  renderMemorySection
} from '../../src/main/memory/inject'
import type { ChatMessage, MemoryItem } from '../../src/shared/types'

const HEADER =
  '以下为本会话已积累的记忆，仅供理解上下文，不要主动复述或逐条确认'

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

function message(overrides: Partial<ChatMessage>): ChatMessage {
  return {
    id: 'm1',
    role: 'user',
    kind: 'text',
    content: '',
    status: 'done',
    createdAt: 1,
    ...overrides
  } as ChatMessage
}

describe('记忆注入块', () => {
  it('只注入启用条目，核心在前且按更新时间倒序', () => {
    const block = buildMemoryBlock([
      item({ id: 'a', kind: 'detail', content: '最近在学 Rust', updatedAt: 2 }),
      item({ id: 'b', kind: 'core', content: '用户是后端工程师', updatedAt: 1 }),
      item({ id: 'c', kind: 'detail', content: '用户住在杭州', updatedAt: 3 }),
      item({ id: 'd', kind: 'detail', content: '已停用', enabled: false, updatedAt: 9 })
    ])

    expect(block).toBe(
      [
        HEADER,
        '【核心】\n- 用户是后端工程师',
        '【细节】\n- 用户住在杭州\n- 最近在学 Rust'
      ].join('\n\n')
    )
  })

  it('没有可注入条目时返回 null', () => {
    expect(buildMemoryBlock([])).toBeNull()
    expect(buildMemoryBlock([item({ enabled: false })])).toBeNull()
  })

  it('renderMemorySection 生成标签与列表', () => {
    expect(renderMemorySection('core', ['A', 'B'])).toBe('【核心】\n- A\n- B')
  })

  it('超预算时裁剪最旧条目并至少保留最新 1 条', () => {
    const items = Array.from({ length: 400 }, (_, index) =>
      item({
        id: `m${index}`,
        content: `${'字'.repeat(40)}${index}`,
        updatedAt: index
      })
    )
    const picked = pickMemoryContents(items, 'detail')
    expect(picked.length).toBeGreaterThan(0)
    expect(picked.length).toBeLessThan(400)
    expect(picked[0]).toContain('399')

    const single = pickMemoryContents(
      [item({ id: 'only', content: '字'.repeat(2000), updatedAt: 1 })],
      'detail'
    )
    expect(single).toHaveLength(1)
  })

  it('记忆段拼在 system 末尾且不挤占历史预算', () => {
    const messages: ChatMessage[] = [
      message({ id: 'u1', role: 'user', content: '你好', createdAt: 1 }),
      message({
        id: 'a1',
        role: 'assistant',
        content: '你好呀',
        personaId: null,
        createdAt: 2
      })
    ]
    const longMemory = `【细节】\n- ${'记忆'.repeat(300)}`
    const built = buildContextMessages({
      personaPrompt: '你是助手',
      memoryBlock: longMemory,
      messages,
      budget: 300
    })

    expect(built[0]).toEqual({
      role: 'system',
      content: `你是助手\n\n${longMemory}`
    })
    expect(built.slice(1).map((entry) => entry.content)).toEqual([
      '你好',
      '你好呀'
    ])
  })
})
```

- [ ] **Step 2: 运行确认失败**

Run:

```powershell
npx vitest run tests/unit/memory-inject.test.ts
```

Expected: FAIL，提示无法解析 `../../src/main/memory/inject`。

- [ ] **Step 3: 实现**

新建 `src/main/memory/inject.ts`：

```ts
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
```

修改 `src/main/ipc.ts`：

1. 顶部导入：

```ts
import { buildMemoryBlock } from './memory/inject'
import type { MemoryStore } from './memory/store'
```

2. `IpcDeps` 增加字段：

```ts
export interface IpcDeps {
  configStore: ConfigStore
  repo: ConversationRepo
  chatService: ChatService
  stickerService: StickerService
  memoryStore: MemoryStore
  imagesRoot: string
  getWindow: () => BrowserWindow | null
  onTurnComplete?: (conversationId: string) => void
}
```

3. `registerIpc` 解构处补 `memoryStore`。

4. `chat:send` 中把 `buildContextMessages` 调用改为：

```ts
const persona = configStore.getPersona(updated.personaId)
const memory = await memoryStore.read(updated.id, updated.personaId)
const messages = buildContextMessages({
  messages: updated.messages,
  personaPrompt: persona?.systemPrompt,
  stickerInstruction: buildStickerInstruction(stickerService.list()),
  memoryBlock: buildMemoryBlock(memory.memory.items)
})
```

修改 `src/main/index.ts`：

```ts
import { MemoryStore } from './memory/store'
```

在 `repo` 初始化之后创建：

```ts
const memoryStore = new MemoryStore(dataDir)
```

在 `registerIpc({...})` 中补：

```ts
    memoryStore,
```

- [ ] **Step 4: 运行确认通过**

Run:

```powershell
npx vitest run tests/unit/memory-inject.test.ts tests/unit/
npm run typecheck
```

Expected: 记忆注入测试全绿；既有单元测试不回归；typecheck 通过。

- [ ] **Step 5: 提交**

```powershell
git add src/main/memory/inject.ts src/main/ipc.ts src/main/index.ts tests/unit/memory-inject.test.ts
git commit -m "feat: inject memory into chat context"
```

---

### Task 3: IPC 与预加载接线

**Files:**

- Create: `src/main/memory/handlers.ts`
- Modify: `src/main/ipc.ts`
- Modify: `src/shared/types.ts`
- Modify: `src/preload/index.ts`
- Test: `tests/unit/memory-handlers.test.ts`

- [ ] **Step 1: 写失败测试**

`tests/unit/memory-handlers.test.ts`

```ts
import { describe, expect, it, vi } from 'vitest'
import { createMemoryHandlers } from '../../src/main/memory/handlers'
import type {
  MemoryListResult,
  MemoryMutationResult
} from '../../src/shared/types'

const listResult: MemoryListResult = {
  items: [],
  limits: { core: 60, detail: 300 },
  corrupted: false
}
const mutation: MemoryMutationResult = { ok: true }

function createStore() {
  return {
    list: vi.fn(async () => listResult),
    add: vi.fn(async () => mutation),
    update: vi.fn(async () => mutation),
    remove: vi.fn(async () => ({ ok: true as const })),
    clear: vi.fn(async () => ({ ok: true as const }))
  }
}

describe('createMemoryHandlers', () => {
  it('把参数原样透传给 store', async () => {
    const store = createStore()
    const handlers = createMemoryHandlers(store)

    await handlers.list({ conversationId: 'c1', personaId: 'builtin:coder' })
    await handlers.add({
      conversationId: 'c1',
      personaId: null,
      kind: 'detail',
      content: '用户喜欢喝咖啡'
    })
    await handlers.update({
      conversationId: 'c1',
      personaId: null,
      item: { id: 'm1', kind: 'core', content: '新内容' }
    })
    await handlers.remove({ conversationId: 'c1', personaId: null, id: 'm1' })
    await handlers.clear({ conversationId: 'c1', personaId: null })

    expect(store.list).toHaveBeenCalledWith({
      conversationId: 'c1',
      personaId: 'builtin:coder'
    })
    expect(store.add).toHaveBeenCalledWith({
      conversationId: 'c1',
      personaId: null,
      kind: 'detail',
      content: '用户喜欢喝咖啡'
    })
    expect(store.update).toHaveBeenCalledWith({
      conversationId: 'c1',
      personaId: null,
      item: { id: 'm1', kind: 'core', content: '新内容' }
    })
    expect(store.remove).toHaveBeenCalledWith({
      conversationId: 'c1',
      personaId: null,
      id: 'm1'
    })
    expect(store.clear).toHaveBeenCalledWith({
      conversationId: 'c1',
      personaId: null
    })
  })
})
```

- [ ] **Step 2: 运行确认失败**

Run:

```powershell
npx vitest run tests/unit/memory-handlers.test.ts
```

Expected: FAIL，提示无法解析 `../../src/main/memory/handlers`。

- [ ] **Step 3: 实现**

新建 `src/main/memory/handlers.ts`（不导入 electron，便于单测）：

```ts
import type {
  MemoryAddInput,
  MemoryDeleteInput,
  MemoryListResult,
  MemoryMutationResult,
  MemoryQuery,
  MemoryUpdateInput
} from '../../shared/types'
import type { MemoryStore } from './store'

export interface MemoryHandlers {
  list: (input: MemoryQuery) => Promise<MemoryListResult>
  add: (input: MemoryAddInput) => Promise<MemoryMutationResult>
  update: (input: MemoryUpdateInput) => Promise<MemoryMutationResult>
  remove: (input: MemoryDeleteInput) => Promise<{ ok: true }>
  clear: (input: MemoryQuery) => Promise<{ ok: true }>
}

export function createMemoryHandlers(
  store: Pick<MemoryStore, 'list' | 'add' | 'update' | 'remove' | 'clear'>
): MemoryHandlers {
  return {
    list: (input) => store.list(input),
    add: (input) => store.add(input),
    update: (input) => store.update(input),
    remove: (input) => store.remove(input),
    clear: (input) => store.clear(input)
  }
}
```

修改 `src/shared/types.ts`，在 `AppApi.onImageError` 之后、`revealImage` 之前插入：

```ts
  listMemory(input: MemoryQuery): Promise<MemoryListResult>
  addMemory(input: MemoryAddInput): Promise<MemoryMutationResult>
  updateMemory(input: MemoryUpdateInput): Promise<MemoryMutationResult>
  deleteMemory(input: MemoryDeleteInput): Promise<{ ok: true }>
  clearMemory(input: MemoryQuery): Promise<{ ok: true }>
  onMemoryUpdated(cb: (payload: MemoryUpdatedPayload) => void): () => void
```

修改 `src/main/ipc.ts`：

1. 导入 handler 与类型：

```ts
import { createMemoryHandlers } from './memory/handlers'
import type {
  MemoryAddInput,
  MemoryDeleteInput,
  MemoryQuery,
  MemoryUpdateInput
} from '../shared/types'
```

2. 在 `registerIpc` 内、`chat:send` 注册之前添加：

```ts
const memoryHandlers = createMemoryHandlers(memoryStore)

ipcMain.handle('memory:list', (_event, input: MemoryQuery) =>
  memoryHandlers.list(input)
)
ipcMain.handle('memory:add', (_event, input: MemoryAddInput) =>
  memoryHandlers.add(input)
)
ipcMain.handle('memory:update', (_event, input: MemoryUpdateInput) =>
  memoryHandlers.update(input)
)
ipcMain.handle('memory:delete', (_event, input: MemoryDeleteInput) =>
  memoryHandlers.remove(input)
)
ipcMain.handle('memory:clear', (_event, input: MemoryQuery) =>
  memoryHandlers.clear(input)
)
```

修改 `src/preload/index.ts`，在 `api` 对象中 `onImageError` 之后补：

```ts
  listMemory: (input) => ipcRenderer.invoke('memory:list', input),
  addMemory: (input) => ipcRenderer.invoke('memory:add', input),
  updateMemory: (input) => ipcRenderer.invoke('memory:update', input),
  deleteMemory: (input) => ipcRenderer.invoke('memory:delete', input),
  clearMemory: (input) => ipcRenderer.invoke('memory:clear', input),
  onMemoryUpdated: (callback) => subscribe('memory:updated', callback)
```

- [ ] **Step 4: 运行确认通过**

Run:

```powershell
npx vitest run tests/unit/memory-handlers.test.ts
npm run typecheck
```

Expected: handler 测试通过；`AppApi` 实现完整，typecheck 通过。

- [ ] **Step 5: 提交**

```powershell
git add src/main/memory/handlers.ts src/main/ipc.ts src/shared/types.ts src/preload/index.ts tests/unit/memory-handlers.test.ts
git commit -m "feat: expose memory IPC channels"
```

---

### Task 4: 抽取纯函数与合并规则

**Files:**

- Create: `src/main/memory/extract.ts`
- Create: `src/main/memory/merge.ts`
- Modify: `src/main/memory/store.ts`
- Test: `tests/unit/memory-extract.test.ts`
- Test: `tests/unit/memory-merge.test.ts`
- Modify: `tests/unit/memory-store.test.ts`

- [ ] **Step 1: 写失败测试**

`tests/unit/memory-extract.test.ts`

```ts
import { describe, expect, it } from 'vitest'
import {
  buildExtractionMessages,
  collectTurns,
  meetsExtractionThreshold,
  parseExtractionOutput,
  renderTurns
} from '../../src/main/memory/extract'
import type {
  ChatMessage,
  ConversationMemory,
  MemoryItem
} from '../../src/shared/types'

function message(overrides: Partial<ChatMessage>): ChatMessage {
  return {
    id: 'u1',
    role: 'user',
    kind: 'text',
    content: '帮我看看这个方案',
    status: 'done',
    createdAt: 1,
    ...overrides
  }
}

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

function memory(items: MemoryItem[] = []): ConversationMemory {
  return {
    conversationId: 'c1',
    personaId: 'builtin:coder',
    lastExtractedMessageId: null,
    items
  }
}

describe('collectTurns', () => {
  it('按人格配对已完成的文本回合', () => {
    const messages = [
      message({ id: 'u1' }),
      message({
        id: 'a1',
        role: 'assistant',
        personaId: 'builtin:coder',
        content: '先看依赖'
      })
    ]

    expect(collectTurns(messages, 'builtin:coder', null)).toEqual([
      {
        userMessageId: 'u1',
        userContent: '帮我看看这个方案',
        assistantMessageId: 'a1',
        assistantContent: '先看依赖'
      }
    ])
  })

  it('从游标之后开始收集并忽略其他人格', () => {
    const messages = [
      message({ id: 'u1' }),
      message({ id: 'a1', role: 'assistant', personaId: 'builtin:coder' }),
      message({ id: 'u2', content: '继续' }),
      message({ id: 'a2', role: 'assistant', personaId: 'builtin:writer' }),
      message({ id: 'u3', content: '再说说' }),
      message({
        id: 'a3',
        role: 'assistant',
        personaId: 'builtin:coder',
        content: '好'
      })
    ]

    const turns = collectTurns(messages, 'builtin:coder', 'a1')
    expect(turns.map((turn) => turn.assistantMessageId)).toEqual(['a3'])
  })

  it('跳过流式、出错与非文本消息', () => {
    const messages = [
      message({ id: 'u1', status: 'streaming' }),
      message({ id: 'a1', role: 'assistant', personaId: 'builtin:coder' }),
      message({ id: 'u2' }),
      message({
        id: 'a2',
        role: 'assistant',
        kind: 'image',
        personaId: 'builtin:coder'
      }),
      message({ id: 'u3' }),
      message({
        id: 'a3',
        role: 'assistant',
        personaId: 'builtin:coder',
        status: 'error'
      })
    ]

    expect(collectTurns(messages, 'builtin:coder', null)).toEqual([])
  })
})

describe('renderTurns', () => {
  it('渲染为用户与助手交替的文本', () => {
    expect(
      renderTurns([
        {
          userMessageId: 'u1',
          userContent: '你好',
          assistantMessageId: 'a1',
          assistantContent: '你好呀'
        }
      ])
    ).toBe('用户：你好\n助手：你好呀')
  })
})

describe('meetsExtractionThreshold', () => {
  it('少于 40 字不发起', () => {
    expect(
      meetsExtractionThreshold([
        {
          userMessageId: 'u1',
          userContent: '你好',
          assistantMessageId: 'a1',
          assistantContent: '你好'
        }
      ])
    ).toBe(false)
  })

  it('达到 40 字发起', () => {
    expect(
      meetsExtractionThreshold([
        {
          userMessageId: 'u1',
          userContent: '我'.repeat(20),
          assistantMessageId: 'a1',
          assistantContent: '好'.repeat(20)
        }
      ])
    ).toBe(true)
  })

  it('没有回合不发起', () => {
    expect(meetsExtractionThreshold([])).toBe(false)
  })
})

describe('buildExtractionMessages', () => {
  const turns = [
    {
      userMessageId: 'u1',
      userContent: '我在杭州做前端',
      assistantMessageId: 'a1',
      assistantContent: '了解了'
    }
  ]

  it('使用固定系统提示并包含新增对话', () => {
    const messages = buildExtractionMessages({ turns, memory: memory() })

    expect(messages.map((message) => message.role)).toEqual([
      'system',
      'user'
    ])
    expect(messages[0].content).toContain('JSON 数组')
    expect(messages[1].content).toContain('用户：我在杭州做前端')
    expect(messages[1].content).toContain('助手：了解了')
  })

  it('已有记忆只包含启用项，细节最多 40 条', () => {
    const details = Array.from({ length: 45 }, (_, index) =>
      item({
        id: `d${index}`,
        content: `细节${String(index).padStart(2, '0')}`,
        updatedAt: index + 1
      })
    )
    const messages = buildExtractionMessages({
      turns,
      memory: memory([
        item({ id: 'c1', kind: 'core', content: '用户是前端工程师' }),
        item({ id: 'off', content: '已停用的记忆', enabled: false }),
        ...details
      ])
    })

    expect(messages[1].content).toContain('用户是前端工程师')
    expect(messages[1].content).not.toContain('已停用的记忆')
    expect(messages[1].content).toContain('细节44')
    expect(messages[1].content).toContain('细节05')
    expect(messages[1].content).not.toContain('细节04')
  })
})

describe('parseExtractionOutput', () => {
  it('解析合法数组', () => {
    expect(
      parseExtractionOutput(
        '[{"kind":"core","content":"用户是前端工程师"},{"kind":"detail","content":"项目使用 Electron"}]'
      )
    ).toEqual([
      { kind: 'core', content: '用户是前端工程师' },
      { kind: 'detail', content: '项目使用 Electron' }
    ])
  })

  it('容忍代码块包裹', () => {
    expect(
      parseExtractionOutput(
        '```json\n[{"kind":"detail","content":"用户喜欢手冲咖啡"}]\n```'
      )
    ).toEqual([{ kind: 'detail', content: '用户喜欢手冲咖啡' }])
  })

  it('空数组视为成功', () => {
    expect(parseExtractionOutput('[]')).toEqual([])
  })

  it('非法 JSON 或非数组返回 null', () => {
    expect(parseExtractionOutput('not json')).toBeNull()
    expect(parseExtractionOutput('{"kind":"core"}')).toBeNull()
    expect(parseExtractionOutput('')).toBeNull()
  })

  it('逐条丢弃非法项，全部非法时返回 null', () => {
    expect(
      parseExtractionOutput(
        '[{"kind":"other","content":"x"},{"kind":"core","content":"   "},{"kind":"detail","content":123}]'
      )
    ).toBeNull()

    expect(
      parseExtractionOutput(
        '[{"kind":"core","content":"用户是前端工程师"},{"kind":"other","content":"x"}]'
      )
    ).toEqual([{ kind: 'core', content: '用户是前端工程师' }])

    expect(
      parseExtractionOutput(`[{"kind":"detail","content":"${'字'.repeat(201)}"}]`)
    ).toBeNull()
  })

  it('最多 8 条且 core 最多 3 条', () => {
    const entries = [
      ...Array.from({ length: 5 }, (_, index) => ({
        kind: 'core',
        content: `核心${index}`
      })),
      ...Array.from({ length: 6 }, (_, index) => ({
        kind: 'detail',
        content: `细节${index}`
      }))
    ]

    const parsed = parseExtractionOutput(JSON.stringify(entries))
    expect(parsed).toHaveLength(8)
    expect(parsed?.filter((entry) => entry.kind === 'core')).toHaveLength(3)
  })

  it('同一批内按内容去重且忽略大小写', () => {
    expect(
      parseExtractionOutput(
        '[{"kind":"detail","content":"Use TypeScript"},{"kind":"core","content":"use typescript"}]'
      )
    ).toEqual([{ kind: 'detail', content: 'Use TypeScript' }])
  })
})
```

`tests/unit/memory-merge.test.ts`

```ts
import { describe, expect, it } from 'vitest'
import { mergeExtractedItems } from '../../src/main/memory/merge'
import { MEMORY_LIMITS, type MemoryItem } from '../../src/shared/types'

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

function merge(
  items: MemoryItem[],
  candidates: Array<{ kind: 'core' | 'detail'; content: string }>
) {
  let seq = 0
  return mergeExtractedItems({
    items,
    candidates,
    now: 9_000,
    createId: () => `new-${++seq}`
  })
}

describe('mergeExtractedItems', () => {
  it('新增自动记忆', () => {
    const result = merge([], [
      { kind: 'core', content: '用户是前端工程师' },
      { kind: 'detail', content: '项目使用 Electron' }
    ])

    expect(result.added).toBe(2)
    expect(result.skipped).toBe(0)
    expect(result.evicted).toBe(0)
    expect(result.items.map((entry) => entry.source)).toEqual([
      'auto',
      'auto'
    ])
    expect(result.items[0]).toMatchObject({
      kind: 'core',
      createdAt: 9_000,
      updatedAt: 9_000,
      enabled: true
    })
  })

  it('按内容去重且忽略大小写', () => {
    const result = merge([item({ content: 'Use TypeScript' })], [
      { kind: 'detail', content: ' use   typescript ' }
    ])

    expect(result.added).toBe(0)
    expect(result.skipped).toBe(1)
    expect(result.items).toHaveLength(1)
  })

  it('core 遇到 detail 升级，detail 遇到 core 跳过', () => {
    const upgraded = merge([item({ id: 'keep', kind: 'detail' })], [
      { kind: 'core', content: '用户喜欢喝咖啡' }
    ])
    expect(upgraded.items).toHaveLength(1)
    expect(upgraded.items[0]).toMatchObject({
      id: 'keep',
      kind: 'core',
      updatedAt: 9_000
    })
    expect(upgraded.added).toBe(0)

    const skipped = merge([item({ kind: 'core' })], [
      { kind: 'detail', content: '用户喜欢喝咖啡' }
    ])
    expect(skipped.skipped).toBe(1)
    expect(skipped.items[0].kind).toBe('core')
  })

  it('满层时淘汰最旧的启用自动记忆', () => {
    const items = Array.from({ length: MEMORY_LIMITS.detail }, (_, index) =>
      item({
        id: `auto-${index}`,
        content: `旧细节${index}`,
        updatedAt: index + 1
      })
    )

    const result = merge(items, [{ kind: 'detail', content: '新细节' }])
    expect(result.evicted).toBe(1)
    expect(result.items).toHaveLength(MEMORY_LIMITS.detail)
    expect(result.items.some((entry) => entry.id === 'auto-0')).toBe(false)
    expect(result.items.some((entry) => entry.content === '新细节')).toBe(true)
  })

  it('满层且全部为手动记忆时跳过该条', () => {
    const items = Array.from({ length: MEMORY_LIMITS.core }, (_, index) =>
      item({
        id: `manual-${index}`,
        kind: 'core',
        content: `手动核心${index}`,
        source: 'manual'
      })
    )

    const result = merge(items, [{ kind: 'core', content: '新核心' }])
    expect(result.added).toBe(0)
    expect(result.skipped).toBe(1)
    expect(result.items).toHaveLength(MEMORY_LIMITS.core)
  })

  it('同批次重复内容只保留第一条', () => {
    const result = merge([], [
      { kind: 'detail', content: '用户喜欢喝咖啡' },
      { kind: 'detail', content: '用户喜欢喝咖啡' }
    ])

    expect(result.added).toBe(1)
    expect(result.skipped).toBe(1)
  })

  it('升级目标层已满且无可淘汰条目时保持原样', () => {
    const manualCore = Array.from({ length: MEMORY_LIMITS.core }, (_, index) =>
      item({
        id: `c${index}`,
        kind: 'core',
        content: `手动核心${index}`,
        source: 'manual'
      })
    )

    const result = merge(
      [...manualCore, item({ id: 'd1' })],
      [{ kind: 'core', content: '用户喜欢喝咖啡' }]
    )

    expect(result.skipped).toBe(1)
    expect(result.items.find((entry) => entry.id === 'd1')?.kind).toBe('detail')
  })
})
```

在 `tests/unit/memory-store.test.ts` 的 `describe('MemoryStore')` 内追加：

```ts
  it('抽取结果写盘并推进游标', async () => {
    await writeMemory(
      'c1',
      null,
      [item({ id: 'm1', content: '用户喜欢喝咖啡' })],
      'a0'
    )

    const result = await store().applyExtraction({
      conversationId: 'c1',
      personaId: null,
      candidates: [
        { kind: 'detail', content: '用户喜欢喝咖啡' },
        { kind: 'core', content: '用户是前端工程师' }
      ],
      lastExtractedMessageId: 'a9'
    })

    expect(result.ok).toBe(true)
    const after = await store().read('c1', null)
    expect(after.memory.lastExtractedMessageId).toBe('a9')
    expect(after.memory.items.map((entry) => entry.content)).toEqual([
      '用户喜欢喝咖啡',
      '用户是前端工程师'
    ])
  })

  it('空抽取结果仍推进游标', async () => {
    const result = await store().applyExtraction({
      conversationId: 'c1',
      personaId: null,
      candidates: [],
      lastExtractedMessageId: 'a1'
    })

    expect(result.ok).toBe(true)
    expect(
      (await store().read('c1', null)).memory.lastExtractedMessageId
    ).toBe('a1')
  })

  it('记忆文件损坏时不覆盖且不推进游标', async () => {
    const file = join(dataDir, 'memories', 'c1', '__none__.json')
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, '{ broken', 'utf8')

    const result = await store().applyExtraction({
      conversationId: 'c1',
      personaId: null,
      candidates: [{ kind: 'detail', content: '用户喜欢喝咖啡' }],
      lastExtractedMessageId: 'a1'
    })

    expect(result.ok).toBe(false)
    expect(await readFile(file, 'utf8')).toBe('{ broken')
  })
```

- [ ] **Step 2: 运行确认失败**

Run:

```powershell
npx vitest run tests/unit/memory-extract.test.ts tests/unit/memory-merge.test.ts tests/unit/memory-store.test.ts
```

Expected: FAIL，提示无法解析 `../../src/main/memory/extract`、`../../src/main/memory/merge`，以及 `applyExtraction` 不存在。

- [ ] **Step 3: 实现**

新建 `src/main/memory/extract.ts`：

```ts
import type {
  ChatMessage,
  ChatRequestMessage,
  ConversationMemory,
  MemoryKind
} from '../../shared/types'
import { MEMORY_CONTENT_LIMITS } from '../../shared/types'
import {
  memoryContentLength,
  normalizeMemoryContent
} from '../../shared/memory'

export interface MemoryTurn {
  userMessageId: string
  userContent: string
  assistantMessageId: string
  assistantContent: string
}

export interface MemoryCandidate {
  kind: MemoryKind
  content: string
}

export const EXTRACTION_MAX_ITEMS = 8
export const EXTRACTION_MAX_CORE = 3
export const EXTRACTION_MIN_CHARS = 40
export const EXTRACTION_DETAIL_CONTEXT_LIMIT = 40

const SYSTEM_PROMPT = [
  '你是记忆整理助手。请从下面的对话中提取值得长期记住的事实与偏好。',
  '要求：',
  '1. 只输出 JSON 数组，不要输出解释、前后缀或代码块标记。',
  '2. 元素形如 {"kind":"core","content":"..."}，kind 只能是 core 或 detail。',
  '3. core 表示长期稳定的用户事实、身份、偏好或明确要求；detail 表示具体事件、项目细节或一次性约定。',
  '4. 每条记忆必须是单句陈述，不要包含换行，不要编造对话中没有出现的信息。',
  '5. 最多 8 条，其中 core 最多 3 条；没有值得记录的内容时输出 []。'
].join('\n')

function isFinalText(message: ChatMessage): boolean {
  return (
    message.kind === 'text' &&
    (message.status === 'done' || message.status === 'aborted') &&
    normalizeMemoryContent(message.content) !== ''
  )
}

export function collectTurns(
  messages: ChatMessage[],
  personaId: string | null,
  cursor: string | null
): MemoryTurn[] {
  let start = 0
  if (cursor) {
    const index = messages.findIndex((message) => message.id === cursor)
    if (index !== -1) start = index + 1
  }

  const turns: MemoryTurn[] = []
  let pending: ChatMessage | null = null

  for (let index = start; index < messages.length; index += 1) {
    const message = messages[index]
    if (message.role === 'user') {
      pending = isFinalText(message) ? message : null
      continue
    }
    if (message.role !== 'assistant') continue
    if ((message.personaId ?? null) !== personaId) continue

    const current = pending
    pending = null
    if (!current || !isFinalText(message)) continue

    turns.push({
      userMessageId: current.id,
      userContent: current.content,
      assistantMessageId: message.id,
      assistantContent: message.content
    })
  }

  return turns
}

export function renderTurns(turns: MemoryTurn[]): string {
  return turns
    .map(
      (turn) =>
        `用户：${normalizeMemoryContent(turn.userContent)}\n助手：${normalizeMemoryContent(turn.assistantContent)}`
    )
    .join('\n\n')
}

export function extractionCharCount(turns: MemoryTurn[]): number {
  return turns.reduce(
    (total, turn) =>
      total +
      memoryContentLength(turn.userContent) +
      memoryContentLength(turn.assistantContent),
    0
  )
}

export function meetsExtractionThreshold(turns: MemoryTurn[]): boolean {
  return turns.length > 0 && extractionCharCount(turns) >= EXTRACTION_MIN_CHARS
}

export function summarizeMemory(memory: ConversationMemory): string {
  const enabled = memory.items.filter((item) => item.enabled)
  const core = enabled.filter((item) => item.kind === 'core')
  const detail = enabled
    .filter((item) => item.kind === 'detail')
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, EXTRACTION_DETAIL_CONTEXT_LIMIT)

  return [
    '核心记忆：',
    ...(core.length ? core.map((item) => `- ${item.content}`) : ['（暂无）']),
    '细节记忆：',
    ...(detail.length ? detail.map((item) => `- ${item.content}`) : ['（暂无）'])
  ].join('\n')
}

export function buildExtractionMessages(input: {
  turns: MemoryTurn[]
  memory: ConversationMemory
}): ChatRequestMessage[] {
  const userContent = [
    '已有记忆（避免重复）：',
    summarizeMemory(input.memory),
    '',
    '新增对话：',
    renderTurns(input.turns)
  ].join('\n')

  return [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: userContent }
  ]
}

function parseCandidates(value: unknown[]): MemoryCandidate[] {
  const candidates: MemoryCandidate[] = []
  const seen = new Set<string>()
  let coreCount = 0

  for (const entry of value) {
    if (candidates.length >= EXTRACTION_MAX_ITEMS) break
    if (typeof entry !== 'object' || entry === null) continue
    const record = entry as Record<string, unknown>
    const kind = record.kind
    if (kind !== 'core' && kind !== 'detail') continue
    if (typeof record.content !== 'string') continue

    const content = normalizeMemoryContent(record.content)
    if (!content) continue
    if (memoryContentLength(content) > MEMORY_CONTENT_LIMITS[kind]) continue
    if (kind === 'core' && coreCount >= EXTRACTION_MAX_CORE) continue

    const key = content.toLowerCase()
    if (seen.has(key)) continue

    seen.add(key)
    if (kind === 'core') coreCount += 1
    candidates.push({ kind, content })
  }

  return candidates
}

export function parseExtractionOutput(raw: string): MemoryCandidate[] | null {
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
  if (payload.length === 0) return []

  const candidates = parseCandidates(payload)
  return candidates.length > 0 ? candidates : null
}
```

新建 `src/main/memory/merge.ts`：

```ts
import type { MemoryItem } from '../../shared/types'
import { MEMORY_LIMITS } from '../../shared/types'
import {
  countOfKind,
  findEvictionIndex,
  normalizeMemoryContent
} from '../../shared/memory'
import type { MemoryCandidate } from './extract'

export interface MergeExtractedInput {
  items: MemoryItem[]
  candidates: MemoryCandidate[]
  now: number
  createId: () => string
}

export interface MergeExtractedResult {
  items: MemoryItem[]
  added: number
  skipped: number
  evicted: number
}

function keyOf(content: string): string {
  return normalizeMemoryContent(content).toLowerCase()
}

export function mergeExtractedItems(
  input: MergeExtractedInput
): MergeExtractedResult {
  const next = input.items.map((item) => ({ ...item }))
  let added = 0
  let skipped = 0
  let evicted = 0

  const indexByContent = new Map<string, number>()
  const reindex = (): void => {
    indexByContent.clear()
    next.forEach((item, index) => indexByContent.set(keyOf(item.content), index))
  }
  reindex()

  for (const candidate of input.candidates) {
    const content = normalizeMemoryContent(candidate.content)
    if (!content) {
      skipped += 1
      continue
    }

    const key = keyOf(content)
    const existingIndex = indexByContent.get(key)

    if (existingIndex !== undefined) {
      const existing = next[existingIndex]
      if (candidate.kind !== 'core' || existing.kind !== 'detail') {
        skipped += 1
        continue
      }

      if (countOfKind(next, 'core') >= MEMORY_LIMITS.core) {
        const evictIndex = findEvictionIndex(next, 'core')
        if (evictIndex === -1) {
          skipped += 1
          continue
        }
        next.splice(evictIndex, 1)
        evicted += 1
        reindex()
      }

      const target = indexByContent.get(key)
      if (target === undefined) {
        skipped += 1
        continue
      }
      next[target] = { ...next[target], kind: 'core', updatedAt: input.now }
      continue
    }

    if (countOfKind(next, candidate.kind) >= MEMORY_LIMITS[candidate.kind]) {
      const evictIndex = findEvictionIndex(next, candidate.kind)
      if (evictIndex === -1) {
        skipped += 1
        continue
      }
      next.splice(evictIndex, 1)
      evicted += 1
      reindex()
    }

    next.push({
      id: input.createId(),
      kind: candidate.kind,
      content,
      source: 'auto',
      enabled: true,
      createdAt: input.now,
      updatedAt: input.now
    })
    indexByContent.set(key, next.length - 1)
    added += 1
  }

  return { items: next, added, skipped, evicted }
}
```

修改 `src/main/memory/store.ts`：

1. 顶部追加导入：

```ts
import type { MemoryCandidate } from './extract'
import { mergeExtractedItems } from './merge'
```

2. 在 `MemoryReadResult` 之后追加：

```ts
export interface ApplyExtractionInput {
  conversationId: string
  personaId: string | null
  candidates: MemoryCandidate[]
  lastExtractedMessageId: string
}

export interface ApplyExtractionResult {
  ok: boolean
  memory: ConversationMemory
}
```

3. 在 `clear()` 之后、`fileOf()` 之前追加：

```ts
  async applyExtraction(
    input: ApplyExtractionInput
  ): Promise<ApplyExtractionResult> {
    const file = this.fileOf(input.conversationId, input.personaId)
    return this.queue.run(file, async () => {
      const { memory, corrupted } = await this.readAt(
        file,
        input.conversationId,
        input.personaId
      )
      if (corrupted) return { ok: false, memory }

      const merged = mergeExtractedItems({
        items: memory.items,
        candidates: input.candidates,
        now: this.now(),
        createId: this.createId
      })

      memory.items = merged.items
      memory.lastExtractedMessageId = input.lastExtractedMessageId
      await this.write(memory)
      return { ok: true, memory }
    })
  }
```

- [ ] **Step 4: 运行确认通过**

Run:

```powershell
npx vitest run tests/unit/memory-extract.test.ts tests/unit/memory-merge.test.ts tests/unit/memory-store.test.ts
npm run typecheck
```

Expected: 3 个测试文件全绿；typecheck 通过。

- [ ] **Step 5: 提交**

```powershell
git add src/main/memory/extract.ts src/main/memory/merge.ts src/main/memory/store.ts tests/unit/memory-extract.test.ts tests/unit/memory-merge.test.ts tests/unit/memory-store.test.ts
git commit -m "feat: add memory extraction and merge rules"
```

---

### Task 5: 抽取服务与回合触发

**Files:**

- Create: `src/main/memory/extractor.ts`
- Modify: `src/main/ipc.ts`
- Modify: `src/main/index.ts`
- Test: `tests/unit/memory-extractor.test.ts`

- [ ] **Step 1: 写失败测试**

`tests/unit/memory-extractor.test.ts`

```ts
import { describe, expect, it, vi } from 'vitest'
import { MemoryExtractor } from '../../src/main/memory/extractor'
import type { ApplyExtractionInput } from '../../src/main/memory/store'
import type {
  ChatMessage,
  ChatProfileSecret,
  ChatRequestMessage,
  Conversation,
  ConversationMemory
} from '../../src/shared/types'

const LONG =
  '这是一段足够长的文本内容用来触发记忆抽取流程需要至少四十个字符'

const profile: ChatProfileSecret = {
  baseUrl: 'http://127.0.0.1:9',
  model: 'fake',
  apiKey: 'k',
  temperature: 0.7
}

interface CompleteParams {
  profile: ChatProfileSecret
  messages: ChatRequestMessage[]
  signal?: AbortSignal
  temperature?: number
  maxTokens?: number
}

function message(overrides: Partial<ChatMessage>): ChatMessage {
  return {
    id: 'u1',
    role: 'user',
    kind: 'text',
    content: LONG,
    status: 'done',
    createdAt: 1,
    ...overrides
  }
}

function conversation(id: string, messages: ChatMessage[]): Conversation {
  return {
    id,
    title: '测试会话',
    createdAt: 1,
    updatedAt: 1,
    profileId: 'p1',
    personaId: 'builtin:coder',
    messages
  }
}

const turns: ChatMessage[] = [
  message({ id: 'u1', personaId: 'builtin:coder' }),
  message({
    id: 'a1',
    role: 'assistant',
    personaId: 'builtin:coder',
    content: LONG
  })
]

function createHarness(
  options: {
    messages?: ChatMessage[]
    completion?: string
    hasProfile?: boolean
  } = {}
) {
  const memory: ConversationMemory = {
    conversationId: 'c1',
    personaId: 'builtin:coder',
    lastExtractedMessageId: null,
    items: []
  }

  const store = {
    read: vi.fn(async (conversationId: string, personaId: string | null) => ({
      memory: {
        ...memory,
        conversationId,
        personaId,
        items: [...memory.items]
      },
      corrupted: false,
      exists: true
    })),
    applyExtraction: vi.fn(async (input: ApplyExtractionInput) => {
      memory.lastExtractedMessageId = input.lastExtractedMessageId
      memory.items = [
        ...memory.items,
        ...input.candidates.map((candidate, index) => ({
          id: `auto-${index}`,
          kind: candidate.kind,
          content: candidate.content,
          source: 'auto' as const,
          enabled: true,
          createdAt: 1,
          updatedAt: 1
        }))
      ]
      return { ok: true, memory }
    })
  }

  const onUpdated = vi.fn()
  const complete = vi.fn(async (_params: CompleteParams) =>
    options.completion === undefined ? '[]' : options.completion
  )

  const extractor = new MemoryExtractor({
    store,
    repo: {
      get: vi.fn(async (id: string) =>
        conversation(id, options.messages ?? turns)
      )
    },
    configStore: {
      getProfileSecret: vi.fn(() =>
        options.hasProfile === false ? null : profile
      )
    },
    chatService: { complete },
    onUpdated
  })

  return { extractor, store, complete, onUpdated }
}

describe('MemoryExtractor', () => {
  it('抽取成功后合并记忆并推进游标', async () => {
    const harness = createHarness({
      completion: '[{"kind":"core","content":"用户是前端工程师"}]'
    })

    harness.extractor.schedule('c1', 'builtin:coder')
    await harness.extractor.drainForTest()

    expect(harness.complete).toHaveBeenCalledTimes(1)
    const params = harness.complete.mock.calls[0][0]
    expect(params.temperature).toBe(0.2)
    expect(params.maxTokens).toBe(600)
    expect(params.messages[0].role).toBe('system')
    expect(harness.store.applyExtraction).toHaveBeenCalledWith({
      conversationId: 'c1',
      personaId: 'builtin:coder',
      candidates: [{ kind: 'core', content: '用户是前端工程师' }],
      lastExtractedMessageId: 'a1'
    })
    expect(harness.onUpdated).toHaveBeenCalledWith('c1', 'builtin:coder')
  })

  it('新增内容不足 40 字时不发起请求', async () => {
    const harness = createHarness({
      messages: [
        message({ id: 'u1', content: '短' }),
        message({
          id: 'a1',
          role: 'assistant',
          personaId: 'builtin:coder',
          content: '短'
        })
      ]
    })

    harness.extractor.schedule('c1', 'builtin:coder')
    await harness.extractor.drainForTest()

    expect(harness.complete).not.toHaveBeenCalled()
    expect(harness.store.applyExtraction).not.toHaveBeenCalled()
  })

  it('解析失败时不合并且不推进游标', async () => {
    const harness = createHarness({ completion: 'not json' })

    harness.extractor.schedule('c1', 'builtin:coder')
    await harness.extractor.drainForTest()

    expect(harness.complete).toHaveBeenCalledTimes(1)
    expect(harness.store.applyExtraction).not.toHaveBeenCalled()
    expect(harness.onUpdated).not.toHaveBeenCalled()
  })

  it('会话没有可用模型配置时跳过', async () => {
    const harness = createHarness({ hasProfile: false })

    harness.extractor.schedule('c1', 'builtin:coder')
    await harness.extractor.drainForTest()

    expect(harness.complete).not.toHaveBeenCalled()
  })

  it('aborted 回合也参与抽取，空数组推进游标', async () => {
    const harness = createHarness({
      messages: [
        message({ id: 'u1', personaId: 'builtin:coder' }),
        message({
          id: 'a1',
          role: 'assistant',
          personaId: 'builtin:coder',
          status: 'aborted',
          content: LONG
        })
      ],
      completion: '[]'
    })

    harness.extractor.schedule('c1', 'builtin:coder')
    await harness.extractor.drainForTest()

    expect(harness.complete).toHaveBeenCalledTimes(1)
    expect(harness.store.applyExtraction).toHaveBeenCalledWith({
      conversationId: 'c1',
      personaId: 'builtin:coder',
      candidates: [],
      lastExtractedMessageId: 'a1'
    })
    expect(harness.onUpdated).toHaveBeenCalledWith('c1', 'builtin:coder')
  })

  it('同一会话重复触发时只抽取一次', async () => {
    const harness = createHarness()

    harness.extractor.schedule('c1', 'builtin:coder')
    harness.extractor.schedule('c1', 'builtin:coder')
    await harness.extractor.drainForTest()

    expect(harness.complete).toHaveBeenCalledTimes(1)
  })

  it('不同会话全局串行执行', async () => {
    let active = 0
    let peak = 0
    const harness = createHarness()

    harness.complete.mockImplementation(async () => {
      active += 1
      peak = Math.max(peak, active)
      await new Promise((resolve) => setTimeout(resolve, 5))
      active -= 1
      return '[]'
    })

    harness.extractor.schedule('c1', 'builtin:coder')
    harness.extractor.schedule('c2', 'builtin:coder')
    await harness.extractor.drainForTest()

    expect(harness.complete).toHaveBeenCalledTimes(2)
    expect(peak).toBe(1)
  })
})
```

- [ ] **Step 2: 运行确认失败**

Run:

```powershell
npx vitest run tests/unit/memory-extractor.test.ts
```

Expected: FAIL，提示无法解析 `../../src/main/memory/extractor`。

- [ ] **Step 3: 实现**

新建 `src/main/memory/extractor.ts`：

```ts
import type { ChatProfileSecret } from '../../shared/types'
import type { ChatService } from '../chat/service'
import type { ConfigStore } from '../storage/config'
import type { ConversationRepo } from '../storage/conversations'
import {
  buildExtractionMessages,
  collectTurns,
  meetsExtractionThreshold,
  parseExtractionOutput
} from './extract'
import type { MemoryStore } from './store'

export interface MemoryExtractorDeps {
  store: MemoryStore
  repo: Pick<ConversationRepo, 'get'>
  configStore: Pick<ConfigStore, 'getProfileSecret'>
  chatService: Pick<ChatService, 'complete'>
  onUpdated?: (conversationId: string, personaId: string | null) => void
  onError?: (error: unknown) => void
}

export class MemoryExtractor {
  private readonly pending = new Map<string, string | null>()
  private running = false

  constructor(private readonly deps: MemoryExtractorDeps) {}

  schedule(conversationId: string, personaId: string | null): void {
    this.pending.set(conversationId, personaId)
    void this.loop()
  }

  async drainForTest(): Promise<void> {
    while (this.running || this.pending.size > 0) {
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
  }

  private async loop(): Promise<void> {
    if (this.running) return
    this.running = true
    try {
      while (this.pending.size > 0) {
        const next = this.pending.entries().next()
        if (next.done) break
        const [conversationId, personaId] = next.value
        this.pending.delete(conversationId)
        await this.runOne(conversationId, personaId)
      }
    } finally {
      this.running = false
    }
  }

  private async runOne(
    conversationId: string,
    personaId: string | null
  ): Promise<void> {
    try {
      await this.extract(conversationId, personaId)
    } catch (error) {
      this.deps.onError?.(error)
    }
  }

  private async extract(
    conversationId: string,
    personaId: string | null
  ): Promise<void> {
    const { store, repo, configStore, chatService } = this.deps

    let conversation
    try {
      conversation = await repo.get(conversationId)
    } catch {
      return
    }

    const { memory, corrupted } = await store.read(conversationId, personaId)
    if (corrupted) return

    const turns = collectTurns(
      conversation.messages,
      personaId,
      memory.lastExtractedMessageId
    )
    if (!meetsExtractionThreshold(turns)) return

    const profile: ChatProfileSecret | null = configStore.getProfileSecret(
      conversation.profileId
    )
    if (!profile) return

    const raw = await chatService.complete({
      profile,
      messages: buildExtractionMessages({ turns, memory }),
      temperature: 0.2,
      maxTokens: 600
    })

    const candidates = parseExtractionOutput(raw)
    if (!candidates) return

    const lastTurn = turns[turns.length - 1]
    const result = await store.applyExtraction({
      conversationId,
      personaId,
      candidates,
      lastExtractedMessageId: lastTurn.assistantMessageId
    })

    if (result.ok) this.deps.onUpdated?.(conversationId, personaId)
  }
}
```

修改 `src/main/ipc.ts`：

1. `IpcDeps.onTurnComplete` 签名改为：

```ts
  onTurnComplete?: (conversationId: string, personaId: string | null) => void
```

2. `runStream` 的参数对象与解构增加 `personaId`：

```ts
  async function runStream(params: {
    conversationId: string
    messageId: string
    personaId: string | null
    profile: ChatProfileSecret
    messages: ChatRequestMessage[]
    controller: AbortController
  }): Promise<void> {
    const {
      conversationId,
      messageId,
      personaId,
      profile,
      messages,
      controller
    } = params
```

3. 成功分支：

```ts
      send('chat:done', { conversationId, messageId, content })
      onTurnComplete?.(conversationId, personaId)
```

4. catch 分支在 `send('chat:error', ...)` 之后追加：

```ts
      if (status === 'aborted') {
        onTurnComplete?.(conversationId, personaId)
      }
```

5. `chat:send` 中的 `void runStream({ ... })` 增加：

```ts
      personaId: conversation.personaId,
```

修改 `src/main/index.ts`：

1. 顶部导入：

```ts
import { MemoryExtractor } from './memory/extractor'
import { MemoryStore } from './memory/store'
```

（`MemoryStore` 若 Task 2 已导入，则只补 `MemoryExtractor`。）

2. 把 `registerIpc` 之前的构造改为：

```ts
  const chatService = new ChatService()
  const memoryStore = new MemoryStore(dataDir)
  const memoryExtractor = new MemoryExtractor({
    store: memoryStore,
    repo,
    configStore,
    chatService,
    onUpdated: (conversationId, personaId) => {
      mainWindow?.webContents.send('memory:updated', {
        conversationId,
        personaId
      })
    },
    onError: (error) => {
      console.error('记忆抽取失败', error)
    }
  })

  registerIpc({
    configStore,
    repo,
    chatService,
    stickerService: new StickerService(stickersDir, builtinStickersDir, configStore),
    imagesRoot: imagesDir,
    memoryStore,
    getWindow: () => mainWindow,
    onTurnComplete: (conversationId, personaId) => {
      memoryExtractor.schedule(conversationId, personaId)
    }
  })
```

- [ ] **Step 4: 运行确认通过**

Run:

```powershell
npx vitest run tests/unit/memory-extractor.test.ts
npm run typecheck
```

Expected: 提取服务测试全绿；typecheck 通过。

- [ ] **Step 5: 提交**

```powershell
git add src/main/memory/extractor.ts src/main/ipc.ts src/main/index.ts tests/unit/memory-extractor.test.ts
git commit -m "feat: extract memory after chat turns"
```

---

### Task 6: 记忆抽屉 UI 与 chatStore 记忆字段

**Files:**

- Create: `src/renderer/src/components/MemoryDrawer.tsx`
- Modify: `src/renderer/src/stores/chatStore.ts`
- Modify: `src/renderer/src/components/ChatHeader.tsx`
- Modify: `src/renderer/src/App.tsx`
- Test: `tests/unit/chat-store-memory.test.ts`
- Test: `tests/component/memory-drawer.test.tsx`
- Modify: `tests/component/chat-header.test.tsx`
- Modify: `tests/unit/chat-store-image.test.ts`
- Modify: `tsconfig.node.json`
- Modify: `tsconfig.web.json`

- [ ] **Step 1: 写失败测试**

`tests/unit/chat-store-memory.test.ts`

```ts
// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  AppApi,
  Conversation,
  MemoryListResult,
  MemoryUpdatedPayload
} from '../../src/shared/types'
import { useChatStore } from '../../src/renderer/src/stores/chatStore'

const profile = {
  id: 'm1',
  name: '本地模型',
  baseUrl: 'http://127.0.0.1:9/v1',
  model: 'test',
  apiKeyMasked: 'sk-***',
  temperature: 0.7
}

const configView = {
  version: 1 as const,
  profiles: [profile],
  activeProfileId: 'm1',
  imageProfiles: [],
  activeImageProfileId: null,
  personas: [],
  stickers: [],
  sidebarCollapsed: false
}

function conversation(overrides: Partial<Conversation> = {}): Conversation {
  return {
    id: 'c1',
    title: '新对话',
    createdAt: 1,
    updatedAt: 1,
    profileId: 'm1',
    personaId: null,
    messages: [],
    ...overrides
  }
}

function memoryResult(items: MemoryListResult['items'] = []): MemoryListResult {
  return { items, limits: { core: 60, detail: 300 }, corrupted: false }
}

function memoryItem(id: string, content: string): MemoryListResult['items'][number] {
  return {
    id,
    kind: 'detail',
    content,
    source: 'manual',
    enabled: true,
    createdAt: 1,
    updatedAt: 1
  }
}

let memoryUpdated: ((payload: MemoryUpdatedPayload) => void) | null = null
let conversations: Conversation[]
let memoryByPersona: Record<string, MemoryListResult>

function createApi() {
  return {
    getConfig: vi.fn(async () => ({
      config: configView,
      activeProfile: profile,
      activeImageProfile: null,
      builtinPersonas: []
    })),
    listConversations: vi.fn(async () =>
      conversations.map((item) => ({
        id: item.id,
        title: item.title,
        updatedAt: item.updatedAt,
        profileId: item.profileId,
        personaId: item.personaId
      }))
    ),
    getConversation: vi.fn(
      async (id: string) => conversations.find((item) => item.id === id)!
    ),
    listStickers: vi.fn(async () => []),
    listMemory: vi.fn(async (input: { personaId: string | null }) =>
      memoryByPersona[input.personaId ?? '__none__'] ?? memoryResult()
    ),
    addMemory: vi.fn(async (input: { kind: 'core' | 'detail'; content: string }) => ({
      ok: true as const,
      item: memoryItem('new', input.content)
    })),
    updateMemory: vi.fn(async () => ({ ok: true as const })),
    deleteMemory: vi.fn(async () => ({ ok: true as const })),
    clearMemory: vi.fn(async () => ({ ok: true as const })),
    setConversationPersona: vi.fn(
      async (_id: string, _personaId: string | null) => conversation()
    ),
    onChatDelta: vi.fn((_callback: (payload: unknown) => void) => () => {}),
    onChatDone: vi.fn((_callback: (payload: unknown) => void) => () => {}),
    onChatError: vi.fn((_callback: (payload: unknown) => void) => () => {}),
    onImageProgress: vi.fn((_callback: (payload: unknown) => void) => () => {}),
    onImageDone: vi.fn((_callback: (payload: unknown) => void) => () => {}),
    onImageError: vi.fn((_callback: (payload: unknown) => void) => () => {}),
    onMemoryUpdated: vi.fn((callback: (payload: MemoryUpdatedPayload) => void) => {
      memoryUpdated = callback
      return () => {}
    })
  }
}

let api: ReturnType<typeof createApi>

function state() {
  return useChatStore.getState()
}

beforeEach(async () => {
  vi.clearAllMocks()
  memoryUpdated = null
  conversations = [conversation()]
  memoryByPersona = {}

  api = createApi()
  Object.defineProperty(window, 'api', {
    value: api as unknown as AppApi,
    configurable: true
  })

  useChatStore.setState({
    initialized: false,
    config: null,
    activeProfile: null,
    activeImageProfile: null,
    builtinPersonas: [],
    stickers: [],
    conversations: [],
    current: null,
    streams: {},
    imageProgress: {},
    sidebarCollapsed: false,
    settingsOpen: false,
    draft: '',
    imageMode: 'chat',
    error: null,
    memory: null,
    memoryOpen: false,
    memoryError: null
  })

  await state().init()
})

describe('chatStore memory', () => {
  it('初始化后加载当前会话当前人格的记忆', () => {
    expect(api.listMemory).toHaveBeenCalledWith({ conversationId: 'c1', personaId: null })
    expect(state().memory).toEqual(memoryResult())
  })

  it('切换人格后重新加载该人格的记忆', async () => {
    memoryByPersona['builtin:coder'] = memoryResult([memoryItem('m1', '偏好 TypeScript')])

    await state().setPersona('builtin:coder')

    expect(api.listMemory).toHaveBeenLastCalledWith({
      conversationId: 'c1',
      personaId: 'builtin:coder'
    })
    expect(state().memory?.items).toHaveLength(1)
  })

  it('记忆更新事件只刷新当前会话当前人格', async () => {
    const before = api.listMemory.mock.calls.length

    memoryUpdated?.({ conversationId: 'c1', personaId: 'builtin:coder' })
    await Promise.resolve()
    expect(api.listMemory).toHaveBeenCalledTimes(before)

    memoryUpdated?.({ conversationId: 'c1', personaId: null })
    await vi.waitFor(() => expect(api.listMemory.mock.calls.length).toBe(before + 1))
  })

  it('添加记忆失败时返回后端文案且不刷新', async () => {
    api.addMemory.mockResolvedValueOnce({
      ok: false,
      message: '细节记忆已满 300 条，请先删除或停用部分记忆'
    })

    const message = await state().addMemory('detail', '用户喜欢喝咖啡')

    expect(message).toBe('细节记忆已满 300 条，请先删除或停用部分记忆')
    expect(api.listMemory).toHaveBeenCalledTimes(1)
  })

  it('添加记忆成功后刷新列表', async () => {
    const message = await state().addMemory('core', '用户叫小林')

    expect(message).toBeNull()
    expect(api.addMemory).toHaveBeenCalledWith({
      conversationId: 'c1',
      personaId: null,
      kind: 'core',
      content: '用户叫小林'
    })
    expect(api.listMemory).toHaveBeenCalledTimes(2)
  })

  it('删除当前会话时清空记忆状态', async () => {
    useChatStore.setState({
      memoryOpen: true,
      memory: memoryResult([memoryItem('m1', '甲')])
    })

    await state().deleteConversation('c1')

    expect(state().memory).toBeNull()
    expect(state().memoryOpen).toBe(false)
  })
})
```

`tests/component/memory-drawer.test.tsx`

```tsx
// @vitest-environment jsdom
import type { ComponentProps } from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import MemoryDrawer from '@renderer/components/MemoryDrawer'
import type { MemoryItem, MemoryListResult } from '@shared/types'

const items: MemoryItem[] = [
  {
    id: 'm1',
    kind: 'core',
    content: '用户叫小林',
    source: 'auto',
    enabled: true,
    createdAt: 1,
    updatedAt: 2
  },
  {
    id: 'm2',
    kind: 'detail',
    content: '用户每周五写周报',
    source: 'manual',
    enabled: false,
    createdAt: 1,
    updatedAt: 1
  }
]

function memory(overrides: Partial<MemoryListResult> = {}): MemoryListResult {
  return { items, limits: { core: 60, detail: 300 }, corrupted: false, ...overrides }
}

function setup(overrides: Partial<ComponentProps<typeof MemoryDrawer>> = {}) {
  const props = {
    open: true,
    personaName: '编程搭子',
    memory: memory(),
    error: null,
    onClose: vi.fn(),
    onAdd: vi.fn(async () => null),
    onUpdate: vi.fn(async () => null),
    onDelete: vi.fn(async () => {}),
    onClear: vi.fn(async () => {}),
    ...overrides
  }
  render(<MemoryDrawer {...props} />)
  return props
}

describe('MemoryDrawer', () => {
  it('显示标题、分组计数与来源标记', () => {
    setup()

    expect(
      screen.getByRole('dialog', { name: '本会话当前人格的记忆' })
    ).not.toBeNull()
    expect(screen.getByText('记忆 · 编程搭子')).not.toBeNull()
    expect(screen.getByText('1/60')).not.toBeNull()
    expect(screen.getByText('1/300')).not.toBeNull()
    expect(screen.getByText('自动整理')).not.toBeNull()
    expect(screen.getByText('手动添加')).not.toBeNull()
  })

  it('无人格时标题显示不使用人格', () => {
    setup({ personaName: null, memory: memory({ items: [] }) })

    expect(screen.getByText('记忆 · 不使用人格')).not.toBeNull()
    expect(
      screen.getByText('每轮对话结束后，值得留下的内容会自动整理到这里。')
    ).not.toBeNull()
  })

  it('损坏时显示提示并可清空重建', async () => {
    const user = userEvent.setup()
    const props = setup({ memory: memory({ items: [], corrupted: true }) })

    expect(screen.getByText('记忆文件损坏，已按空记忆加载')).not.toBeNull()
    await user.click(screen.getByText('清空并重建'))

    expect(props.onClear).toHaveBeenCalledTimes(1)
  })

  it('超限时即时提示并禁用添加', () => {
    setup()

    const input = screen.getByLabelText('添加一条记忆') as HTMLInputElement
    fireEvent.change(input, { target: { value: '一'.repeat(121) } })

    expect(screen.getByText('核心记忆最多 120 字')).not.toBeNull()
    const button = screen.getByRole('button', { name: '添加' }) as HTMLButtonElement
    expect(button.disabled).toBe(true)
  })

  it('添加成功后清空输入', async () => {
    const user = userEvent.setup()
    const props = setup()

    await user.type(screen.getByLabelText('添加一条记忆'), '用户喜欢喝咖啡')
    await user.click(screen.getByRole('button', { name: '添加' }))

    await waitFor(() =>
      expect(props.onAdd).toHaveBeenCalledWith('core', '用户喜欢喝咖啡')
    )
    expect((screen.getByLabelText('添加一条记忆') as HTMLInputElement).value).toBe('')
  })

  it('开关、编辑与删除调用 onUpdate / onDelete', async () => {
    const user = userEvent.setup()
    const props = setup()

    await user.click(screen.getByLabelText('停用记忆：用户叫小林'))
    expect(props.onUpdate).toHaveBeenCalledWith('m1', {
      kind: 'core',
      content: '用户叫小林',
      enabled: false
    })

    await user.click(screen.getByLabelText('编辑记忆：用户叫小林'))
    fireEvent.change(screen.getByLabelText('编辑记忆内容'), {
      target: { value: '用户叫林一' }
    })
    await user.click(screen.getByRole('button', { name: '保存' }))
    expect(props.onUpdate).toHaveBeenLastCalledWith('m1', {
      kind: 'core',
      content: '用户叫林一',
      enabled: true
    })

    await user.click(screen.getByLabelText('删除记忆：用户叫小林'))
    expect(props.onDelete).toHaveBeenCalledWith('m1')
  })

  it('清空需要二次确认，Esc 关闭', async () => {
    const user = userEvent.setup()
    const props = setup()

    await user.click(screen.getByRole('button', { name: '清空记忆' }))
    expect(props.onClear).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: '确认清空' }))
    expect(props.onClear).toHaveBeenCalledTimes(1)

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(props.onClose).toHaveBeenCalledTimes(1)
  })
})
```

`tests/component/chat-header.test.tsx` 的 `setup()` 增加默认 props 与一个用例：

```tsx
    memoryCount: 0,
    memoryDisabled: false,
    onOpenMemory: vi.fn(),
```

```tsx
  it('显示记忆入口并可打开', async () => {
    const user = userEvent.setup()
    const props = setup({ memoryCount: 3 })

    const button = screen.getByRole('button', { name: '打开记忆' })
    expect(button.textContent).toContain('3')

    await user.click(button)
    expect(props.onOpenMemory).toHaveBeenCalledTimes(1)
  })
```

`tests/unit/chat-store-image.test.ts` 的 `createApi()` 补两个 stub，避免 `init()` 订阅失败：

```ts
    listMemory: vi.fn(async () => ({
      items: [],
      limits: { core: 60, detail: 300 },
      corrupted: false
    })),
    onMemoryUpdated: vi.fn((_callback: (payload: unknown) => void) => () => {}),
```

- [ ] **Step 2: 运行确认失败**

Run:

```powershell
npx vitest run tests/unit/chat-store-memory.test.ts tests/component/memory-drawer.test.tsx tests/component/chat-header.test.tsx
```

Expected: `MemoryDrawer` 模块不存在；`chatStore` 无 `memory` 字段与记忆方法；`ChatHeader` 缺 `onOpenMemory`。这是本 Task 的 TDD 起点。

- [ ] **Step 3: 实现**

1. `src/renderer/src/stores/chatStore.ts`。

导入类型增加：

```ts
  MemoryItemInput,
  MemoryKind,
  MemoryListResult,
```

`ChatState` 在 `error: string | null` 之后增加：

```ts
  memory: MemoryListResult | null
  memoryOpen: boolean
  memoryError: string | null
```

在 `deleteConversation` 声明之后增加：

```ts
  reloadMemory: () => Promise<void>
  openMemory: () => void
  closeMemory: () => void
  addMemory: (kind: MemoryKind, content: string) => Promise<string | null>
  updateMemory: (id: string, patch: MemoryItemInput) => Promise<string | null>
  deleteMemory: (id: string) => Promise<void>
  clearMemory: () => Promise<void>
```

初始 state 在 `error: null` 之后增加：

```ts
  memory: null,
  memoryOpen: false,
  memoryError: null,
```

`init()` 在 `onImageError` 订阅之后、`reloadConfig` 之前插入：

```ts
    window.api.onMemoryUpdated(({ conversationId, personaId }) => {
      const current = get().current
      if (!current || current.id !== conversationId || current.personaId !== personaId) {
        return
      }
      void get().reloadMemory()
    })
```

`createConversation` 的 `set(...)` 之后增加：

```ts
    await get().reloadMemory()
```

`selectConversation` 改为：

```ts
  selectConversation: async (id) => {
    if (get().current?.id === id) return

    const conversation = await window.api.getConversation(id)
    const stream = get().streams[id]

    set({
      current: stream
        ? patchMessage(conversation, stream.messageId, (message) => ({
            ...message,
            content: stream.content,
            status: 'streaming'
          }))
        : conversation,
      memory: null,
      memoryError: null,
      error: null
    })

    await get().reloadMemory()
  },
```

`deleteConversation` 的 `set` 返回对象改为：

```ts
      return {
        conversations: state.conversations.filter((item) => item.id !== id),
        streams,
        imageProgress,
        current: state.current?.id === id ? null : state.current,
        memory: state.current?.id === id ? null : state.memory,
        memoryOpen: state.current?.id === id ? false : state.memoryOpen,
        memoryError: state.current?.id === id ? null : state.memoryError
      }
```

`setPersona` 的 `set(...)` 之后增加：

```ts
    await get().reloadMemory()
```

在 `deleteConversation` 之后、`toggleSidebar` 之前插入记忆方法：

```ts
  reloadMemory: async () => {
    const current = get().current
    if (!current) {
      set({ memory: null, memoryError: null })
      return
    }

    const { id, personaId } = current

    try {
      const memory = await window.api.listMemory({ conversationId: id, personaId })
      const latest = get().current
      if (!latest || latest.id !== id || latest.personaId !== personaId) return
      set({ memory, memoryError: null })
    } catch (error) {
      const latest = get().current
      if (!latest || latest.id !== id || latest.personaId !== personaId) return
      set({ memoryError: errorText(error) })
    }
  },

  openMemory: () => {
    set({ memoryOpen: true })
    void get().reloadMemory()
  },

  closeMemory: () => set({ memoryOpen: false }),

  addMemory: async (kind, content) => {
    const current = get().current
    if (!current) return '请先选择一个会话'

    try {
      const result = await window.api.addMemory({
        conversationId: current.id,
        personaId: current.personaId,
        kind,
        content
      })
      if (!result.ok) return result.message ?? '添加记忆失败'
      await get().reloadMemory()
      return null
    } catch (error) {
      return errorText(error)
    }
  },

  updateMemory: async (id, patch) => {
    const current = get().current
    if (!current) return '请先选择一个会话'

    try {
      const result = await window.api.updateMemory({
        conversationId: current.id,
        personaId: current.personaId,
        item: { ...patch, id }
      })
      if (!result.ok) return result.message ?? '更新记忆失败'
      await get().reloadMemory()
      return null
    } catch (error) {
      return errorText(error)
    }
  },

  deleteMemory: async (id) => {
    const current = get().current
    if (!current) return

    try {
      await window.api.deleteMemory({
        conversationId: current.id,
        personaId: current.personaId,
        id
      })
      await get().reloadMemory()
    } catch (error) {
      set({ memoryError: errorText(error) })
    }
  },

  clearMemory: async () => {
    const current = get().current
    if (!current) return

    try {
      await window.api.clearMemory({
        conversationId: current.id,
        personaId: current.personaId
      })
      await get().reloadMemory()
    } catch (error) {
      set({ memoryError: errorText(error) })
    }
  },
```

2. 新建 `src/renderer/src/components/MemoryDrawer.tsx`：

```tsx
import { useEffect, useRef, useState } from 'react'
import {
  MEMORY_CONTENT_LIMITS,
  MEMORY_LIMITS,
  type MemoryItem,
  type MemoryItemInput,
  type MemoryKind,
  type MemoryListResult
} from '@shared/types'
import {
  countOfKind,
  memoryContentError,
  memoryContentLength,
  memoryKindLabel
} from '@shared/memory'

export interface MemoryDrawerProps {
  open: boolean
  personaName: string | null
  memory: MemoryListResult | null
  error: string | null
  onClose: () => void
  onAdd: (kind: MemoryKind, content: string) => Promise<string | null>
  onUpdate: (id: string, patch: MemoryItemInput) => Promise<string | null>
  onDelete: (id: string) => Promise<void>
  onClear: () => Promise<void>
}

const GROUP_ORDER: MemoryKind[] = ['core', 'detail']

export default function MemoryDrawer({
  open,
  personaName,
  memory,
  error,
  onClose,
  onAdd,
  onUpdate,
  onDelete,
  onClear
}: MemoryDrawerProps): JSX.Element | null {
  const closeRef = useRef<HTMLButtonElement | null>(null)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const [kind, setKind] = useState<MemoryKind>('core')
  const [draft, setDraft] = useState('')
  const [addError, setAddError] = useState<string | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editDraft, setEditDraft] = useState('')
  const [editKind, setEditKind] = useState<MemoryKind>('core')
  const [editError, setEditError] = useState<string | null>(null)
  const [confirmClear, setConfirmClear] = useState(false)

  useEffect(() => {
    if (!open) return
    closeRef.current?.focus()

    function onKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape') onClose()
    }

    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

  useEffect(() => {
    scrollRef.current?.scrollTo?.({ top: 0 })
  }, [personaName])

  useEffect(() => {
    if (open) return
    setDraft('')
    setAddError(null)
    setEditingId(null)
    setEditError(null)
    setConfirmClear(false)
  }, [open])

  if (!open) return null

  const limits = memory?.limits ?? MEMORY_LIMITS
  const items = memory?.items ?? []
  const draftError = memoryContentError(kind, draft)
  const coreCount = countOfKind(items, 'core')
  const detailCount = countOfKind(items, 'detail')

  function startEditing(item: MemoryItem): void {
    setEditingId(item.id)
    setEditKind(item.kind)
    setEditDraft(item.content)
    setEditError(null)
  }

  async function submitAdd(): Promise<void> {
    const message = await onAdd(kind, draft)
    if (message) {
      setAddError(message)
      return
    }
    setDraft('')
    setAddError(null)
  }

  async function submitEdit(item: MemoryItem): Promise<void> {
    const message = await onUpdate(item.id, {
      kind: editKind,
      content: editDraft,
      enabled: item.enabled
    })
    if (message) {
      setEditError(message)
      return
    }
    setEditingId(null)
    setEditError(null)
  }

  async function toggleEnabled(item: MemoryItem): Promise<void> {
    await onUpdate(item.id, {
      kind: item.kind,
      content: item.content,
      enabled: !item.enabled
    })
  }

  return (
    <div
      className="fixed inset-0 z-40 flex justify-end bg-black/20"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="本会话当前人格的记忆"
        className="flex h-full w-80 flex-col border-l border-line bg-elevated shadow-xl"
      >
        <header className="flex h-12 shrink-0 items-center justify-between border-b border-line px-4">
          <h2 className="serif truncate text-sm">
            记忆 · {personaName ?? '不使用人格'}
          </h2>
          <button
            ref={closeRef}
            type="button"
            aria-label="关闭记忆"
            onClick={onClose}
            className="rounded px-1 text-xs text-ink-secondary hover:text-ink"
          >
            关闭
          </button>
        </header>

        <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          {memory?.corrupted && (
            <div
              role="alert"
              className="mb-3 rounded-md border border-danger/40 bg-danger/5 p-2 text-xs text-danger"
            >
              <p>记忆文件损坏，已按空记忆加载</p>
              <button
                type="button"
                onClick={() => void onClear()}
                className="mt-1 underline"
              >
                清空并重建
              </button>
            </div>
          )}

          {error && (
            <p role="alert" className="mb-3 text-xs text-danger">
              {error}
            </p>
          )}

          {items.length === 0 && !memory?.corrupted ? (
            <p className="text-xs leading-6 text-ink-tertiary">
              每轮对话结束后，值得留下的内容会自动整理到这里。
            </p>
          ) : (
            GROUP_ORDER.map((group) => {
              const groupItems = items
                .filter((item) => item.kind === group)
                .sort((a, b) => b.updatedAt - a.updatedAt)

              return (
                <section key={group} className="mb-4">
                  <h3 className="mb-2 flex items-center justify-between text-xs text-ink-secondary">
                    <span>{memoryKindLabel(group)}</span>
                    <span>
                      {group === 'core' ? coreCount : detailCount}/{limits[group]}
                    </span>
                  </h3>

                  <ul className="space-y-2">
                    {groupItems.map((item) => (
                      <li
                        key={item.id}
                        className={`rounded-md border border-line p-2 text-xs ${
                          item.enabled ? '' : 'opacity-50'
                        }`}
                      >
                        {editingId === item.id ? (
                          <div>
                            <textarea
                              aria-label="编辑记忆内容"
                              value={editDraft}
                              onChange={(event) => setEditDraft(event.target.value)}
                              rows={3}
                              className="w-full resize-none rounded border border-line-strong bg-bg px-2 py-1 text-xs outline-none"
                            />
                            <div className="mt-1 flex items-center gap-2">
                              <select
                                aria-label="编辑记忆类型"
                                value={editKind}
                                onChange={(event) =>
                                  setEditKind(event.target.value as MemoryKind)
                                }
                                className="rounded border border-line-strong bg-elevated px-1 py-0.5"
                              >
                                <option value="core">核心</option>
                                <option value="detail">细节</option>
                              </select>
                              <span className="ml-auto text-ink-tertiary">
                                {memoryContentLength(editDraft)}/{MEMORY_CONTENT_LIMITS[editKind]}
                              </span>
                              <button
                                type="button"
                                onClick={() => void submitEdit(item)}
                                className="text-accent"
                              >
                                保存
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingId(null)}
                                className="text-ink-secondary"
                              >
                                取消
                              </button>
                            </div>
                            {editError && (
                              <p role="alert" className="mt-1 text-danger">
                                {editError}
                              </p>
                            )}
                          </div>
                        ) : (
                          <div>
                            <p className="break-words leading-5">{item.content}</p>
                            <div className="mt-1 flex items-center gap-2 text-ink-tertiary">
                              <span>{item.source === 'auto' ? '自动整理' : '手动添加'}</span>
                              <label className="ml-auto flex items-center gap-1">
                                <input
                                  type="checkbox"
                                  aria-label={`${
                                    item.enabled ? '停用' : '启用'
                                  }记忆：${item.content}`}
                                  checked={item.enabled}
                                  onChange={() => void toggleEnabled(item)}
                                  className="accent-accent"
                                />
                                启用
                              </label>
                              <button
                                type="button"
                                aria-label={`编辑记忆：${item.content}`}
                                onClick={() => startEditing(item)}
                              >
                                编辑
                              </button>
                              <button
                                type="button"
                                aria-label={`删除记忆：${item.content}`}
                                onClick={() => void onDelete(item.id)}
                                className="hover:text-danger"
                              >
                                删除
                              </button>
                            </div>
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                </section>
              )
            })
          )}

          <section className="mt-4 border-t border-line pt-3">
            <div className="flex items-center gap-2">
              <select
                aria-label="记忆类型"
                value={kind}
                onChange={(event) => setKind(event.target.value as MemoryKind)}
                className="rounded border border-line-strong bg-elevated px-1 py-1 text-xs"
              >
                <option value="core">核心</option>
                <option value="detail">细节</option>
              </select>
              <input
                aria-label="添加一条记忆"
                value={draft}
                onChange={(event) => {
                  setDraft(event.target.value)
                  setAddError(null)
                }}
                placeholder="添加一条记忆"
                className="min-w-0 flex-1 rounded border border-line-strong bg-bg px-2 py-1 text-xs outline-none"
              />
              <button
                type="button"
                onClick={() => void submitAdd()}
                disabled={Boolean(draftError)}
                className="rounded bg-accent px-2 py-1 text-xs text-white disabled:opacity-40"
              >
                添加
              </button>
            </div>
            <div className="mt-1 flex items-center justify-between text-[11px] text-ink-tertiary">
              <span>{draft.trim() ? draftError ?? '' : ''}</span>
              <span>
                {memoryContentLength(draft)}/{MEMORY_CONTENT_LIMITS[kind]}
              </span>
            </div>
            {addError && (
              <p role="alert" className="mt-1 text-[11px] text-danger">
                {addError}
              </p>
            )}
          </section>
        </div>

        <footer className="shrink-0 border-t border-line px-4 py-3 text-[11px] leading-5 text-ink-tertiary">
          <div className="flex items-center justify-between">
            {confirmClear ? (
              <>
                <span>清空当前人格的全部记忆？</span>
                <span className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmClear(false)
                      void onClear()
                    }}
                    className="text-danger"
                  >
                    确认清空
                  </button>
                  <button type="button" onClick={() => setConfirmClear(false)}>
                    取消
                  </button>
                </span>
              </>
            ) : (
              <>
                <span>只影响当前人格</span>
                <button
                  type="button"
                  onClick={() => setConfirmClear(true)}
                  disabled={items.length === 0}
                  className="text-ink-secondary hover:text-danger disabled:opacity-40"
                >
                  清空记忆
                </button>
              </>
            )}
          </div>
          <p className="mt-1">
            记忆只属于当前会话的当前人格，最长保留 60 条核心与 300 条细节。
          </p>
        </footer>
      </aside>
    </div>
  )
}
```

3. `src/renderer/src/components/ChatHeader.tsx`。

导入改为：

```tsx
import type { Ref } from 'react'
import type { ModelProfileView, Persona } from '@shared/types'
```

`ChatHeaderProps` 增加：

```tsx
  memoryCount: number
  memoryDisabled: boolean
  onOpenMemory: () => void
  memoryButtonRef?: Ref<HTMLButtonElement>
```

解构参数增加 `memoryCount, memoryDisabled, onOpenMemory, memoryButtonRef`。

在人格 `select` 之后、模型选择之前插入：

```tsx
      <button
        ref={memoryButtonRef}
        type="button"
        aria-label="打开记忆"
        onClick={onOpenMemory}
        disabled={memoryDisabled}
        className="rounded-md border border-line-strong px-2 py-1 text-xs text-ink-secondary hover:text-ink disabled:opacity-40"
      >
        记忆 {memoryCount}
      </button>
```

4. `src/renderer/src/App.tsx`。

导入改为：

```tsx
import { useEffect, useRef } from 'react'
import MemoryDrawer from './components/MemoryDrawer'
```

组件内增加：

```tsx
  const memoryButtonRef = useRef<HTMLButtonElement | null>(null)
  const personas = [...store.builtinPersonas, ...(store.config?.personas ?? [])]
  const memoryPersonaName =
    personas.find((persona) => persona.id === current?.personaId)?.name ?? null
```

`ChatHeader` 增加 props：

```tsx
          memoryCount={store.memory?.items.length ?? 0}
          memoryDisabled={!current}
          onOpenMemory={store.openMemory}
          memoryButtonRef={memoryButtonRef}
```

`personas={[...store.builtinPersonas, ...(store.config?.personas ?? [])]}` 改为 `personas={personas}`（两处：`ChatHeader` 与 `SettingsDialog`）。

根 `div` 内渲染抽屉（`SettingsDialog` 之前）：

```tsx
      <MemoryDrawer
        open={store.memoryOpen}
        personaName={memoryPersonaName}
        memory={store.memory}
        error={store.memoryError}
        onClose={() => {
          store.closeMemory()
          memoryButtonRef.current?.focus()
        }}
        onAdd={store.addMemory}
        onUpdate={store.updateMemory}
        onDelete={store.deleteMemory}
        onClear={store.clearMemory}
      />
```

5. `tsconfig.node.json` 的 `exclude` 改为：

```json
  "exclude": ["tests/unit/chat-store-image.test.ts", "tests/unit/chat-store-memory.test.ts"]
```

`tsconfig.web.json` 的 `include` 追加：

```json
    "tests/unit/chat-store-memory.test.ts"
```

- [ ] **Step 4: 运行确认通过**

Run:

```powershell
npx vitest run tests/unit/chat-store-memory.test.ts tests/component/memory-drawer.test.tsx tests/component/chat-header.test.tsx tests/unit/chat-store-image.test.ts
npm run typecheck
```

Expected: 记忆 store、抽屉与头部测试全绿；既有图片 store 测试不被新增订阅破坏；typecheck 通过。

- [ ] **Step 5: 提交**

```powershell
git add src/renderer/src/components/MemoryDrawer.tsx src/renderer/src/components/ChatHeader.tsx src/renderer/src/stores/chatStore.ts src/renderer/src/App.tsx tests/unit/chat-store-memory.test.ts tests/component/memory-drawer.test.tsx tests/component/chat-header.test.tsx tests/unit/chat-store-image.test.ts tsconfig.node.json tsconfig.web.json
git commit -m "feat: add memory drawer and store state"
```

---

### Task 7: 消息操作「存入记忆」

**Files:**

- Create: `src/renderer/src/lib/plainText.ts`
- Modify: `src/renderer/src/components/MessageItem.tsx`
- Modify: `src/renderer/src/components/MessageList.tsx`
- Modify: `src/renderer/src/App.tsx`
- Modify: `src/renderer/src/stores/chatStore.ts`
- Modify: `tsconfig.node.json`
- Test: `tests/unit/memory-plain-text.test.ts`
- Modify: `tests/component/message-actions.test.tsx`
- Modify: `tests/unit/chat-store-memory.test.ts`

**目标：** 任意一条已完成的消息都可以一键存入当前人格的记忆。助手消息先去掉 Markdown 标记再落库，用户消息保留原文；写入层级固定为 `detail`，超过 200 字按上限截断。

- [ ] **Step 1: 写失败测试**

`tests/unit/memory-plain-text.test.ts`

```ts
import { describe, expect, it } from 'vitest'
import { messagePlainText } from '../../src/renderer/src/lib/plainText'

describe('messagePlainText', () => {
  it('去掉标题标记', () => {
    expect(messagePlainText('## 小节标题')).toBe('小节标题')
  })

  it('去掉强调与行内代码标记', () => {
    expect(messagePlainText('用 **TypeScript** 和 `vitest` 写测试')).toBe(
      '用 TypeScript 和 vitest 写测试'
    )
  })

  it('代码围栏保留代码正文', () => {
    expect(messagePlainText('示例：\n```ts\nconst a = 1\n```')).toBe('示例： const a = 1')
  })

  it('链接保留文字、图片整体丢弃', () => {
    expect(messagePlainText('见 [文档](https://example.test) ![图](a.png)')).toBe('见 文档')
  })

  it('去掉列表与引用标记', () => {
    expect(messagePlainText('- 甲\n- 乙\n> 丙')).toBe('甲 乙 丙')
  })

  it('去掉表情包标记', () => {
    expect(messagePlainText('好呀[sticker:开心]')).toBe('好呀')
  })

  it('压缩空白并返回空串', () => {
    expect(messagePlainText('  第一行\n\n第二行   ')).toBe('第一行 第二行')
    expect(messagePlainText(' \n\t ')).toBe('')
  })
})
```

`tests/component/message-actions.test.tsx` 末尾追加三个用例（文件顶部已有 `vi`、`fireEvent`、`screen` 导入）：

```tsx
  it('助手消息可以存入记忆并显示结果', async () => {
    const onSaveMemory = vi.fn(async () => '已存入记忆')

    render(
      <MessageItem
        message={message()}
        streaming={false}
        onRegenerate={noop}
        onEditAndResend={noop}
        onSaveMemory={onSaveMemory}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: '存入记忆' }))

    await vi.waitFor(() => {
      expect(screen.getByRole('status').textContent).toBe('已存入记忆')
    })
    expect(onSaveMemory).toHaveBeenCalledWith('m1')
  })

  it('存入记忆失败时显示返回文案', async () => {
    const onSaveMemory = vi.fn(async () => '细节记忆已满 300 条，请先删除或停用部分记忆')

    render(
      <MessageItem
        message={message({ role: 'user', content: '帮我看下这段代码' })}
        streaming={false}
        onRegenerate={noop}
        onEditAndResend={noop}
        onSaveMemory={onSaveMemory}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: '存入记忆' }))

    await vi.waitFor(() => {
      expect(screen.getByRole('status').textContent).toContain('细节记忆已满')
    })
  })

  it('未提供存入记忆回调时不显示按钮', () => {
    render(
      <MessageItem
        message={message()}
        streaming={false}
        onRegenerate={noop}
        onEditAndResend={noop}
      />
    )

    expect(screen.queryByRole('button', { name: '存入记忆' })).toBeNull()
  })
```

`tests/unit/chat-store-memory.test.ts` 需要两处改动。

第一处：把 `createApi()` 里的 `addMemory` mock 换成同时记录 `conversationId` 与 `personaId` 的完整签名：

```ts
    addMemory: vi.fn(
      async (input: {
        conversationId: string
        personaId: string | null
        kind: 'core' | 'detail'
        content: string
      }) => ({
        ok: true as const,
        item: memoryItem('new', input.content)
      })
    ),
```

第二处：文件末尾追加新的 `describe`：

```ts
describe('saveMemoryFromMessage', () => {
  function textMessage(overrides: Partial<ChatMessage> = {}): ChatMessage {
    return {
      id: 'a1',
      role: 'assistant',
      kind: 'text',
      content: '你好',
      status: 'done',
      createdAt: 2,
      ...overrides
    }
  }

  it('助手消息去掉 Markdown 后存为细节记忆', async () => {
    useChatStore.setState({
      current: conversation({
        messages: [textMessage({ content: '## 建议\n\n用 **TypeScript**。' })]
      })
    })

    const notice = await state().saveMemoryFromMessage('a1')

    expect(notice).toBe('已存入记忆')
    expect(api.addMemory).toHaveBeenCalledWith({
      conversationId: 'c1',
      personaId: null,
      kind: 'detail',
      content: '建议 用 TypeScript。'
    })
    expect(api.listMemory).toHaveBeenCalledTimes(2)
  })

  it('用户消息按原文归一化后存入当前人格', async () => {
    useChatStore.setState({
      builtinPersonas: [
        {
          id: 'builtin:coder',
          name: '编程搭子',
          description: '',
          systemPrompt: '',
          builtin: true
        }
      ],
      current: conversation({
        personaId: 'builtin:coder',
        messages: [textMessage({ role: 'user', content: '  多行\n内容  ' })]
      })
    })

    const notice = await state().saveMemoryFromMessage('a1')

    expect(notice).toBe('已存入「编程搭子」的记忆')
    expect(api.addMemory).toHaveBeenCalledWith({
      conversationId: 'c1',
      personaId: 'builtin:coder',
      kind: 'detail',
      content: '多行 内容'
    })
  })

  it('存入其他人格时不刷新当前列表', async () => {
    useChatStore.setState({
      current: conversation({
        messages: [textMessage({ personaId: 'builtin:writer', content: '旧人格的回答' })]
      })
    })

    const notice = await state().saveMemoryFromMessage('a1')

    expect(notice).toBe('已存入记忆')
    expect(api.addMemory).toHaveBeenCalledWith(
      expect.objectContaining({ personaId: 'builtin:writer' })
    )
    expect(api.listMemory).toHaveBeenCalledTimes(1)
  })

  it('非文本消息与空内容都拒绝保存', async () => {
    useChatStore.setState({
      current: conversation({
        messages: [
          textMessage({ kind: 'sticker', content: '开心' }),
          textMessage({ id: 'a2', content: '![图](a.png)' })
        ]
      })
    })

    expect(await state().saveMemoryFromMessage('a1')).toBe('这条消息没有可保存的文字')
    expect(await state().saveMemoryFromMessage('a2')).toBe('这条消息没有可保存的文字')
    expect(api.addMemory).not.toHaveBeenCalled()
  })
})
```

同时把文件顶部类型导入补上 `ChatMessage`：

```ts
import type {
  AppApi,
  ChatMessage,
  Conversation,
  MemoryListResult,
  MemoryUpdatedPayload
} from '../../src/shared/types'
```

- [ ] **Step 2: 运行确认失败**

Run:

```powershell
npx vitest run tests/unit/memory-plain-text.test.ts tests/component/message-actions.test.tsx tests/unit/chat-store-memory.test.ts
```

Expected: `plainText` 模块不存在；`MessageItem` 不渲染「存入记忆」按钮；`chatStore` 无 `saveMemoryFromMessage`。

- [ ] **Step 3: 实现**

1. 新建 `src/renderer/src/lib/plainText.ts`：

```ts
const FENCED_CODE = /```[^\n]*\n?([\s\S]*?)```/g

/**
 * 把一条 Markdown 消息转成适合写入记忆的纯文本。
 * 代码正文保留，图片丢弃，链接只保留文字。
 */
export function messagePlainText(content: string): string {
  return content
    .replace(FENCED_CODE, '$1')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/!\[[^\]\n]*\]\([^)\n]*\)/g, '')
    .replace(/\[([^\]\n]*)\]\([^)\n]*\)/g, '$1')
    .replace(/\[sticker:[^\]\n]*\]/gi, '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s{0,3}>\s?/gm, '')
    .replace(/^\s*(?:[-*+]|\d+\.)\s+/gm, '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/\*(.+?)\*/g, '$1')
    .replace(/~~(.+?)~~/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}
```

2. `src/renderer/src/components/MessageItem.tsx`。

`MessageItemProps` 增加可选回调（不传时不渲染按钮，既有测试与图片消息都不受影响）：

```ts
  onSaveMemory?: (messageId: string) => Promise<string>
```

解构参数增加 `onSaveMemory`；state 增加：

```tsx
  const [memoryNotice, setMemoryNotice] = useState<string | null>(null)
```

在 `submitEdit` 之后增加：

```tsx
  async function saveMemory(): Promise<void> {
    if (!onSaveMemory) return

    const notice = await onSaveMemory(message.id)
    setMemoryNotice(notice)
    window.setTimeout(() => setMemoryNotice(null), 2000)
  }
```

用户消息操作区（「编辑并重发」按钮之后）增加：

```tsx
              {message.kind === 'text' && onSaveMemory && (
                <button
                  type="button"
                  onClick={() => void saveMemory()}
                  aria-label="存入记忆"
                  className={ACTION_CLASS}
                >
                  存入记忆
                </button>
              )}
```

用户消息 `{!editing && message.status !== 'streaming' && (...)}` 操作区之后增加状态提示：

```tsx
          {memoryNotice && (
            <span role="status" className="text-xs text-ink-secondary">
              {memoryNotice}
            </span>
          )}
```

助手文本消息操作区（「重新生成」按钮之后）增加：

```tsx
          {message.kind === 'text' && message.content && onSaveMemory && (
            <button
              type="button"
              onClick={() => void saveMemory()}
              aria-label="存入记忆"
              className={ACTION_CLASS}
            >
              存入记忆
            </button>
          )}
```

助手 `{!streaming && (...)}` 操作区之后增加同一段状态提示：

```tsx
      {memoryNotice && (
        <span role="status" className="text-xs text-ink-secondary">
          {memoryNotice}
        </span>
      )}
```

3. `src/renderer/src/components/MessageList.tsx`。

Props 增加：

```ts
  onSaveMemory?: (messageId: string) => Promise<string>
```

解构参数增加 `onSaveMemory`，传给 `MessageItem`：

```tsx
              onSaveMemory={onSaveMemory}
```

4. `src/renderer/src/App.tsx`。

`MessageList` 增加一个 prop：

```tsx
              onSaveMemory={store.saveMemoryFromMessage}
```

5. `src/renderer/src/stores/chatStore.ts`。

导入增加：

```ts
import { normalizeMemoryContent, truncateMemoryContent } from '@shared/memory'
import { messagePlainText } from '../lib/plainText'
```

`ChatState` 在 `clearMemory` 声明之后增加：

```ts
  saveMemoryFromMessage: (messageId: string) => Promise<string>
```

在 `errorText` 之后增加人格名解析：

```ts
function personaName(state: ChatState, personaId: string | null): string | null {
  if (!personaId) return null

  const personas = [...state.builtinPersonas, ...(state.config?.personas ?? [])]
  return personas.find((persona) => persona.id === personaId)?.name ?? null
}
```

在 `clearMemory` 实现之后、`setDraft` 之前增加：

```ts
  saveMemoryFromMessage: async (messageId) => {
    const current = get().current
    if (!current) return '请先选择一个会话'

    const message = current.messages.find((item) => item.id === messageId)
    if (!message || message.kind !== 'text') return '这条消息没有可保存的文字'

    const text =
      message.role === 'assistant' ? messagePlainText(message.content) : message.content
    const content = truncateMemoryContent(normalizeMemoryContent(text), 'detail')
    if (!content) return '这条消息没有可保存的文字'

    const personaId = message.personaId ?? current.personaId

    try {
      const result = await window.api.addMemory({
        conversationId: current.id,
        personaId,
        kind: 'detail',
        content
      })
      if (!result.ok) return result.message ?? '存入记忆失败'

      if (get().current?.personaId === personaId) await get().reloadMemory()

      const name = personaName(get(), personaId)
      return name ? `已存入「${name}」的记忆` : '已存入记忆'
    } catch (error) {
      return errorText(error)
    }
  },
```

6. `tsconfig.node.json` 的 `include` 增加（`tests/unit/memory-plain-text.test.ts` 以相对路径导入该纯函数文件）：

```json
    "src/renderer/src/lib/plainText.ts",
```

- [ ] **Step 4: 运行确认通过**

Run:

```powershell
npx vitest run tests/unit/memory-plain-text.test.ts tests/component/message-actions.test.tsx tests/unit/chat-store-memory.test.ts tests/component/message-item.test.tsx tests/component/message-list.test.tsx
npm run typecheck
```

Expected: 新增用例全绿；既有消息渲染与列表测试不回归；typecheck 通过。

- [ ] **Step 5: 提交**

```powershell
git add src/renderer/src/lib/plainText.ts src/renderer/src/components/MessageItem.tsx src/renderer/src/components/MessageList.tsx src/renderer/src/App.tsx src/renderer/src/stores/chatStore.ts tests/unit/memory-plain-text.test.ts tests/component/message-actions.test.tsx tests/unit/chat-store-memory.test.ts tsconfig.node.json
git commit -m "feat: save message content to memory"
```

---

### Task 8: E2E 覆盖与假模型非流式支持

**Files:**
- Modify: `tests/e2e/fake-model.ts`
- Modify: `tests/e2e/helpers.ts`
- Modify: `tests/e2e/app.spec.ts`

**为什么必须先改假模型**：记忆抽取走 `ChatService.complete()`，请求体是 `stream: false`。当前 `tests/e2e/fake-model.ts` 对所有 `POST /chat/completions` 一律返回 SSE，`complete()` 里的 `response.json()` 会解析失败，抽取永远不成功，后面所有记忆用例都无从验证。因此先让假模型按请求体中的 `stream` 分流，再补记忆用例。

- [ ] **Step 1: 让假模型支持非流式响应**

把 `tests/e2e/fake-model.ts` 整体替换为：

```ts
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

export interface FakeModelOptions {
  chunks?: string[]
  delayMs?: number
  /** 非流式请求（记忆抽取）返回的文本，默认空数组表示没有可抽取的记忆。 */
  completion?: string
}

export interface FakeChatRequest {
  stream?: boolean
  messages: { role: string; content: string }[]
}

export interface FakeModel {
  baseUrl: string
  requests: FakeChatRequest[]
  close: () => Promise<void>
}

const DEFAULT_CHUNKS = ['你好', '，我是', '假模型。']
const DEFAULT_COMPLETION = '[]'

export async function startFakeModel(options: FakeModelOptions = {}): Promise<FakeModel> {
  const chunks = options.chunks ?? DEFAULT_CHUNKS
  const delayMs = options.delayMs ?? 20
  const completion = options.completion ?? DEFAULT_COMPLETION
  const requests: FakeChatRequest[] = []

  const server = createServer((request, response) => {
    if (request.method === 'GET' && request.url?.endsWith('/models')) {
      response.writeHead(200, { 'Content-Type': 'application/json' })
      response.end(JSON.stringify({ data: [{ id: 'fake-model' }] }))
      return
    }

    if (request.method === 'POST' && request.url?.endsWith('/chat/completions')) {
      let raw = ''
      request.on('data', (chunk) => {
        raw += chunk
      })
      request.on('end', () => {
        let body: FakeChatRequest = { messages: [] }
        try {
          body = JSON.parse(raw) as FakeChatRequest
        } catch {
          // 保留空请求，便于断言异常请求
        }
        requests.push(body)

        if (body.stream === false) {
          response.writeHead(200, { 'Content-Type': 'application/json' })
          response.end(
            JSON.stringify({
              choices: [{ message: { role: 'assistant', content: completion } }]
            })
          )
          return
        }

        response.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive'
        })

        let index = 0
        const timer = setInterval(() => {
          if (index >= chunks.length) {
            clearInterval(timer)
            response.write('data: [DONE]\n\n')
            response.end()
            return
          }

          const payload = JSON.stringify({
            choices: [{ delta: { content: chunks[index] } }]
          })
          response.write(`data: ${payload}\n\n`)
          index += 1
        }, delayMs)

        response.on('close', () => clearInterval(timer))
      })
      return
    }

    response.writeHead(404)
    response.end()
  })

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve)
  })

  const { port } = server.address() as AddressInfo

  return {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    requests,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      })
  }
}
```

要点：

1. `requests.push(body)` 记录完整请求体，`stream` 字段因此可被断言。
2. `body.stream === false` 时返回 OpenAI 兼容的非流式 JSON，正好匹配 `ChatService.complete()` 读取的 `json.choices[0].message.content`。
3. `completion` 默认 `'[]'`：既让未配置抽取内容的用例保持“无可抽取记忆”的成功响应，也避免抽取失败导致游标不前移、后台反复重试。
4. 流式分支逻辑与原来完全一致，`chunks`/`delayMs` 行为不变。

- [ ] **Step 2: 在 E2E 辅助函数中读取记忆文件**

`tests/e2e/helpers.ts` 顶部导入改为：

```ts
import {
  _electron as electron,
  expect,
  type ElectronApplication,
  type Page
} from '@playwright/test'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { Conversation, ConversationMemory } from '../../src/shared/types'
```

在文件末尾追加：

```ts
export interface MemoryFile {
  conversationId: string
  personaKey: string
  path: string
  data: ConversationMemory
}

async function collectJsonFiles(dir: string): Promise<string[]> {
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch {
    return []
  }

  const files: string[] = []
  for (const entry of entries) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      files.push(...(await collectJsonFiles(full)))
    } else if (entry.name.endsWith('.json')) {
      files.push(full)
    }
  }
  return files
}

export async function readMemoryFiles(dataDir: string): Promise<MemoryFile[]> {
  const root = join(dataDir, 'memories')
  const files = await collectJsonFiles(root)

  return Promise.all(
    files.map(async (path) => {
      const relative = path.slice(root.length + 1).split(sep)
      return {
        conversationId: relative[0],
        personaKey: relative[1].replace(/\.json$/, ''),
        path,
        data: JSON.parse(await readFile(path, 'utf8')) as ConversationMemory
      }
    })
  )
}

export async function waitForMemoryItems(
  dataDir: string,
  predicate: (file: MemoryFile) => boolean,
  timeoutMs = 15_000
): Promise<MemoryFile> {
  const deadline = Date.now() + timeoutMs
  let latest: MemoryFile[] = []

  while (Date.now() < deadline) {
    latest = await readMemoryFiles(dataDir)
    const found = latest.find(predicate)
    if (found) return found
    await delay(100)
  }

  throw new Error(`等待记忆超时，最后状态：${JSON.stringify(latest)}`)
}
```

要点：

1. 目录不存在时 `readdir` 抛错，`collectJsonFiles` 返回空数组，与 `readConversations` 的处理方式一致。
2. 记忆目录结构固定为 `memories/<conversationId>/<personaKey>.json`，因此 `relative[1]` 就是文件名（去掉 `.json` 后即 personaKey）。
3. 用 `waitForMemoryItems` 轮询而不是固定等待，避免抽取异步完成时机不稳定造成 flaky。

- [ ] **Step 3: 修正既有人格用例的请求断言**

自动抽取会产生额外的非流式请求，`fakeModel.requests[0]` 不再保证是对话流式请求。把 `tests/e2e/app.spec.ts` 中「切换人格后注入系统提示」末尾两行：

```ts
  await expect.poll(() => fakeModel.requests[0]?.messages[0]?.role).toBe('system')
  expect(fakeModel.requests[0].messages[0].content).toContain('软件工程师')
```

改为：

```ts
  const chatRequest = fakeModel.requests.find((request) => request.stream !== false)
  expect(chatRequest?.messages[0]?.role).toBe('system')
  expect(chatRequest?.messages[0]?.content).toContain('软件工程师')
```

改完后该用例仍能在没有任何抽取请求时通过（`stream` 为 `true` 或缺失都算对话请求），也能在抽取请求先到达时保持稳定。

- [ ] **Step 4: 新增记忆 E2E 用例**

在 `tests/e2e/app.spec.ts` 的导入中补充辅助函数：

```ts
import {
  closeApp,
  configureImageProfile,
  configureModel,
  launchApp,
  readConversations,
  readMemoryFiles,
  waitForConversation,
  waitForMemoryItems,
  type LaunchedApp
} from './helpers'
```

在文件末尾追加四个用例：

```ts
test('对话结束后自动抽取记忆并注入下一轮', async () => {
  const fakeModel = await startFakeModel({
    chunks: ['记住了。'],
    delayMs: 10,
    completion: JSON.stringify([
      { kind: 'core', content: '用户叫小林' },
      { kind: 'detail', content: '正在学习 React' }
    ])
  })
  fake = fakeModel
  launched = await launchApp()
  const { page, dataDir } = launched
  await configureModel(page, fakeModel.baseUrl)

  await page.getByLabel('新建对话').click()
  await page
    .getByLabel('消息输入')
    .fill('我叫小林，最近正在学习 React，想请你帮我制定一份学习计划。')
  await page.getByLabel('消息输入').press('Enter')
  await expect(page.getByLabel('助手消息')).toContainText('记住了。')

  const file = await waitForMemoryItems(
    dataDir,
    (item) => item.personaKey === '__none__' && item.data.items.length === 2
  )

  expect(file.data).toMatchObject({ personaId: null })
  expect(file.data.items).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ kind: 'core', content: '用户叫小林', source: 'auto' }),
      expect.objectContaining({ kind: 'detail', content: '正在学习 React', source: 'auto' })
    ])
  )
  expect(file.data.items.every((item) => item.enabled)).toBe(true)

  await page.getByLabel('消息输入').fill('接着讲')
  await page.getByLabel('消息输入').press('Enter')

  await expect
    .poll(() => fakeModel.requests.filter((request) => request.stream !== false).length)
    .toBeGreaterThanOrEqual(2)

  const chatRequests = fakeModel.requests.filter((request) => request.stream !== false)
  const second = chatRequests[1]
  expect(second.messages[0]?.role).toBe('system')
  expect(second.messages[0]?.content).toContain('用户叫小林')
  expect(second.messages[0]?.content).toContain('正在学习 React')

  await launched.app.close()
  launched = await launchApp(dataDir)

  await launched.page.getByLabel('打开记忆').click()
  const drawer = launched.page.getByRole('dialog', {
    name: '本会话当前人格的记忆'
  })
  await expect(drawer.getByText('用户叫小林', { exact: true })).toBeVisible()
  await expect(drawer.getByText('正在学习 React', { exact: true })).toBeVisible()
})
```

```ts
test('记忆按人格隔离', async () => {
  const fakeModel = await startFakeModel({
    chunks: ['好的。'],
    delayMs: 10,
    completion: JSON.stringify([{ kind: 'core', content: '偏好 TypeScript' }])
  })
  fake = fakeModel
  launched = await launchApp()
  const { page, dataDir } = launched
  await configureModel(page, fakeModel.baseUrl)

  await page.getByLabel('新建对话').click()
  await page.getByLabel('选择人格').selectOption({ label: '编程搭子' })
  await expect(page.getByLabel('选择人格')).toHaveValue('builtin:coder')

  await page
    .getByLabel('消息输入')
    .fill('我在项目里只用 TypeScript，请记住这个偏好，后面都用 TS 回答我。')
  await page.getByLabel('消息输入').press('Enter')
  await expect(page.getByLabel('助手消息')).toContainText('好的。')

  await waitForMemoryItems(
    dataDir,
    (item) => item.personaKey === 'builtin_3a_coder' && item.data.items.length === 1
  )

  await page.getByLabel('选择人格').selectOption({ label: '文字编辑' })
  await expect(page.getByLabel('选择人格')).toHaveValue('builtin:writer')

  await page.getByLabel('打开记忆').click()
  const drawer = page.getByRole('dialog', { name: '本会话当前人格的记忆' })
  await expect(
    drawer.getByText('每轮对话结束后，值得留下的内容会自动整理到这里。')
  ).toBeVisible()
  await drawer.getByLabel('关闭记忆').click()

  await page
    .getByLabel('消息输入')
    .fill('请帮我把这段话改得更简洁：今天天气非常好，我们一起去公园散步吧。')
  await page.getByLabel('消息输入').press('Enter')
  await expect(page.getByLabel('助手消息').last()).toContainText('好的。')

  await waitForMemoryItems(
    dataDir,
    (item) => item.personaKey === 'builtin_3a_writer' && item.data.items.length === 1
  )

  const files = await readMemoryFiles(dataDir)
  const coder = files.find((item) => item.personaKey === 'builtin_3a_coder')
  expect(coder?.data.items).toHaveLength(1)
  expect(files.every((item) => item.conversationId)).toBe(true)
})
```

```ts
test('手动添加、编辑、停用、删除与清空记忆', async () => {
  const fakeModel = await startFakeModel({ chunks: ['收到。'], delayMs: 10 })
  fake = fakeModel
  launched = await launchApp()
  const { page } = launched
  await configureModel(page, fakeModel.baseUrl)

  await page.getByLabel('新建对话').click()
  await page.getByLabel('打开记忆').click()
  const drawer = page.getByRole('dialog', { name: '本会话当前人格的记忆' })
  await expect(drawer).toBeVisible()

  await drawer.getByLabel('添加一条记忆').fill('我住在杭州')
  await drawer.getByRole('button', { name: '添加', exact: true }).click()
  await expect(drawer.getByText('我住在杭州', { exact: true })).toBeVisible()
  await expect(drawer.getByText('手动添加', { exact: true })).toBeVisible()

  await drawer.getByLabel('编辑记忆：我住在杭州').click()
  await drawer.getByLabel('编辑记忆内容').fill('我住在杭州西湖区')
  await drawer.getByRole('button', { name: '保存', exact: true }).click()
  await expect(drawer.getByText('我住在杭州西湖区', { exact: true })).toBeVisible()

  await drawer.getByLabel('停用记忆：我住在杭州西湖区').click()
  await expect(drawer.getByLabel('启用记忆：我住在杭州西湖区')).toBeVisible()

  await drawer.getByLabel('删除记忆：我住在杭州西湖区').click()
  await expect(drawer.getByText('我住在杭州西湖区', { exact: true })).toHaveCount(0)

  await drawer.getByLabel('添加一条记忆').fill('第二条记忆')
  await drawer.getByRole('button', { name: '添加', exact: true }).click()
  await expect(drawer.getByText('第二条记忆', { exact: true })).toBeVisible()

  await drawer.getByRole('button', { name: '清空记忆' }).click()
  await drawer.getByRole('button', { name: '确认清空' }).click()
  await expect(
    drawer.getByText('每轮对话结束后，值得留下的内容会自动整理到这里。')
  ).toBeVisible()
})
```

```ts
test('删除会话同时删除记忆目录', async () => {
  const fakeModel = await startFakeModel({ chunks: ['收到。'], delayMs: 10 })
  fake = fakeModel
  launched = await launchApp()
  const { page, dataDir } = launched
  await configureModel(page, fakeModel.baseUrl)

  await page.getByLabel('新建对话').click()
  await page.getByLabel('消息输入').fill('记忆目录测试')
  await page.getByLabel('消息输入').press('Enter')
  await expect(page.getByLabel('助手消息')).toContainText('收到。')

  const conversation = await waitForConversation(dataDir, (item) =>
    item.messages.some((message) => message.role === 'user' && message.content === '记忆目录测试')
  )
  await mkdir(join(dataDir, 'memories', conversation.id), { recursive: true })

  page.on('dialog', (dialog) => void dialog.accept())
  await page.getByLabel('会话操作：记忆目录测试').click()
  await page.getByRole('button', { name: '删除', exact: true }).click()

  await expect
    .poll(
      async () =>
        stat(join(dataDir, 'memories', conversation.id)).then(
          () => true,
          () => false
        ),
      { timeout: 10_000 }
    )
    .toBe(false)
})
```

要点：

1. 第一条用例覆盖完整闭环：文本回合落盘 → 异步抽取 → 文件写入 → 下一轮 system 消息包含记忆 → 重启后抽屉仍能读到。
2. 抽取请求一定是非流式请求，因此断言系统提示时要 `filter((request) => request.stream !== false)` 取出对话请求；不能用 `requests[0]`。
3. 修正后的 `__none__` 对应“未选择人格”的 personaKey 编码；`builtin_3a_coder` / `builtin_3a_writer` 对应冒号转义结果。
4. 「记忆按人格隔离」特意先切人格再发消息，保证会话 `personaId` 与消息 `personaId` 都是目标人格。
5. 手动管理用例的定位符与 Task 6 的 `MemoryDrawer` 完全对齐：`编辑记忆：` / `停用记忆：` / `启用记忆：` / `删除记忆：` 都带内容后缀，避免多条记忆时定位歧义。
6. 删除会话用例直接复用 `ConversationRepo.delete()` 的联动删除，与现有 `images/<id>` 断言同型。

- [ ] **Step 5: 运行确认通过**

Run:

```powershell
npm run build
npm run test:e2e
```

Expected: 15 个用例全部通过（原有 11 个 + 新增 4 个）；无 flaky 重试。

若「记忆按人格隔离」在 `drawer.getByText('每轮对话结束后，值得留下的内容会自动整理到这里。')` 处超时，说明切换人格后 `reloadMemory()` 没有触发或 `memoryConversationId` 未重置，回到 Task 6 检查 `setPersona` 是否调用了 `reloadMemory`。

- [ ] **Step 6: 提交**

```powershell
git add tests/e2e/fake-model.ts tests/e2e/helpers.ts tests/e2e/app.spec.ts
git commit -m "test: cover memory lifecycle end to end"
```

---

### Task 9: 打包交付验收

**Files:**
- Modify: `package.json`
- Create: `scripts/generate-icon.mjs`
- Create: `build/icon.ico`（脚本产物，需提交）

**为什么要自己生成图标**：`electron-builder.yml` 的 `buildResources` 指向 `build`，当前仓库没有 `build/` 目录。Windows 打包缺少 `build/icon.ico` 时，electron-builder 会回退到 Electron 默认图标，安装包与桌面快捷方式都是 Electron 图标。仓库里没有现成设计资源，也不引入新依赖，因此复用 `scripts/generate-builtin-stickers.mjs` 已在用的纯 Node PNG 编码方案生成多尺寸 ICO。

- [ ] **Step 1: 补齐 package.json 元数据**

在 `package.json` 的 `description` 之后增加：

```json
  "author": "AI Chat Team",
```

在 `scripts` 中、`"build:win"` 之前增加：

```json
    "icon": "node scripts/generate-icon.mjs",
```

`electron-builder.yml` 不需要修改：`directories.buildResources` 已经是 `build`，electron-builder 会自动使用 `build/icon.ico` 作为应用与安装包图标。

- [ ] **Step 2: 编写图标生成脚本**

新建 `scripts/generate-icon.mjs`：

```js
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateSync } from 'node:zlib'

const SIZES = [16, 24, 32, 48, 64, 128, 256]
const INK = [61, 55, 46]
const PAPER = [251, 249, 244]
const ACCENT = [164, 85, 58]

const here = dirname(fileURLToPath(import.meta.url))
const outDir = join(here, '..', 'build')

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let index = 0; index < 256; index += 1) {
    let value = index
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
    }
    table[index] = value >>> 0
  }
  return table
})()

function crc32(buffer) {
  let value = 0xffffffff
  for (const byte of buffer) {
    value = CRC_TABLE[(value ^ byte) & 0xff] ^ (value >>> 8)
  }
  return (value ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const typeBuffer = Buffer.from(type, 'latin1')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])))
  return Buffer.concat([length, typeBuffer, data, crc])
}

function encodePng(width, height, rgba) {
  const stride = width * 4
  const raw = Buffer.alloc((stride + 1) * height)
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride)
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = 6
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ])
}

function createCanvas(size) {
  return { size, data: Buffer.alloc(size * size * 4) }
}

function blend(canvas, x, y, color) {
  if (x < 0 || y < 0 || x >= canvas.size || y >= canvas.size) return
  const index = (y * canvas.size + x) * 4
  canvas.data[index] = color[0]
  canvas.data[index + 1] = color[1]
  canvas.data[index + 2] = color[2]
  canvas.data[index + 3] = 255
}

function fillRoundedRect(canvas, x0, y0, x1, y1, radius, color) {
  for (let y = Math.max(0, Math.floor(y0)); y < Math.min(canvas.size, Math.ceil(y1)); y += 1) {
    for (let x = Math.max(0, Math.floor(x0)); x < Math.min(canvas.size, Math.ceil(x1)); x += 1) {
      const px = x + 0.5
      const py = y + 0.5
      const dx = Math.max(x0 + radius - px, 0, px - (x1 - radius))
      const dy = Math.max(y0 + radius - py, 0, py - (y1 - radius))
      if (dx * dx + dy * dy <= radius * radius) blend(canvas, x, y, color)
    }
  }
}

function fillCircle(canvas, cx, cy, radius, color) {
  const minX = Math.max(0, Math.floor(cx - radius))
  const maxX = Math.min(canvas.size - 1, Math.ceil(cx + radius))
  const minY = Math.max(0, Math.floor(cy - radius))
  const maxY = Math.min(canvas.size - 1, Math.ceil(cy + radius))
  for (let y = minY; y <= maxY; y += 1) {
    for (let x = minX; x <= maxX; x += 1) {
      const dx = x + 0.5 - cx
      const dy = y + 0.5 - cy
      if (dx * dx + dy * dy <= radius * radius) blend(canvas, x, y, color)
    }
  }
}

function fillTriangle(canvas, ax, ay, bx, by, cx, cy, color) {
  const minX = Math.max(0, Math.floor(Math.min(ax, bx, cx)))
  const maxX = Math.min(canvas.size - 1, Math.ceil(Math.max(ax, bx, cx)))
  const minY = Math.max(0, Math.floor(Math.min(ay, by, cy)))
  const maxY = Math.min(canvas.size - 1, Math.ceil(Math.max(ay, by, cy)))

  for (let y = minY; y <= maxY; y += 1) {
    for (let x = minX; x <= maxX; x += 1) {
      const px = x + 0.5
      const py = y + 0.5
      const d1 = (px - bx) * (ay - by) - (ax - bx) * (py - by)
      const d2 = (px - cx) * (by - cy) - (bx - cx) * (py - cy)
      const d3 = (px - ax) * (cy - ay) - (cx - ax) * (py - ay)
      const hasNegative = d1 < 0 || d2 < 0 || d3 < 0
      const hasPositive = d1 > 0 || d2 > 0 || d3 > 0
      if (!(hasNegative && hasPositive)) blend(canvas, x, y, color)
    }
  }
}

function drawIcon(size) {
  const canvas = createCanvas(size)
  const scale = size / 256

  fillRoundedRect(canvas, 0, 0, size, size, 56 * scale, INK)
  fillRoundedRect(canvas, 40 * scale, 62 * scale, 216 * scale, 178 * scale, 28 * scale, PAPER)
  fillTriangle(
    canvas,
    74 * scale,
    170 * scale,
    74 * scale,
    214 * scale,
    124 * scale,
    176 * scale,
    PAPER
  )

  const dotRadius = Math.max(1, 12 * scale)
  fillCircle(canvas, 94 * scale, 120 * scale, dotRadius, ACCENT)
  fillCircle(canvas, 128 * scale, 120 * scale, dotRadius, ACCENT)
  fillCircle(canvas, 162 * scale, 120 * scale, dotRadius, ACCENT)

  return encodePng(size, size, canvas.data)
}

function encodeIco(images) {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(images.length, 4)

  const directory = Buffer.alloc(16 * images.length)
  let offset = header.length + directory.length

  images.forEach(({ size, png }, index) => {
    const entry = index * 16
    directory[entry] = size >= 256 ? 0 : size
    directory[entry + 1] = size >= 256 ? 0 : size
    directory[entry + 2] = 0
    directory[entry + 3] = 0
    directory.writeUInt16LE(1, entry + 4)
    directory.writeUInt16LE(32, entry + 6)
    directory.writeUInt32LE(png.length, entry + 8)
    directory.writeUInt32LE(offset, entry + 12)
    offset += png.length
  })

  return Buffer.concat([header, directory, ...images.map((image) => image.png)])
}

mkdirSync(outDir, { recursive: true })

const images = SIZES.map((size) => ({ size, png: drawIcon(size) }))
const target = join(outDir, 'icon.ico')
writeFileSync(target, encodeIco(images))

console.log(`已生成 ${target}（${SIZES.join(' / ')}）`)
```

要点：

1. 直接生成 PNG-in-ICO：ICO 头 + 目录项 + 每张 PNG 的原始字节。Windows Vista 以后支持该格式，electron-builder 也接受。
2. `256` 尺寸在目录项宽高字段写 `0`，这是 ICO 规范中 256 的表示方式。
3. 采用与资源配置一致的墨色 / 纸色 / 强调色，避免图标与界面割裂。
4. 不使用 `sharp`、`canvas` 等依赖，保持“不新增运行时依赖”的约束。

- [ ] **Step 3: 生成并确认图标**

Run:

```powershell
npm run icon
```

Expected: 输出 `已生成 ...\build\icon.ico（16 / 24 / 32 / 48 / 64 / 128 / 256）`，且 `build/icon.ico` 存在、大小不为 0。

```powershell
Get-Item build\icon.ico | Select-Object Name, Length
```

Expected: `Length` 大于 `10000`（7 张 PNG 合计）。

- [ ] **Step 4: 全量验收**

Run:

```powershell
npm run typecheck
npx vitest run
npm run build
npm run test:e2e
npm run build:win
```

Expected:

1. `typecheck` 无错误。
2. Vitest：46 个测试文件全部通过（Plan A/B 已有 35 个；Plan C 新增 `memory-content` / `memory-persona-key` / `memory-store` / `memory-inject` / `memory-handlers` / `memory-extract` / `memory-merge` / `memory-extractor` / `chat-store-memory` / `memory-drawer` / `memory-plain-text` 共 11 个，并扩充 `message-actions`）。
3. `npm run build` 生成 `out/main`、`out/preload`、`out/renderer`。
4. E2E 15 个用例全部通过。
5. `npm run build:win` 在 `dist/` 下生成 `AI Chat Setup 0.1.0.exe` 与 `win-unpacked/`。

若 `build:win` 首次执行需要下载 electron-builder 的 NSIS / winCodeSign 资源，保持网络可用后重试；这是构建环境问题，不是代码问题。

- [ ] **Step 5: 设计文档验收项核对**

对照 `docs/superpowers/specs/2026-10-17-ai-chat-app-design.md` §11.3、§12、§13 逐条核对。下表是 Plan C 需要新增覆盖的条目，其余条目由 Plan A / Plan B 已通过的用例承担。

| 设计文档条目 | 覆盖位置 | 结论 |
| --- | --- | --- |
| §11.3-11 假服务同时实现 SSE 与非流式 | `tests/e2e/fake-model.ts` 的 `body.stream === false` 分支 | 本次完成 |
| §11.3-12 抽取后抽屉出现自动条目、下一轮 system 含记忆、重启仍在 | `对话结束后自动抽取记忆并注入下一轮` | 本次完成 |
| §11.3-13 同一会话两个人格记忆互不可见 | `记忆按人格隔离` | 本次完成 |
| §11.3-14 手动增删改停用清空 + 删除会话目录消失 | `手动添加、编辑、停用、删除与清空记忆`、`删除会话同时删除记忆目录` | 本次完成 |
| §12-16 每轮结束自动抽取两层记忆，重启仍在 | Task 4 / Task 5 单测 + E2E 用例 12 | 本次完成 |
| §12-17 抽屉手动操作、停用不注入、上限淘汰与手动拒绝 | Task 6 组件测试 + Task 4 合并规则单测 + Task 8 手动用例 | 本次完成 |
| §12-18 人格隔离、不跨会话、删除会话级联 | Task 1 存储单测 + Task 8 隔离 / 级联用例 | 本次完成 |
| §13 抽取异步、失败无感知、只做完全重复过滤、记忆段 2,000 tokens 截断 | Task 4 / Task 5 单测；实现按设计实现，无额外验收动作 | 符合 |

- [ ] **Step 6: dev 手动确认**

Run:

```powershell
npm run dev
```

逐项确认：

1. 发一条 40 字以上的消息，等回复结束后打开「记忆 N」，抽屉里出现自动整理条目；再发一条，回复正常。
2. 切换人格后抽屉内容立即切换，滚动位置回到顶部。
3. 手动添加一条核心记忆，编辑成细节、停用、再启用、删除。
4. 清空记忆需要二次确认；取消后条目仍在。
5. 窗口缩到较窄时抽屉仍是从右侧滑出的 320px 面板，消息区不被压缩。
6. 关闭并重启，记忆与启停状态保留。

确认完成后 `Ctrl + C` 停止 dev。

- [ ] **Step 7: 提交**

```powershell
git add package.json scripts/generate-icon.mjs build/icon.ico
git commit -m "chore: add app icon and author for packaging"
```

---

## Plan C 交付验收清单

- [ ] `npm run typecheck` 通过
- [ ] `npx vitest run` 全绿
- [ ] `npm run build` 通过
- [ ] `npm run test:e2e` 15 个用例全绿
- [ ] `npm run build:win` 产出 `dist/AI Chat Setup 0.1.0.exe`
- [ ] 安装包在 Windows 10/11 上可安装、可启动，图标与名称正确
- [ ] 记忆文件位于 `<数据目录>/memories/<conversationId>/<personaKey>.json`
- [ ] 删除会话后对应记忆目录消失
- [ ] 记忆不进入生图请求
- [ ] 全部 9 个 Task 各有一个独立提交

## 实现时必须保持的一致性约束

以下约束在多个 Task 中重复出现，实现时以本节为准，不要按 Task 内的只言片语自行发挥。

1. **personaKey 编码**：`[A-Za-z0-9-]` 原样保留；其余字符按 UTF-8 字节写成 `_<hex>_`；`_` 写成 `__`；`null` 写成 `__none__`。`builtin:coder` → `builtin_3a_coder`。
2. **写入前规范化**：所有入口（手动添加、编辑、消息存入、自动抽取）都必须先 `normalizeMemoryContent`，再按层级校验长度。
3. **层级上限**：core 60 条 / 120 字，detail 300 条 / 200 字；两层独立计数、独立淘汰。
4. **抽取触发**：仅文本回合的 `done` / `aborted` 落盘后触发；全局单任务；按人格游标；新增回合 ≥1、消息 ≥2、字符 ≥40 才发起。
5. **抽取输出**：最多 8 条，其中 core 最多 3 条；逐条校验，非法丢弃；全部非法视为失败且游标不前移；空数组视为成功。
6. **去重**：按规范化后的 content 不区分大小写比较；detail 可升级为 core，core 不降级为 detail。
7. **注入**：只注入 `enabled` 条目；core 1200 tokens、detail 800 tokens；各自按 `updatedAt` 倒序；每层至少保留最新 1 条；不占用 12,000 的历史预算；生图不注入。
8. **IPC 契约**：`AppApi` 的 6 个记忆方法名与 `MemoryQuery` / `MemoryListResult` / `MemoryMutationResult` 形状不可改动；`memory:updated` 只在写操作成功后广播。
9. **UI 契约**：`MemoryDrawer` 的 `role` / `aria-label` / 关键文案必须与 Task 6 完全一致，E2E 与组件测试都依赖这些字符串。
10. **不新增运行时依赖**：图标、记忆存储、抽取全部用 Node / 现有依赖完成。

## 完成定义

Plan C 完成时，应用具备以下能力：

1. 每轮文本对话结束后，自动把值得保留的信息整理为核心 / 细节两层记忆，按人格隔离落盘。
2. 后续请求自动携带当前人格的记忆，且不影响历史消息预算与生图请求。
3. 用户可以在记忆抽屉中查看、添加、编辑（含类型切换）、停用、删除与清空记忆。
4. 任意助手或用户文本消息可以一键存入当前人格的细节记忆。
5. 删除会话时记忆目录级联删除。
6. Windows 安装包可以构建，带自定义图标与完整元数据。

至此 Plan A（骨架与流式对话）、Plan B（人格、表情包、生图）、Plan C（长期记忆与打包交付）三份计划全部闭环。

