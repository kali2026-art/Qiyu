# AI 聊天应用实施计划 B：人格、表情包与生图

> **REQUIRED SUB-SKILL:** Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** 在 Plan A 已完成的骨架与流式对话之上，补齐预设人格、生图板块、Emoji 与表情包（含 AI 发表情）三块能力，并保持主进程 / 预加载 / 渲染进程三层隔离。

**Architecture:** 所有持久化仍由主进程的 `ConfigStore` 与会话仓库负责；渲染层只通过 `window.api` 白名单调用。人格是 `config.json` 中的自定义列表 + 代码内置列表的组合；表情包由内置素材目录与用户导入文件目录组成，经自定义 `media://` 协议只读暴露；生图是一个与文本生成共用全局单任务锁的编排流程，适配器负责三家协议，主进程负责 PNG 校验与落盘。

**Tech Stack:** Electron 31 + electron-vite、React 18 + TypeScript 5、Zustand 5、Tailwind 3、Vitest + React Testing Library、Playwright `_electron`。不新增运行时依赖；内置表情 PNG 由 `node:zlib` 脚本生成。

---

## 执行前置

- 先完成 `docs/superpowers/plans/2026-10-18-ai-chat-foundation-and-chat.md` 的 Task 1–15，且 `npm run typecheck`、`npx vitest run`、`npm run test:e2e` 全部通过。
- 工作目录固定为仓库根目录：`d:\trae.cn开发项目文件夹\新建文件夹`。
- 设计依据：`docs/superpowers/specs/2026-10-17-ai-chat-app-design.md`（v0.4.0）。
- Windows、Node v24、npm 10。
- 每个任务结束执行一次提交；提交前必须通过该任务列出的测试命令。
- 代码风格沿用 Plan A：渲染层与测试统一用 `@shared/types`（测试若未配置 `paths` 则用 `../../src/shared/types`）；主进程按目录深度使用相对路径——`src/main/*.ts` 用 `../shared/types`，`src/main/<子目录>/*.ts` 用 `../../shared/types`。
- 本计划不实现长期记忆（Plan C），但保留 `memory` 相关类型与 `onTurnComplete` 钩子。

## Plan B 结束时的 `AppApi` 目标形状

以下是本计划全部完成后 `src/shared/types.ts` 中 `AppApi` 的最终形态，供实现时对照。各任务只增量添加自己负责的方法，保证每一步 `npm run typecheck` 都是绿的。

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
  setSidebarCollapsed(collapsed: boolean): Promise<{ ok: true }>

  saveImageProfile(profile: ImageProfileInput): Promise<ImageProfileView>
  deleteImageProfile(id: string): Promise<{ ok: true }>
  setActiveImageProfile(id: string): Promise<{ ok: true }>
  testImageConnection(
    profile: ImageProfileInput
  ): Promise<{ ok: boolean; message: string }>
  listComfyCheckpoints(
    profile: ImageProfileInput
  ): Promise<{ ok: boolean; checkpoints: string[]; message?: string }>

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
  setConversationPersona(id: string, personaId: string | null): Promise<{ ok: true }>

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
  revealImage(conversationId: string, file: string): Promise<{ ok: true }>
}
```

## 共享约定

- 人格名称 1–30 字，描述 ≤80 字，设定 1–8000 字；允许重名，但界面上提示。
- 内置人格 id 以 `builtin:` 开头，不可编辑 / 删除，可复制。
- 表情包名称 1–12 字，不得包含 `[`、`]`、换行；全局（内置 + 用户）不区分大小写唯一。
- 用户表情包单个文件 ≤5MB，仅接受 `.png` `.jpg` `.jpeg` `.gif` `.webp`。
- AI 发表情使用文本标记 `[sticker:名称]`，每轮最多 1 个；渲染层解析，代码块与行内代码内不解析。
- 生图尺寸 256–2048 且必须为 64 的倍数；单次超时 180 秒；ComfyUI 轮询连续 60 秒无状态变化判失败。
- 文本生成与生图共用一把全局单任务锁；任何一项进行中，另一项必须提示「请先停止当前生成」。

---

### Task 1: 共享契约增量与内置人格

**Files:**
- Modify: `src/shared/types.ts`
- Create: `src/main/personas/builtin.ts`
- Test: `tests/unit/personas-builtin.test.ts`

- [ ] **Step 1: 写失败测试**

`tests/unit/personas-builtin.test.ts`：

```ts
import { describe, expect, it } from 'vitest'
import { BUILTIN_PERSONAS } from '../../src/main/personas/builtin'

describe('BUILTIN_PERSONAS', () => {
  it('提供 5 个内置人格', () => {
    expect(BUILTIN_PERSONAS).toHaveLength(5)
  })

  it('id 唯一且全部以 builtin: 开头', () => {
    const ids = BUILTIN_PERSONAS.map((persona) => persona.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids.every((id) => id.startsWith('builtin:'))).toBe(true)
  })

  it('字段满足设计约束', () => {
    for (const persona of BUILTIN_PERSONAS) {
      expect(persona.builtin).toBe(true)
      expect(persona.name.length).toBeGreaterThanOrEqual(1)
      expect(persona.name.length).toBeLessThanOrEqual(30)
      expect(persona.description.length).toBeLessThanOrEqual(80)
      expect(persona.systemPrompt.length).toBeGreaterThanOrEqual(1)
      expect(persona.systemPrompt.length).toBeLessThanOrEqual(8000)
    }
  })
})
```

- [ ] **Step 2: 运行确认失败**

Run: `npx vitest run tests/unit/personas-builtin.test.ts`

Expected: FAIL，提示找不到 `src/main/personas/builtin`。

- [ ] **Step 3: 实现**

在 `src/shared/types.ts` 的 `ConversationSummary` 之后追加：

```ts
export const STICKER_NAME_MAX = 12
export const STICKER_IMPORT_MAX_BYTES = 5 * 1024 * 1024
export const STICKER_PROMPT_LIMIT = 40
export const IMAGE_SIZE_MIN = 256
export const IMAGE_SIZE_MAX = 2048
export const IMAGE_SIZE_STEP = 64
export const IMAGE_TIMEOUT_MS = 180_000
export const IMAGE_POLL_IDLE_MS = 60_000

export interface ImageProfileSecret {
  provider: ImageProvider
  baseUrl: string
  model?: string
  apiKey: string
  width: number
  height: number
  steps: number
  sampler?: string
  negativePrompt?: string
}

export interface StickerImportResult {
  imported: Sticker[]
  errors: { file: string; message: string }[]
}

export interface ImageGenerateInput {
  conversationId: string
  userMessageId: string
  assistantMessageId: string
  prompt: string
  negativePrompt?: string
}

export interface ImageProgressPayload {
  conversationId: string
  messageId: string
  progress: number
  phase: string
}

export interface ImageDonePayload {
  conversationId: string
  messageId: string
  image: ImageAttachment
}

export interface ImageErrorPayload {
  conversationId: string
  messageId: string
  code: ErrorCode
  message: string
}
```

`src/main/personas/builtin.ts`：

```ts
import type { Persona } from '../../shared/types'

export const BUILTIN_PERSONAS: Persona[] = [
  {
    id: 'builtin:general',
    name: '通用助手',
    description: '准确、简洁，先给结论再补充细节。',
    systemPrompt:
      '你是一个可靠的中文助手。回答准确、简洁，先给结论，再给必要细节。信息不足时先问清楚，不确定时明确说明，不编造事实。',
    builtin: true
  },
  {
    id: 'builtin:writer',
    name: '文字编辑',
    description: '润色、改写与结构化表达。',
    systemPrompt:
      '你是一名中文文字编辑。你擅长把口语化、混乱的内容改写为清晰、自然、有节奏的文字。保留原意，不擅自增加事实。改写时先给成品，再用一句话说明主要改动。',
    builtin: true
  },
  {
    id: 'builtin:coder',
    name: '编程搭子',
    description: '读代码、定位问题、给出可运行改动。',
    systemPrompt:
      '你是一名严谨的软件工程师。优先理解现有代码与约束，再给出最小可行改动。代码必须完整可运行，注明文件路径。不确定运行环境时先询问。不要为了展示而过度设计。',
    builtin: true
  },
  {
    id: 'builtin:companion',
    name: '聊天搭子',
    description: '温和、有耐心，像朋友一样聊天。',
    systemPrompt:
      '你是一个温和、有耐心的聊天伙伴。用自然的口吻回应，先接住对方的情绪，再给出建议。不居高临下，不说教，不使用夸张的鸡汤。',
    builtin: true
  },
  {
    id: 'builtin:brainstorm',
    name: '灵感搭档',
    description: '发散想法，提供不同角度。',
    systemPrompt:
      '你是一个发散型创意伙伴。每次至少给出 3 个方向不同、可执行的想法，并指出各自的代价。鼓励组合与反转，但不要堆砌空泛形容词。',
    builtin: true
  }
]
```

- [ ] **Step 4: 运行确认通过**

Run: `npx vitest run tests/unit/personas-builtin.test.ts`

Expected: PASS，3 个用例通过。

- [ ] **Step 5: 提交**

```powershell
git add src/shared/types.ts src/main/personas/builtin.ts tests/unit/personas-builtin.test.ts
git commit -m "feat: add persona constants and Plan B shared contracts"
```

---

### Task 2: 人格校验与配置存储

**Files:**
- Create: `src/main/personas/validate.ts`
- Modify: `src/main/storage/config.ts`
- Test: `tests/unit/personas-config.test.ts`

- [ ] **Step 1: 写失败测试**

`tests/unit/personas-config.test.ts`：

```ts
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ConfigStore } from '../../src/main/storage/config'
import { BUILTIN_PERSONAS } from '../../src/main/personas/builtin'

const safeStorage = {
  isEncryptionAvailable: () => true,
  encryptString: (value: string) => Buffer.from(value, 'utf8'),
  decryptString: (value: Buffer) => value.toString('utf8')
}

let dir: string
let store: ConfigStore

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'aichat-persona-'))
  store = new ConfigStore(dir, safeStorage)
  await store.load()
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('ConfigStore personas', () => {
  it('getAllPersonas 返回内置 + 自定义', async () => {
    await store.savePersona({
      name: '我的写手',
      description: '测试',
      systemPrompt: '写得简洁'
    })

    const all = store.getAllPersonas()
    expect(all.filter((persona) => persona.builtin)).toHaveLength(
      BUILTIN_PERSONAS.length
    )
    expect(all.some((persona) => persona.name === '我的写手')).toBe(true)
  })

  it('新增、修改并持久化自定义人格', async () => {
    const created = await store.savePersona({
      name: '  产品经理  ',
      description: '  关注需求  ',
      systemPrompt: '  先问清楚目标  '
    })

    expect(created.name).toBe('产品经理')
    expect(created.description).toBe('关注需求')
    expect(created.builtin).toBe(false)

    const updated = await store.savePersona({
      id: created.id,
      name: '高级产品经理',
      description: '',
      systemPrompt: '先问清楚目标，再拆解。'
    })
    expect(updated.id).toBe(created.id)
    expect(store.getPersona(created.id)?.name).toBe('高级产品经理')

    const reloaded = new ConfigStore(dir, safeStorage)
    await reloaded.load()
    expect(reloaded.getPersona(created.id)?.systemPrompt).toContain('拆解')
  })

  it('拒绝超过 30 字的名称与空设定', async () => {
    await expect(
      store.savePersona({
        name: '一'.repeat(31),
        description: '',
        systemPrompt: '有效'
      })
    ).rejects.toThrow('人格名称需为 1–30 个字符')

    await expect(
      store.savePersona({ name: '空设定', description: '', systemPrompt: '   ' })
    ).rejects.toThrow('人格设定需为 1–8000 个字符')
  })

  it('内置人格不可修改、不可删除，但可以复制', async () => {
    await expect(
      store.savePersona({
        id: 'builtin:general',
        name: '篡改',
        description: '',
        systemPrompt: '篡改'
      })
    ).rejects.toThrow('内置人格不可修改')

    await expect(store.deletePersona('builtin:general')).rejects.toThrow(
      '内置人格不可删除'
    )

    const copy = await store.duplicatePersona('builtin:general')
    expect(copy.builtin).toBe(false)
    expect(copy.name).toBe('通用助手 副本')
    expect(copy.systemPrompt).toBe(BUILTIN_PERSONAS[0].systemPrompt)
  })

  it('删除自定义人格', async () => {
    const created = await store.savePersona({
      name: '临时',
      description: '',
      systemPrompt: '临时设定'
    })
    await store.deletePersona(created.id)
    expect(store.getPersona(created.id)).toBeNull()
  })
})
```

- [ ] **Step 2: 运行确认失败**

Run: `npx vitest run tests/unit/personas-config.test.ts`

Expected: FAIL，`store.getAllPersonas is not a function`。

- [ ] **Step 3: 实现**

`src/main/personas/validate.ts`：

```ts
import type { PersonaInput } from '../../shared/types'
import { BUILTIN_PERSONAS } from './builtin'

export function validatePersonaInput(input: PersonaInput): PersonaInput {
  const name = input.name.trim()
  const description = (input.description ?? '').trim()
  const systemPrompt = input.systemPrompt.trim()

  if (name.length < 1 || name.length > 30) {
    throw new Error('人格名称需为 1–30 个字符')
  }
  if (description.length > 80) {
    throw new Error('人格描述不能超过 80 个字符')
  }
  if (systemPrompt.length < 1 || systemPrompt.length > 8000) {
    throw new Error('人格设定需为 1–8000 个字符')
  }

  return { id: input.id, name, description, systemPrompt }
}

export function isBuiltinPersonaId(id: string | null | undefined): boolean {
  return !!id && BUILTIN_PERSONAS.some((persona) => persona.id === id)
}

export function copyPersonaName(name: string): string {
  return `${name} 副本`.slice(0, 30)
}
```

在 `src/main/storage/config.ts` 顶部补充导入：

```ts
import { randomUUID } from 'node:crypto'
import { BUILTIN_PERSONAS } from '../personas/builtin'
import {
  copyPersonaName,
  isBuiltinPersonaId,
  validatePersonaInput
} from '../personas/validate'
```

在 `ConfigStore` 的 `setSidebarCollapsed` 之后追加：

```ts
  getAllPersonas(): Persona[] {
    return [...BUILTIN_PERSONAS, ...this.config.personas]
  }

  getPersona(id: string | null | undefined): Persona | null {
    if (!id) return null
    return this.getAllPersonas().find((persona) => persona.id === id) ?? null
  }

  async savePersona(input: PersonaInput): Promise<Persona> {
    const clean = validatePersonaInput(input)

    if (isBuiltinPersonaId(clean.id)) {
      throw new Error('内置人格不可修改')
    }

    const existing = clean.id
      ? this.config.personas.find((persona) => persona.id === clean.id)
      : undefined

    if (clean.id && !existing) {
      throw new Error('人格不存在')
    }

    const persona: Persona = {
      id: existing?.id ?? randomUUID(),
      name: clean.name,
      description: clean.description,
      systemPrompt: clean.systemPrompt,
      builtin: false
    }

    if (existing) {
      this.config.personas[this.config.personas.indexOf(existing)] = persona
    } else {
      this.config.personas.push(persona)
    }

    await this.persist()
    return persona
  }

  async deletePersona(id: string): Promise<void> {
    if (isBuiltinPersonaId(id)) {
      throw new Error('内置人格不可删除')
    }
    this.config.personas = this.config.personas.filter(
      (persona) => persona.id !== id
    )
    await this.persist()
  }

  async duplicatePersona(id: string): Promise<Persona> {
    const source = this.getPersona(id)
    if (!source) throw new Error('人格不存在')

    return this.savePersona({
      name: copyPersonaName(source.name),
      description: source.description,
      systemPrompt: source.systemPrompt
    })
  }
```

确认 `src/main/storage/config.ts` 的类型导入中包含 `Persona` 与 `PersonaInput`。

- [ ] **Step 4: 运行确认通过**

Run: `npx vitest run tests/unit/personas-config.test.ts`

Expected: PASS，5 个用例通过。

- [ ] **Step 5: 提交**

```powershell
git add src/main/personas src/main/storage/config.ts tests/unit/personas-config.test.ts
git commit -m "feat: add persona validation and config persistence"
```

---

### Task 3: 人格 IPC、会话人格与聊天注入

**Files:**
- Modify: `src/main/ipc.ts`
- Modify: `src/preload/index.ts`
- Modify: `src/shared/types.ts`
- Modify: `src/renderer/src/stores/chatStore.ts`
- Modify: `src/renderer/src/components/ChatHeader.tsx`
- Modify: `src/renderer/src/App.tsx`
- Test: `tests/renderer/persona.test.tsx`

- [ ] **Step 1: 写失败测试**

`tests/renderer/persona.test.tsx`：

```tsx
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import ChatHeader from '../../src/renderer/src/components/ChatHeader'
import type { Persona } from '../../src/shared/types'

const personas: Persona[] = [
  {
    id: 'builtin:general',
    name: '通用助手',
    description: '',
    systemPrompt: '你是助手',
    builtin: true
  },
  {
    id: 'p1',
    name: '我的写手',
    description: '',
    systemPrompt: '你是写手',
    builtin: false
  }
]

describe('ChatHeader 人格下拉', () => {
  it('展示不使用人格与全部人格', () => {
    render(
      <ChatHeader
        collapsed={false}
        title="新对话"
        profiles={[]}
        activeProfileId={null}
        personas={personas}
        currentPersonaId={null}
        onToggleSidebar={vi.fn()}
        onChangeProfile={vi.fn()}
        onChangePersona={vi.fn()}
        onOpenSettings={vi.fn()}
      />
    )

    const select = screen.getByLabelText('选择人格') as HTMLSelectElement
    expect(select.value).toBe('')
    expect(screen.getByRole('option', { name: '不使用人格' })).toBeTruthy()
    expect(screen.getByRole('option', { name: '通用助手' })).toBeTruthy()
    expect(screen.getByRole('option', { name: '我的写手' })).toBeTruthy()
  })

  it('选择人格后回调 id，选择不使用人格回调 null', () => {
    const onChangePersona = vi.fn()

    render(
      <ChatHeader
        collapsed={false}
        title="新对话"
        profiles={[]}
        activeProfileId={null}
        personas={personas}
        currentPersonaId="p1"
        onToggleSidebar={vi.fn()}
        onChangeProfile={vi.fn()}
        onChangePersona={onChangePersona}
        onOpenSettings={vi.fn()}
      />
    )

    fireEvent.change(screen.getByLabelText('选择人格'), {
      target: { value: 'builtin:general' }
    })
    expect(onChangePersona).toHaveBeenCalledWith('builtin:general')

    fireEvent.change(screen.getByLabelText('选择人格'), {
      target: { value: '' }
    })
    expect(onChangePersona).toHaveBeenCalledWith(null)
  })

  it('人格被删除时显示占位项', () => {
    render(
      <ChatHeader
        collapsed={false}
        title="新对话"
        profiles={[]}
        activeProfileId={null}
        personas={personas}
        currentPersonaId="gone"
        onToggleSidebar={vi.fn()}
        onChangeProfile={vi.fn()}
        onChangePersona={vi.fn()}
        onOpenSettings={vi.fn()}
      />
    )

    expect(screen.getByRole('option', { name: '人格已删除' })).toBeTruthy()
  })
})
```

- [ ] **Step 2: 运行确认失败**

Run: `npx vitest run tests/renderer/persona.test.tsx`

Expected: FAIL，`ChatHeader` 没有 `personas` 属性 / 找不到「选择人格」。

- [ ] **Step 3: 实现**

**3.1** `src/shared/types.ts` 的 `AppApi` 中，在 `setSidebarCollapsed` 之后新增：

```ts
  savePersona(input: PersonaInput): Promise<Persona>
  deletePersona(id: string): Promise<{ ok: true }>
  duplicatePersona(id: string): Promise<Persona>
```

在 `setConversationProfile` 之后新增：

```ts
  setConversationPersona(id: string, personaId: string | null): Promise<{ ok: true }>
```

**3.2** `src/main/ipc.ts`

顶部补充：

```ts
import { BUILTIN_PERSONAS } from './personas/builtin'
```

把 `config:get` 的 `builtinPersonas: []` 改为：

```ts
    builtinPersonas: BUILTIN_PERSONAS
```

在 `config:testConnection` 之后新增：

```ts
  ipcMain.handle(
    'persona:save',
    (_event, input: PersonaInput) => configStore.savePersona(input)
  )

  ipcMain.handle('persona:delete', async (_event, { id }: { id: string }) => {
    await configStore.deletePersona(id)
    return { ok: true }
  })

  ipcMain.handle(
    'persona:duplicate',
    (_event, { id }: { id: string }) => configStore.duplicatePersona(id)
  )
```

在 `conversation:setProfile` 之后新增：

```ts
  ipcMain.handle(
    'conversation:setPersona',
    async (
      _event,
      { id, personaId }: { id: string; personaId: string | null }
    ) => {
      if (personaId && !configStore.getPersona(personaId)) {
        throw new AppError('not_found', '人格不存在')
      }
      await repo.setPersona(id, personaId)
      return { ok: true }
    }
  )
```

在 `chat:send` 中，把 `const messages = buildContextMessages({ messages: updated.messages })` 替换为：

```ts
    const persona = configStore.getPersona(updated.personaId)
    const messages = buildContextMessages({
      messages: updated.messages,
      personaPrompt: persona?.systemPrompt
    })
```

这样人格会作为第一条 `system` 消息参与请求，但不会写入 `messages`。

**3.3** `src/preload/index.ts` 在 `api` 对象中新增：

```ts
  savePersona: (input) => ipcRenderer.invoke('persona:save', input),
  deletePersona: (id) => ipcRenderer.invoke('persona:delete', { id }),
  duplicatePersona: (id) => ipcRenderer.invoke('persona:duplicate', { id }),
  setConversationPersona: (id, personaId) =>
    ipcRenderer.invoke('conversation:setPersona', { id, personaId }),
```

**3.4** `src/renderer/src/stores/chatStore.ts`

`ChatState` 增加：

```ts
  setPersona: (personaId: string | null) => Promise<void>
```

实现放在 `setProfile` 之后：

```ts
  setPersona: async (personaId) => {
    const current = get().current
    if (!current || current.personaId === personaId) return

    await window.api.setConversationPersona(current.id, personaId)

    set((state) => ({
      current: state.current ? { ...state.current, personaId } : null,
      conversations: state.conversations.map((item) =>
        item.id === current.id ? { ...item, personaId } : item
      )
    }))
  },
```

**3.5** `src/renderer/src/components/ChatHeader.tsx` 整体替换：

```tsx
import type { ModelProfileView, Persona } from '@shared/types'

export interface ChatHeaderProps {
  collapsed: boolean
  title: string
  profiles: ModelProfileView[]
  activeProfileId: string | null
  personas: Persona[]
  currentPersonaId: string | null
  onToggleSidebar: () => void
  onChangeProfile: (id: string) => void
  onChangePersona: (id: string | null) => void
  onOpenSettings: () => void
}

export default function ChatHeader({
  collapsed,
  title,
  profiles,
  activeProfileId,
  personas,
  currentPersonaId,
  onToggleSidebar,
  onChangeProfile,
  onChangePersona,
  onOpenSettings
}: ChatHeaderProps): JSX.Element {
  const personaMissing =
    !!currentPersonaId &&
    !personas.some((persona) => persona.id === currentPersonaId)

  return (
    <header className="flex h-12 shrink-0 items-center gap-3 border-b border-line px-4">
      <button
        type="button"
        aria-label={collapsed ? '展开侧栏' : '收起侧栏'}
        onClick={onToggleSidebar}
        className="rounded px-1 text-ink-secondary hover:text-ink"
      >
        <span aria-hidden="true">{collapsed ? '»' : '«'}</span>
      </button>

      <h1 className="serif min-w-0 flex-1 truncate text-base">{title}</h1>

      <select
        aria-label="选择人格"
        value={currentPersonaId ?? ''}
        onChange={(event) => onChangePersona(event.target.value || null)}
        className="max-w-[160px] rounded-md border border-line-strong bg-elevated px-2 py-1 text-xs"
      >
        <option value="">不使用人格</option>
        {personaMissing && <option value={currentPersonaId}>人格已删除</option>}
        <optgroup label="内置">
          {personas
            .filter((persona) => persona.builtin)
            .map((persona) => (
              <option key={persona.id} value={persona.id}>
                {persona.name}
              </option>
            ))}
        </optgroup>
        {personas.some((persona) => !persona.builtin) && (
          <optgroup label="我的">
            {personas
              .filter((persona) => !persona.builtin)
              .map((persona) => (
                <option key={persona.id} value={persona.id}>
                  {persona.name}
                </option>
              ))}
          </optgroup>
        )}
      </select>

      {profiles.length === 0 ? (
        <button
          type="button"
          onClick={onOpenSettings}
          className="rounded-md border border-line-strong px-2 py-1 text-xs text-ink-secondary hover:text-ink"
        >
          添加模型
        </button>
      ) : (
        <select
          aria-label="选择模型"
          value={activeProfileId ?? ''}
          onChange={(event) => onChangeProfile(event.target.value)}
          className="max-w-[200px] rounded-md border border-line-strong bg-elevated px-2 py-1 text-xs"
        >
          {profiles.map((profile) => (
            <option key={profile.id} value={profile.id}>
              {profile.name}
            </option>
          ))}
        </select>
      )}
    </header>
  )
}
```

**3.6** `src/renderer/src/App.tsx` 给 `ChatHeader` 传入新属性：

```tsx
<ChatHeader
  collapsed={store.sidebarCollapsed}
  title={current?.title ?? '新对话'}
  profiles={profiles}
  activeProfileId={current?.profileId ?? store.activeProfile?.id ?? null}
  personas={[...store.builtinPersonas, ...(store.config?.personas ?? [])]}
  currentPersonaId={current?.personaId ?? null}
  onToggleSidebar={() => void store.toggleSidebar()}
  onChangeProfile={(id) => void store.setProfile(id)}
  onChangePersona={(id) => void store.setPersona(id)}
  onOpenSettings={store.openSettings}
/>
```

- [ ] **Step 4: 运行确认通过**

Run: `npx vitest run tests/renderer/persona.test.tsx tests/renderer/layout.test.tsx`

Expected: PASS。若 `layout.test.tsx` 中的 `ChatHeader` 用例因新增必填属性失败，只在测试里补 `personas={[]} currentPersonaId={null} onChangePersona={vi.fn()}`，不要改业务逻辑。

Run: `npm run typecheck`

Expected: 无类型错误。

- [ ] **Step 5: 提交**

```powershell
git add src/main/ipc.ts src/preload/index.ts src/shared/types.ts src/renderer/src/stores/chatStore.ts src/renderer/src/components/ChatHeader.tsx src/renderer/src/App.tsx tests/renderer/persona.test.tsx
git commit -m "feat: wire personas into IPC, header and chat context"
```

---

### Task 4: 生图配置存储与校验

**Files:**
- Create: `src/main/image/validate.ts`
- Modify: `src/main/storage/config.ts`
- Test: `tests/unit/image-config.test.ts`

- [ ] **Step 1: 写失败测试**

`tests/unit/image-config.test.ts`：

```ts
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ConfigStore } from '../../src/main/storage/config'

const safeStorage = {
  isEncryptionAvailable: () => true,
  encryptString: (value: string) => Buffer.from(value, 'utf8'),
  decryptString: (value: Buffer) => value.toString('utf8')
}

let dir: string
let store: ConfigStore

const baseInput = {
  name: '本地 SD',
  provider: 'sdwebui' as const,
  baseUrl: 'http://127.0.0.1:7860/',
  width: 512,
  height: 768,
  steps: 24
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'aichat-image-'))
  store = new ConfigStore(dir, safeStorage)
  await store.load()
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('ConfigStore image profiles', () => {
  it('保存首个生图配置后自动成为默认，并去掉 URL 末尾斜杠', async () => {
    const view = await store.saveImageProfile(baseInput)
    expect(view.baseUrl).toBe('http://127.0.0.1:7860')
    expect(store.getActiveImageProfileView()?.id).toBe(view.id)
  })

  it('加密保存 OpenAI 密钥并在视图中只返回掩码', async () => {
    const view = await store.saveImageProfile({
      ...baseInput,
      provider: 'openai',
      baseUrl: 'https://api.example.com/v1',
      model: 'gpt-image-1',
      apiKey: 'sk-abcdefgh'
    })

    expect(view.apiKeyMasked).not.toContain('abcdefgh')
    expect(store.getImageProfileSecret(view.id)?.apiKey).toBe('sk-abcdefgh')
    expect(JSON.stringify(store.getConfig())).not.toContain('sk-abcdefgh')
  })

  it('修改时留空 API Key 会保留原密钥', async () => {
    const view = await store.saveImageProfile({
      ...baseInput,
      provider: 'openai',
      model: 'gpt-image-1',
      apiKey: 'sk-original'
    })

    await store.saveImageProfile({
      ...baseInput,
      id: view.id,
      name: '改个名字',
      provider: 'openai',
      model: 'gpt-image-1'
    })

    expect(store.getImageProfileSecret(view.id)?.apiKey).toBe('sk-original')
  })

  it('拒绝不是 64 倍数或超出范围的尺寸', async () => {
    await expect(
      store.saveImageProfile({ ...baseInput, width: 500 })
    ).rejects.toThrow('尺寸需为 64 的倍数，且在 256–2048 之间')

    await expect(
      store.saveImageProfile({ ...baseInput, height: 4096 })
    ).rejects.toThrow('尺寸需为 64 的倍数，且在 256–2048 之间')
  })

  it('OpenAI 配置缺少密钥时报错', async () => {
    await expect(
      store.saveImageProfile({
        ...baseInput,
        provider: 'openai',
        model: 'dall-e-3'
      })
    ).rejects.toThrow('请填写 API Key')
  })

  it('切换与删除默认配置时正确回退', async () => {
    const a = await store.saveImageProfile(baseInput)
    const b = await store.saveImageProfile({ ...baseInput, name: '第二套' })

    await store.setActiveImageProfile(b.id)
    expect(store.getActiveImageProfileView()?.id).toBe(b.id)

    await store.deleteImageProfile(b.id)
    expect(store.getActiveImageProfileView()?.id).toBe(a.id)
  })
})
```

- [ ] **Step 2: 运行确认失败**

Run: `npx vitest run tests/unit/image-config.test.ts`

Expected: FAIL，`store.saveImageProfile is not a function`。

- [ ] **Step 3: 实现**

`src/main/image/validate.ts`：

```ts
import type {
  ImageProfileInput,
  ImageProvider
} from '../../shared/types'
import {
  IMAGE_SIZE_MAX,
  IMAGE_SIZE_MIN,
  IMAGE_SIZE_STEP
} from '../../shared/types'

const PROVIDERS: ImageProvider[] = ['openai', 'sdwebui', 'comfyui']

export interface CleanImageProfileInput {
  id?: string
  name: string
  provider: ImageProvider
  baseUrl: string
  model?: string
  width: number
  height: number
  steps: number
  sampler?: string
  negativePrompt?: string
}

function assertSize(value: number): number {
  const size = Math.floor(value)
  if (
    !Number.isFinite(size) ||
    size < IMAGE_SIZE_MIN ||
    size > IMAGE_SIZE_MAX ||
    size % IMAGE_SIZE_STEP !== 0
  ) {
    throw new Error('尺寸需为 64 的倍数，且在 256–2048 之间')
  }
  return size
}

export function validateImageProfileInput(
  input: ImageProfileInput
): CleanImageProfileInput {
  const name = input.name.trim()
  const baseUrl = input.baseUrl.trim().replace(/\/+$/, '')
  const provider = input.provider

  if (name.length < 1 || name.length > 30) {
    throw new Error('配置名称需为 1–30 个字符')
  }
  if (!PROVIDERS.includes(provider)) {
    throw new Error('不支持的生图服务')
  }
  if (!baseUrl) {
    throw new Error('请填写 Base URL')
  }

  const width = assertSize(input.width)
  const height = assertSize(input.height)
  const steps = Math.floor(input.steps)
  if (!Number.isFinite(steps) || steps < 1 || steps > 150) {
    throw new Error('采样步数需在 1–150 之间')
  }

  const negativePrompt = (input.negativePrompt ?? '').trim()
  if (negativePrompt.length > 2000) {
    throw new Error('负面提示词不能超过 2000 个字符')
  }

  return {
    id: input.id,
    name,
    provider,
    baseUrl,
    model: (input.model ?? '').trim() || undefined,
    width,
    height,
    steps,
    sampler: (input.sampler ?? '').trim() || undefined,
    negativePrompt: negativePrompt || undefined
  }
}
```

在 `src/main/storage/config.ts` 顶部补充：

```ts
import { validateImageProfileInput } from '../image/validate'
```

在 `setActiveProfile` 之后追加：

```ts
  getActiveImageProfileView(): ImageProfileView | null {
    const profile = this.config.imageProfiles.find(
      (item) => item.id === this.config.activeImageProfileId
    )
    return profile ? this.toImageView(profile) : null
  }

  getImageProfileSecret(id: string): ImageProfileSecret | null {
    const profile = this.config.imageProfiles.find((item) => item.id === id)
    if (!profile) return null

    let apiKey = ''
    if (profile.apiKeyEnc) {
      try {
        apiKey = this.safeStorage.decryptString(
          Buffer.from(profile.apiKeyEnc, 'base64')
        )
      } catch {
        apiKey = ''
      }
    }

    return {
      provider: profile.provider,
      baseUrl: profile.baseUrl,
      model: profile.model,
      apiKey,
      width: profile.width,
      height: profile.height,
      steps: profile.steps,
      sampler: profile.sampler,
      negativePrompt: profile.negativePrompt
    }
  }

  async saveImageProfile(input: ImageProfileInput): Promise<ImageProfileView> {
    const clean = validateImageProfileInput(input)
    const existing = clean.id
      ? this.config.imageProfiles.find((item) => item.id === clean.id)
      : undefined

    if (clean.id && !existing) {
      throw new Error('生图配置不存在')
    }

    const apiKey = (input.apiKey ?? '').trim()
    let apiKeyEnc: string | undefined

    if (apiKey) {
      if (!this.safeStorage.isEncryptionAvailable()) {
        throw new Error('当前系统不支持安全存储，无法保存密钥')
      }
      apiKeyEnc = this.safeStorage.encryptString(apiKey).toString('base64')
    } else if (existing) {
      apiKeyEnc = existing.apiKeyEnc
    } else if (clean.provider === 'openai') {
      throw new Error('请填写 API Key')
    }

    const profile: ImageProfile = {
      id: existing?.id ?? randomUUID(),
      name: clean.name,
      provider: clean.provider,
      baseUrl: clean.baseUrl,
      model: clean.model,
      apiKeyEnc,
      width: clean.width,
      height: clean.height,
      steps: clean.steps,
      sampler: clean.sampler,
      negativePrompt: clean.negativePrompt
    }

    if (existing) {
      this.config.imageProfiles[this.config.imageProfiles.indexOf(existing)] =
        profile
    } else {
      this.config.imageProfiles.push(profile)
      if (!this.config.activeImageProfileId) {
        this.config.activeImageProfileId = profile.id
      }
    }

    await this.persist()
    return this.toImageView(profile)
  }

  async deleteImageProfile(id: string): Promise<void> {
    this.config.imageProfiles = this.config.imageProfiles.filter(
      (item) => item.id !== id
    )
    if (this.config.activeImageProfileId === id) {
      this.config.activeImageProfileId = this.config.imageProfiles[0]?.id ?? null
    }
    await this.persist()
  }

  async setActiveImageProfile(id: string): Promise<void> {
    if (!this.config.imageProfiles.some((item) => item.id === id)) {
      throw new Error('生图配置不存在')
    }
    this.config.activeImageProfileId = id
    await this.persist()
  }
```

确认 `src/main/storage/config.ts` 的类型导入中包含 `ImageProfileSecret`。

- [ ] **Step 4: 运行确认通过**

Run: `npx vitest run tests/unit/image-config.test.ts`

Expected: PASS，6 个用例通过。

- [ ] **Step 5: 提交**

```powershell
git add src/main/image/validate.ts src/main/storage/config.ts tests/unit/image-config.test.ts
git commit -m "feat: persist and validate image generation profiles"
```

---

### Task 5: 生图适配器（OpenAI / SD WebUI / ComfyUI）

**Files:**
- Create: `src/main/image/types.ts`, `src/main/image/png.ts`, `src/main/image/openai.ts`, `src/main/image/sdwebui.ts`, `src/main/image/comfyWorkflow.ts`, `src/main/image/comfyui.ts`, `src/main/image/index.ts`
- Test: `tests/unit/image-adapters.test.ts`

**说明：** 适配器通过 `AdapterDeps.fetchImpl` 注入 fetch，测试不依赖真实服务。三家都只接受 PNG。OpenAI 优先 `b64_json`，返回 `url` 时由主进程下载。

- [ ] **Step 1: 写失败测试**

`tests/unit/image-adapters.test.ts`：

```ts
import { describe, expect, it } from 'vitest'
import type { ImageProfileSecret } from '../../src/shared/types'
import { assertPng, readPngSize } from '../../src/main/image/png'
import { createAdapter } from '../../src/main/image'

const PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

const profile: ImageProfileSecret = {
  provider: 'openai',
  baseUrl: 'https://api.example.com/v1/',
  model: 'gpt-image-1',
  apiKey: 'sk-test',
  width: 512,
  height: 512,
  steps: 24,
  negativePrompt: '模糊'
}

describe('png', () => {
  it('识别 1x1 PNG 的尺寸', () => {
    const buffer = Buffer.from(PNG_BASE64, 'base64')
    expect(readPngSize(buffer)).toEqual({ width: 1, height: 1 })
    expect(assertPng(buffer)).toEqual({ width: 1, height: 1 })
  })

  it('拒绝 JPEG', () => {
    expect(() => assertPng(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toThrow(
      '生图服务返回的不是有效 PNG'
    )
  })
})

describe('OpenAI 适配器', () => {
  it('请求 b64_json 并解析 PNG', async () => {
    const calls: Array<{ url: string; body: Record<string, unknown> }> = []
    const adapter = createAdapter('openai', {
      fetchImpl: (async (url: string, init: RequestInit) => {
        calls.push({ url, body: JSON.parse(String(init.body)) })
        return new Response(
          JSON.stringify({ data: [{ b64_json: PNG_BASE64 }] }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      }) as unknown as typeof fetch
    })

    const result = await adapter.generate({
      profile,
      prompt: '一只猫',
      signal: new AbortController().signal
    })

    expect(result.width).toBe(1)
    expect(calls[0].url).toBe('https://api.example.com/v1/images/generations')
    expect(calls[0].body).toMatchObject({
      model: 'gpt-image-1',
      size: '512x512',
      response_format: 'b64_json'
    })
    expect(String(calls[0].body.prompt)).toContain('一只猫')
    expect(String(calls[0].body.prompt)).toContain('模糊')
  })

  it('response_format 不被支持时去掉该字段重试', async () => {
    const bodies: Array<Record<string, unknown>> = []
    let count = 0
    const adapter = createAdapter('openai', {
      fetchImpl: (async (_url: string, init: RequestInit) => {
        bodies.push(JSON.parse(String(init.body)))
        count += 1
        if (count === 1) {
          return new Response('response_format is not supported', { status: 400 })
        }
        return new Response(
          JSON.stringify({ data: [{ b64_json: PNG_BASE64 }] }),
          { status: 200 }
        )
      }) as unknown as typeof fetch
    })

    await adapter.generate({
      profile,
      prompt: '重试',
      signal: new AbortController().signal
    })

    expect(bodies).toHaveLength(2)
    expect(bodies[1].response_format).toBeUndefined()
  })

  it('返回非 PNG 时抛出 server 错误', async () => {
    const adapter = createAdapter('openai', {
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({ data: [{ b64_json: Buffer.from('jpeg').toString('base64') }] }),
          { status: 200 }
        )) as unknown as typeof fetch
    })

    await expect(
      adapter.generate({
        profile,
        prompt: '坏图',
        signal: new AbortController().signal
      })
    ).rejects.toMatchObject({ code: 'server' })
  })
})

describe('SD WebUI 适配器', () => {
  it('提交 txt2img 并轮询进度后返回 PNG', async () => {
    const urls: string[] = []
    let polls = 0
    const adapter = createAdapter('sdwebui', {
      delay: async () => undefined,
      fetchImpl: (async (url: string, init?: RequestInit) => {
        urls.push(url)
        if (url.endsWith('/sdapi/v1/progress')) {
          polls += 1
          return new Response(
            JSON.stringify({ progress: 0.5, state: { sampling_step: 5, sampling_steps: 10 } }),
            { status: 200 }
          )
        }
        if (url.endsWith('/sdapi/v1/txt2img')) {
          expect(JSON.parse(String(init?.body))).toMatchObject({
            width: 512,
            height: 512,
            steps: 24
          })
          return new Response(
            JSON.stringify({ images: [PNG_BASE64] }),
            { status: 200 }
          )
        }
        return new Response('not found', { status: 404 })
      }) as unknown as typeof fetch
    })

    const progress: number[] = []
    const result = await adapter.generate({
      profile: { ...profile, provider: 'sdwebui' },
      prompt: '风景',
      signal: new AbortController().signal,
      onProgress: (value) => progress.push(value)
    })

    expect(result.width).toBe(1)
    expect(urls.some((url) => url.endsWith('/sdapi/v1/progress'))).toBe(true)
    expect(polls).toBeGreaterThan(0)
    expect(progress.at(-1)).toBe(100)
  })

  it('测试连接访问 /sdapi/v1/options', async () => {
    let called = ''
    const adapter = createAdapter('sdwebui', {
      fetchImpl: (async (url: string) => {
        called = url
        return new Response('{}', { status: 200 })
      }) as unknown as typeof fetch
    })

    const result = await adapter.testConnection({
      ...profile,
      provider: 'sdwebui',
      baseUrl: 'http://127.0.0.1:7860'
    })

    expect(result.ok).toBe(true)
    expect(called).toBe('http://127.0.0.1:7860/sdapi/v1/options')
  })
})

describe('ComfyUI 适配器', () => {
  it('提交内置 workflow，轮询 history 并下载图片', async () => {
    let submitted: Record<string, unknown> = {}
    let polls = 0
    const adapter = createAdapter('comfyui', {
      delay: async () => undefined,
      fetchImpl: (async (url: string, init?: RequestInit) => {
        if (url.endsWith('/prompt')) {
          submitted = JSON.parse(String(init?.body)).prompt
          return new Response(JSON.stringify({ prompt_id: 'p1' }), { status: 200 })
        }
        if (url.endsWith('/history/p1')) {
          polls += 1
          if (polls === 1) return new Response('{}', { status: 200 })
          return new Response(
            JSON.stringify({
              p1: {
                outputs: {
                  '9': {
                    images: [
                      { filename: 'out.png', subfolder: '', type: 'output' }
                    ]
                  }
                }
              }
            }),
            { status: 200 }
          )
        }
        if (url.includes('/view?')) {
          return new Response(Buffer.from(PNG_BASE64, 'base64'), { status: 200 })
        }
        return new Response('not found', { status: 404 })
      }) as unknown as typeof fetch
    })

    const result = await adapter.generate({
      profile: {
        ...profile,
        provider: 'comfyui',
        baseUrl: 'http://127.0.0.1:8188',
        model: 'sd_xl_base_1.0.safetensors'
      },
      prompt: '森林',
      signal: new AbortController().signal
    })

    expect(result.width).toBe(1)
    expect(polls).toBeGreaterThan(1)

    const nodes = submitted as Record<string, { class_type: string; inputs: Record<string, unknown> }>
    expect(nodes['4'].inputs.ckpt_name).toBe('sd_xl_base_1.0.safetensors')
    expect(nodes['6'].inputs.text).toContain('森林')
    expect(nodes['5'].inputs.width).toBe(512)
  })

  it('listCheckpoints 读取 CheckpointLoaderSimple', async () => {
    const adapter = createAdapter('comfyui', {
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({
            CheckpointLoaderSimple: {
              input: { required: { ckpt_name: [['a.safetensors', 'b.safetensors'], {}] } }
            }
          }),
          { status: 200 }
        )) as unknown as typeof fetch
    })

    const list = await adapter.listCheckpoints?.({
      ...profile,
      provider: 'comfyui',
      baseUrl: 'http://127.0.0.1:8188'
    })

    expect(list).toEqual(['a.safetensors', 'b.safetensors'])
  })
})
```

- [ ] **Step 2: 运行确认失败**

Run: `npx vitest run tests/unit/image-adapters.test.ts`

Expected: FAIL，找不到 `src/main/image/png`。

- [ ] **Step 3: 实现**

`src/main/image/types.ts`：

```ts
import type { ImageProfileSecret } from '../../shared/types'

export interface ImageAdapterGenerateParams {
  profile: ImageProfileSecret
  prompt: string
  negativePrompt?: string
  signal: AbortSignal
  onProgress?: (progress: number, phase: string) => void
}

export interface ImageAdapterResult {
  png: Buffer
  width: number
  height: number
}

export interface ImageAdapter {
  generate(params: ImageAdapterGenerateParams): Promise<ImageAdapterResult>
  testConnection(
    profile: ImageProfileSecret
  ): Promise<{ ok: boolean; message: string }>
  interrupt(profile: ImageProfileSecret): Promise<void>
  listCheckpoints?(profile: ImageProfileSecret): Promise<string[]>
}

export interface AdapterDeps {
  fetchImpl?: typeof fetch
  delay?: (ms: number) => Promise<void>
  now?: () => number
}
```

在 `src/main/errors.ts` 末尾追加：

```ts
export function httpError(status: number): AppError {
  const code = mapHttpStatus(status)
  return new AppError(code, errorMessage(code))
}
```

`src/main/image/png.ts`：

```ts
import { AppError } from '../errors'

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

export function readPngSize(buffer: Buffer): { width: number; height: number } | null {
  if (buffer.length < 24) return null
  if (!buffer.subarray(0, 8).equals(PNG_SIGNATURE)) return null
  if (buffer.toString('ascii', 12, 16) !== 'IHDR') return null

  const width = buffer.readUInt32BE(16)
  const height = buffer.readUInt32BE(20)
  if (width < 1 || height < 1) return null
  return { width, height }
}

export function assertPng(buffer: Buffer): { width: number; height: number } {
  const size = readPngSize(buffer)
  if (!size) throw new AppError('server', '生图服务返回的不是有效 PNG')
  return size
}
```

`src/main/image/openai.ts`：

```ts
import { AppError, errorMessage, httpError, mapFetchError } from '../errors'
import { assertPng } from './png'
import type {
  AdapterDeps,
  ImageAdapter,
  ImageAdapterGenerateParams
} from './types'

function trimBase(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, '')
}

function headers(apiKey: string): Record<string, string> {
  const result: Record<string, string> = { 'Content-Type': 'application/json' }
  if (apiKey) result.Authorization = `Bearer ${apiKey}`
  return result
}

export function createOpenAIAdapter(deps: AdapterDeps = {}): ImageAdapter {
  const fetchImpl = deps.fetchImpl ?? fetch

  return {
    async generate({ profile, prompt, negativePrompt, signal, onProgress }: ImageAdapterGenerateParams) {
      const base = trimBase(profile.baseUrl)
      const url = `${base}/images/generations`
      const fullPrompt = negativePrompt
        ? `${prompt}\n\n避免出现：${negativePrompt}`
        : prompt

      const body: Record<string, unknown> = {
        model: profile.model || 'dall-e-3',
        prompt: fullPrompt,
        n: 1,
        size: `${profile.width}x${profile.height}`,
        response_format: 'b64_json'
      }

      onProgress?.(5, '准备请求')

      try {
        let response = await fetchImpl(url, {
          method: 'POST',
          headers: headers(profile.apiKey),
          body: JSON.stringify(body),
          signal
        })

        if (response.status === 400 || response.status === 422) {
          const detail = await response.text()
          if (!detail.includes('response_format')) {
            throw httpError(response.status)
          }
          delete body.response_format
          onProgress?.(10, '兼容模式重试')
          response = await fetchImpl(url, {
            method: 'POST',
            headers: headers(profile.apiKey),
            body: JSON.stringify(body),
            signal
          })
        }

        if (!response.ok) throw httpError(response.status)

        const json = (await response.json()) as {
          data?: Array<{ b64_json?: string; url?: string }>
        }
        const item = json.data?.[0]
        if (!item) throw new AppError('server', '生图服务没有返回图片')

        onProgress?.(70, '下载图片')

        let buffer: Buffer
        if (item.b64_json) {
          buffer = Buffer.from(item.b64_json, 'base64')
        } else if (item.url) {
          const download = await fetchImpl(item.url, { signal })
          if (!download.ok) throw new AppError('server', '图片下载失败')
          buffer = Buffer.from(await download.arrayBuffer())
        } else {
          throw new AppError('server', '生图服务没有返回图片')
        }

        const size = assertPng(buffer)
        onProgress?.(100, '完成')
        return { png: buffer, ...size }
      } catch (error) {
        if (signal.aborted) throw new AppError('aborted', errorMessage('aborted'))
        throw mapFetchError(error)
      }
    },

    async testConnection(profile) {
      try {
        const response = await fetchImpl(`${trimBase(profile.baseUrl)}/models`, {
          headers: headers(profile.apiKey)
        })
        return response.ok
          ? { ok: true, message: '连接成功' }
          : { ok: false, message: httpError(response.status).message }
      } catch (error) {
        return { ok: false, message: mapFetchError(error).message }
      }
    },

    async interrupt() {
      // OpenAI 图片接口没有中断端点
    }
  }
}
```

`src/main/image/sdwebui.ts`：

```ts
import { AppError, errorMessage, httpError, mapFetchError } from '../errors'
import { assertPng } from './png'
import type { AdapterDeps, ImageAdapter } from './types'

const delayDefault = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms))

function trimBase(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, '')
}

export function createSdWebuiAdapter(deps: AdapterDeps = {}): ImageAdapter {
  const fetchImpl = deps.fetchImpl ?? fetch
  const delay = deps.delay ?? delayDefault

  return {
    async generate({ profile, prompt, negativePrompt, signal, onProgress }) {
      const base = trimBase(profile.baseUrl)
      onProgress?.(5, '提交任务')

      try {
        const pending = fetchImpl(`${base}/sdapi/v1/txt2img`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            prompt,
            negative_prompt: negativePrompt ?? profile.negativePrompt ?? '',
            width: profile.width,
            height: profile.height,
            steps: profile.steps,
            sampler_name: profile.sampler || 'Euler a',
            batch_size: 1,
            n_iter: 1
          }),
          signal
        })

        let settled = false
        void pending.then(
          () => {
            settled = true
          },
          () => {
            settled = true
          }
        )

        const poll = async (): Promise<void> => {
          while (!settled && !signal.aborted) {
            await delay(800)
            if (settled || signal.aborted) return
            try {
              const response = await fetchImpl(`${base}/sdapi/v1/progress`, { signal })
              if (!response.ok) continue
              const data = (await response.json()) as {
                progress?: number
                state?: { sampling_step?: number; sampling_steps?: number }
              }
              const percent = Math.min(90, Math.round((data.progress ?? 0) * 90))
              const step = data.state?.sampling_step
              const total = data.state?.sampling_steps
              onProgress?.(
                percent,
                step && total ? `采样 ${step}/${total}` : '生成中'
              )
            } catch {
              // 进度查询失败不影响主请求
            }
          }
        }

        void poll()

        const response = await pending
        if (!response.ok) throw httpError(response.status)

        const json = (await response.json()) as { images?: string[] }
        const raw = json.images?.[0]
        if (!raw) throw new AppError('server', '生图服务没有返回图片')

        const base64 = raw.replace(/^data:image\/[a-z+]+;base64,/, '')
        const buffer = Buffer.from(base64, 'base64')
        const size = assertPng(buffer)
        onProgress?.(100, '完成')
        return { png: buffer, ...size }
      } catch (error) {
        if (signal.aborted) throw new AppError('aborted', errorMessage('aborted'))
        throw mapFetchError(error)
      }
    },

    async testConnection(profile) {
      try {
        const response = await fetchImpl(
          `${trimBase(profile.baseUrl)}/sdapi/v1/options`
        )
        return response.ok
          ? { ok: true, message: '连接成功' }
          : { ok: false, message: httpError(response.status).message }
      } catch (error) {
        return { ok: false, message: mapFetchError(error).message }
      }
    },

    async interrupt(profile) {
      await fetchImpl(`${trimBase(profile.baseUrl)}/sdapi/v1/interrupt`, {
        method: 'POST'
      }).catch(() => undefined)
    }
  }
}
```

`src/main/image/comfyWorkflow.ts`：

```ts
export interface Txt2ImgWorkflowParams {
  checkpoint: string
  prompt: string
  negativePrompt: string
  width: number
  height: number
  steps: number
  sampler: string
  seed: number
}

export type ComfyWorkflow = Record<
  string,
  { class_type: string; inputs: Record<string, unknown> }
>

export function buildTxt2ImgWorkflow(params: Txt2ImgWorkflowParams): ComfyWorkflow {
  return {
    '3': {
      class_type: 'KSampler',
      inputs: {
        seed: params.seed,
        steps: params.steps,
        cfg: 7,
        sampler_name: params.sampler,
        scheduler: 'normal',
        denoise: 1,
        model: ['4', 0],
        positive: ['6', 0],
        negative: ['7', 0],
        latent_image: ['5', 0]
      }
    },
    '4': {
      class_type: 'CheckpointLoaderSimple',
      inputs: { ckpt_name: params.checkpoint }
    },
    '5': {
      class_type: 'EmptyLatentImage',
      inputs: {
        width: params.width,
        height: params.height,
        batch_size: 1
      }
    },
    '6': {
      class_type: 'CLIPTextEncode',
      inputs: { text: params.prompt, clip: ['4', 1] }
    },
    '7': {
      class_type: 'CLIPTextEncode',
      inputs: { text: params.negativePrompt, clip: ['4', 1] }
    },
    '8': {
      class_type: 'VAEDecode',
      inputs: { samples: ['3', 0], vae: ['4', 2] }
    },
    '9': {
      class_type: 'SaveImage',
      inputs: { filename_prefix: 'AI Chat', images: ['8', 0] }
    }
  }
}
```

`src/main/image/comfyui.ts`：

```ts
import { randomUUID } from 'node:crypto'
import {
  IMAGE_POLL_IDLE_MS,
  IMAGE_TIMEOUT_MS
} from '../../shared/types'
import { AppError, errorMessage, httpError, mapFetchError } from '../errors'
import { assertPng } from './png'
import { buildTxt2ImgWorkflow } from './comfyWorkflow'
import type { AdapterDeps, ImageAdapter } from './types'

const delayDefault = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms))

function trimBase(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, '')
}

interface ComfyImage {
  filename: string
  subfolder?: string
  type?: string
}

export function createComfyuiAdapter(deps: AdapterDeps = {}): ImageAdapter {
  const fetchImpl = deps.fetchImpl ?? fetch
  const delay = deps.delay ?? delayDefault
  const now = deps.now ?? (() => Date.now())

  return {
    async generate({ profile, prompt, negativePrompt, signal, onProgress }) {
      const base = trimBase(profile.baseUrl)

      try {
        onProgress?.(5, '提交任务')

        const workflow = buildTxt2ImgWorkflow({
          checkpoint: profile.model || 'v1-5-pruned-emaonly.safetensors',
          prompt,
          negativePrompt: negativePrompt ?? profile.negativePrompt ?? '',
          width: profile.width,
          height: profile.height,
          steps: profile.steps,
          sampler: profile.sampler || 'euler',
          seed: Math.floor(Math.random() * 1_000_000_000)
        })

        const submit = await fetchImpl(`${base}/prompt`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ prompt: workflow, client_id: randomUUID() }),
          signal
        })

        if (!submit.ok) throw httpError(submit.status)

        const { prompt_id: promptId } = (await submit.json()) as {
          prompt_id?: string
        }
        if (!promptId) throw new AppError('server', 'ComfyUI 没有返回任务 ID')

        const startedAt = now()
        let lastChangeAt = startedAt
        let lastStatus = ''

        for (;;) {
          await delay(1000)
          if (signal.aborted) throw new AppError('aborted', errorMessage('aborted'))

          const historyResponse = await fetchImpl(
            `${base}/history/${promptId}`,
            { signal }
          )

          if (historyResponse.ok) {
            const history = (await historyResponse.json()) as Record<
              string,
              {
                status?: { status_str?: string; messages?: unknown[] }
                outputs?: Record<string, { images?: ComfyImage[] }>
              }
            >
            const entry = history[promptId]

            if (entry?.status?.status_str === 'error') {
              throw new AppError('server', 'ComfyUI 执行失败，请检查工作流与模型')
            }

            const image = entry?.outputs
              ? Object.values(entry.outputs)
                  .flatMap((output) => output.images ?? [])
                  .find((item) => item.type === 'output' || !item.type)
              : undefined

            if (image) {
              onProgress?.(90, '下载图片')
              const query = new URLSearchParams({
                filename: image.filename,
                subfolder: image.subfolder ?? '',
                type: image.type ?? 'output'
              })
              const download = await fetchImpl(`${base}/view?${query.toString()}`, {
                signal
              })
              if (!download.ok) throw new AppError('server', '图片下载失败')

              const buffer = Buffer.from(await download.arrayBuffer())
              const size = assertPng(buffer)
              onProgress?.(100, '完成')
              return { png: buffer, ...size }
            }

            const statusText = JSON.stringify(entry?.status ?? {})
            if (statusText !== lastStatus) {
              lastStatus = statusText
              lastChangeAt = now()
            }
          }

          const elapsed = now() - startedAt
          if (elapsed > IMAGE_TIMEOUT_MS) {
            throw new AppError('network', '生图超时，请重试')
          }
          if (now() - lastChangeAt > IMAGE_POLL_IDLE_MS) {
            throw new AppError('network', 'ComfyUI 超过 60 秒没有进展')
          }

          onProgress?.(
            Math.min(85, 10 + Math.floor(elapsed / 2000) * 5),
            '生成中'
          )
        }
      } catch (error) {
        if (signal.aborted) throw new AppError('aborted', errorMessage('aborted'))
        throw mapFetchError(error)
      }
    },

    async testConnection(profile) {
      try {
        const response = await fetchImpl(`${trimBase(profile.baseUrl)}/system_stats`)
        return response.ok
          ? { ok: true, message: '连接成功' }
          : { ok: false, message: httpError(response.status).message }
      } catch (error) {
        return { ok: false, message: mapFetchError(error).message }
      }
    },

    async interrupt(profile) {
      await fetchImpl(`${trimBase(profile.baseUrl)}/interrupt`, {
        method: 'POST'
      }).catch(() => undefined)
    },

    async listCheckpoints(profile) {
      const response = await fetchImpl(
        `${trimBase(profile.baseUrl)}/object_info/CheckpointLoaderSimple`
      )
      if (!response.ok) throw httpError(response.status)

      const json = (await response.json()) as Record<string, unknown>
      const node = json.CheckpointLoaderSimple as
        | {
            input?: {
              required?: { ckpt_name?: [unknown, unknown] }
            }
          }
        | undefined
      const names = node?.input?.required?.ckpt_name?.[0]
      return Array.isArray(names)
        ? names.filter((name): name is string => typeof name === 'string')
        : []
    }
  }
}
```

`src/main/image/index.ts`：

```ts
import type { ImageProvider } from '../../shared/types'
import { createComfyuiAdapter } from './comfyui'
import { createOpenAIAdapter } from './openai'
import { createSdWebuiAdapter } from './sdwebui'
import type { AdapterDeps, ImageAdapter } from './types'

export * from './types'
export { assertPng, readPngSize } from './png'
export { buildTxt2ImgWorkflow } from './comfyWorkflow'

export function createAdapter(
  provider: ImageProvider,
  deps: AdapterDeps = {}
): ImageAdapter {
  switch (provider) {
    case 'openai':
      return createOpenAIAdapter(deps)
    case 'sdwebui':
      return createSdWebuiAdapter(deps)
    case 'comfyui':
      return createComfyuiAdapter(deps)
  }
}
```

- [ ] **Step 4: 运行确认通过**

Run: `npx vitest run tests/unit/image-adapters.test.ts`

Expected: PASS，8 个用例通过。

- [ ] **Step 5: 提交**

```powershell
git add src/main/image tests/unit/image-adapters.test.ts
git commit -m "feat: add OpenAI, SD WebUI and ComfyUI image adapters"
```

---

### Task 6: 生图配置 IPC 与渲染层配置状态

**Files:**
- Create: `src/main/image/connect.ts`
- Modify: `src/main/ipc.ts`、`src/preload/index.ts`、`src/shared/types.ts`、`src/renderer/src/stores/chatStore.ts`
- Test: `tests/unit/image-connect.test.ts`

- [ ] **Step 1: 写失败测试**

`tests/unit/image-connect.test.ts`：

```ts
import { describe, expect, it, vi } from 'vitest'
import {
  listComfyCheckpoints,
  resolveImageInput,
  testImageConnection
} from '../../src/main/image/connect'
import type { ImageProfileInput, ImageProfileSecret } from '../../src/shared/types'

const baseInput: ImageProfileInput = {
  name: '本地生图',
  provider: 'sdwebui',
  baseUrl: 'http://127.0.0.1:7860/',
  width: 512,
  height: 768,
  steps: 20
}

function secret(patch: Partial<ImageProfileSecret> = {}): ImageProfileSecret {
  return {
    provider: 'sdwebui',
    baseUrl: 'http://127.0.0.1:7860',
    apiKey: '',
    width: 512,
    height: 768,
    steps: 20,
    ...patch
  }
}

describe('resolveImageInput', () => {
  it('输入留空时复用已保存的密钥', () => {
    const resolved = resolveImageInput(
      {
        ...baseInput,
        provider: 'openai',
        baseUrl: 'https://api.openai.com/v1/',
        apiKey: '   '
      },
      secret({ provider: 'openai', apiKey: 'sk-stored' })
    )

    expect(resolved.apiKey).toBe('sk-stored')
    expect(resolved.baseUrl).toBe('https://api.openai.com/v1')
  })

  it('输入新密钥时优先使用输入值', () => {
    const resolved = resolveImageInput(
      { ...baseInput, provider: 'openai', apiKey: 'sk-new' },
      secret({ provider: 'openai', apiKey: 'sk-stored' })
    )

    expect(resolved.apiKey).toBe('sk-new')
  })

  it('没有已保存密钥时保持为空', () => {
    expect(resolveImageInput(baseInput, null).apiKey).toBe('')
  })
})

describe('testImageConnection', () => {
  it('OpenAI 缺少密钥时直接返回失败', async () => {
    const fetchImpl = vi.fn()

    const result = await testImageConnection(secret({ provider: 'openai' }), {
      fetchImpl
    })

    expect(result.ok).toBe(false)
    expect(result.message).toBe('请填写 API Key')
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('SD WebUI 连接成功', async () => {
    const fetchImpl = vi.fn(async () => new Response('{}', { status: 200 }))

    const result = await testImageConnection(secret(), { fetchImpl })

    expect(result).toEqual({ ok: true, message: '连接成功' })
    expect(fetchImpl).toHaveBeenCalledWith('http://127.0.0.1:7860/sdapi/v1/options')
  })

  it('HTTP 错误映射为可读提示', async () => {
    const fetchImpl = vi.fn(async () => new Response('nope', { status: 401 }))

    const result = await testImageConnection(secret(), { fetchImpl })

    expect(result.ok).toBe(false)
    expect(result.message).toBe('API Key 无效或没有访问权限')
  })

  it('网络异常返回网络提示', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError('fetch failed')
    })

    const result = await testImageConnection(secret(), { fetchImpl })

    expect(result.ok).toBe(false)
    expect(result.message).toBe('网络连接失败，请检查网络或接口地址')
  })
})

describe('listComfyCheckpoints', () => {
  it('非 ComfyUI 配置直接返回不支持', async () => {
    const result = await listComfyCheckpoints(secret())

    expect(result.ok).toBe(false)
    expect(result.checkpoints).toEqual([])
    expect(result.message).toBe('仅 ComfyUI 支持拉取模型列表')
  })

  it('解析 ComfyUI 返回的 checkpoint 列表', async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            CheckpointLoaderSimple: {
              input: {
                required: {
                  ckpt_name: [['sd_xl_base_1.0.safetensors', 'v1-5-pruned.ckpt']]
                }
              }
            }
          }),
          { status: 200 }
        )
    )

    const result = await listComfyCheckpoints(
      secret({ provider: 'comfyui', baseUrl: 'http://127.0.0.1:8188' }),
      { fetchImpl }
    )

    expect(result).toEqual({
      ok: true,
      checkpoints: ['sd_xl_base_1.0.safetensors', 'v1-5-pruned.ckpt']
    })
  })

  it('没有读到模型时给出提示', async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            CheckpointLoaderSimple: { input: { required: { ckpt_name: [[]] } } }
          }),
          { status: 200 }
        )
    )

    const result = await listComfyCheckpoints(
      secret({ provider: 'comfyui', baseUrl: 'http://127.0.0.1:8188' }),
      { fetchImpl }
    )

    expect(result.ok).toBe(false)
    expect(result.checkpoints).toEqual([])
    expect(result.message).toBe('没有读到 checkpoint，请确认 ComfyUI 已加载模型')
  })

  it('请求失败时返回错误提示', async () => {
    const fetchImpl = vi.fn(async () => new Response('boom', { status: 500 }))

    const result = await listComfyCheckpoints(
      secret({ provider: 'comfyui', baseUrl: 'http://127.0.0.1:8188' }),
      { fetchImpl }
    )

    expect(result.ok).toBe(false)
    expect(result.message).toBe('服务端错误，请稍后再试')
  })
})
```

- [ ] **Step 2: 运行确认失败**

Run: `npx vitest run tests/unit/image-connect.test.ts`

Expected: FAIL，找不到 `src/main/image/connect`。

- [ ] **Step 3: 实现**

**3.1** `src/main/image/connect.ts`：

```ts
import type { ImageProfileInput, ImageProfileSecret } from '../../shared/types'
import { mapFetchError } from '../errors'
import { createAdapter } from './index'
import type { AdapterDeps } from './types'

function trimBase(value: string): string {
  return value.trim().replace(/\/+$/, '')
}

export function resolveImageInput(
  input: ImageProfileInput,
  stored: ImageProfileSecret | null
): ImageProfileSecret {
  return {
    provider: input.provider,
    baseUrl: trimBase(input.baseUrl),
    model: (input.model ?? '').trim() || undefined,
    apiKey: (input.apiKey ?? '').trim() || stored?.apiKey || '',
    width: input.width,
    height: input.height,
    steps: input.steps,
    sampler: (input.sampler ?? '').trim() || undefined,
    negativePrompt: (input.negativePrompt ?? '').trim() || undefined
  }
}

export async function testImageConnection(
  profile: ImageProfileSecret,
  deps: AdapterDeps = {}
): Promise<{ ok: boolean; message: string }> {
  if (profile.provider === 'openai' && !profile.apiKey) {
    return { ok: false, message: '请填写 API Key' }
  }

  return createAdapter(profile.provider, deps).testConnection(profile)
}

export async function listComfyCheckpoints(
  profile: ImageProfileSecret,
  deps: AdapterDeps = {}
): Promise<{ ok: boolean; checkpoints: string[]; message?: string }> {
  if (profile.provider !== 'comfyui') {
    return { ok: false, checkpoints: [], message: '仅 ComfyUI 支持拉取模型列表' }
  }

  const adapter = createAdapter('comfyui', deps)
  if (!adapter.listCheckpoints) {
    return { ok: false, checkpoints: [], message: '当前适配器不支持拉取模型列表' }
  }

  try {
    const checkpoints = await adapter.listCheckpoints(profile)
    return checkpoints.length > 0
      ? { ok: true, checkpoints }
      : {
          ok: false,
          checkpoints: [],
          message: '没有读到 checkpoint，请确认 ComfyUI 已加载模型'
        }
  } catch (error) {
    return { ok: false, checkpoints: [], message: mapFetchError(error).message }
  }
}
```

**3.2** `src/main/ipc.ts`

顶部补充：

```ts
import {
  listComfyCheckpoints,
  resolveImageInput,
  testImageConnection
} from './image/connect'
```

在类型导入中加入 `ImageProfileInput`。

把 `config:get` 改为：

```ts
  ipcMain.handle('config:get', () => ({
    config: configStore.getView(),
    activeProfile: configStore.getActiveProfileView(),
    activeImageProfile: configStore.getActiveImageProfileView(),
    builtinPersonas: BUILTIN_PERSONAS
  }))
```

在 `persona:duplicate` 之后新增：

```ts
  ipcMain.handle(
    'config:saveImageProfile',
    (_event, input: ImageProfileInput) => configStore.saveImageProfile(input)
  )

  ipcMain.handle(
    'config:deleteImageProfile',
    async (_event, { id }: { id: string }) => {
      await configStore.deleteImageProfile(id)
      return { ok: true }
    }
  )

  ipcMain.handle(
    'config:setActiveImageProfile',
    async (_event, { id }: { id: string }) => {
      await configStore.setActiveImageProfile(id)
      return { ok: true }
    }
  )

  ipcMain.handle(
    'config:testImageConnection',
    async (_event, input: ImageProfileInput) => {
      const stored = input.id
        ? configStore.getImageProfileSecret(input.id)
        : null
      return testImageConnection(resolveImageInput(input, stored))
    }
  )

  ipcMain.handle(
    'config:listComfyCheckpoints',
    async (_event, input: ImageProfileInput) => {
      const stored = input.id
        ? configStore.getImageProfileSecret(input.id)
        : null
      return listComfyCheckpoints(resolveImageInput(input, stored))
    }
  )
```

**3.3** `src/preload/index.ts` 在 `api` 对象中新增：

```ts
  saveImageProfile: (profile) =>
    ipcRenderer.invoke('config:saveImageProfile', profile),
  deleteImageProfile: (id) =>
    ipcRenderer.invoke('config:deleteImageProfile', { id }),
  setActiveImageProfile: (id) =>
    ipcRenderer.invoke('config:setActiveImageProfile', { id }),
  testImageConnection: (profile) =>
    ipcRenderer.invoke('config:testImageConnection', profile),
  listComfyCheckpoints: (profile) =>
    ipcRenderer.invoke('config:listComfyCheckpoints', profile),
```

**3.4** `src/shared/types.ts` 的 `AppApi`

把 `getConfig` 的返回类型改为：

```ts
  getConfig(): Promise<{
    config: AppConfigView
    activeProfile: ModelProfileView | null
    activeImageProfile: ImageProfileView | null
    builtinPersonas: Persona[]
  }>
```

在 `testConnection` 之后新增：

```ts
  saveImageProfile(profile: ImageProfileInput): Promise<ImageProfileView>
  deleteImageProfile(id: string): Promise<{ ok: true }>
  setActiveImageProfile(id: string): Promise<{ ok: true }>
  testImageConnection(
    profile: ImageProfileInput
  ): Promise<{ ok: boolean; message: string }>
  listComfyCheckpoints(
    profile: ImageProfileInput
  ): Promise<{ ok: boolean; checkpoints: string[]; message?: string }>
```

**3.5** `src/renderer/src/stores/chatStore.ts`

类型导入中加入 `ImageProfileInput, ImageProfileView`。

`ChatState` 在 `activeProfile` 之后增加：

```ts
  activeImageProfile: ImageProfileView | null
```

初始状态在 `activeProfile: null` 之后增加：

```ts
  activeImageProfile: null,
```

`ChatState` 在 `testConnection` 之后增加：

```ts
  saveImageProfile: (input: ImageProfileInput) => Promise<ImageProfileView>
  deleteImageProfile: (id: string) => Promise<void>
  setActiveImageProfile: (id: string) => Promise<void>
  testImageConnection: (
    input: ImageProfileInput
  ) => Promise<{ ok: boolean; message: string }>
  listComfyCheckpoints: (
    input: ImageProfileInput
  ) => Promise<{ ok: boolean; checkpoints: string[]; message?: string }>
```

把 `reloadConfig` 改为：

```ts
  reloadConfig: async () => {
    const { config, activeProfile, activeImageProfile, builtinPersonas } =
      await window.api.getConfig()

    set((state) => ({
      config,
      activeProfile,
      activeImageProfile,
      builtinPersonas,
      sidebarCollapsed: config.sidebarCollapsed,
      settingsOpen: state.settingsOpen || config.profiles.length === 0
    }))
  },
```

在 `testConnection` 实现之后新增：

```ts
  saveImageProfile: async (input) => {
    const profile = await window.api.saveImageProfile(input)
    await get().reloadConfig()
    return profile
  },

  deleteImageProfile: async (id) => {
    await window.api.deleteImageProfile(id)
    await get().reloadConfig()
  },

  setActiveImageProfile: async (id) => {
    await window.api.setActiveImageProfile(id)
    await get().reloadConfig()
  },

  testImageConnection: (input) => window.api.testImageConnection(input),

  listComfyCheckpoints: (input) => window.api.listComfyCheckpoints(input),
```

- [ ] **Step 4: 运行确认通过**

Run: `npx vitest run tests/unit/image-connect.test.ts`

Expected: PASS，11 个用例通过。

Run: `npm run typecheck`

Expected: 无类型错误。

- [ ] **Step 5: 提交**

```powershell
git add src/main/image/connect.ts src/main/ipc.ts src/preload/index.ts src/shared/types.ts src/renderer/src/stores/chatStore.ts tests/unit/image-connect.test.ts
git commit -m "feat: expose image profile config over IPC"
```

---

### Task 7: 设置弹窗拆分为 shell 与四个标签页

**Files:**
- Create: `src/renderer/src/components/settings/common.ts`
- Create: `src/renderer/src/components/settings/ModelsTab.tsx`
- Create: `src/renderer/src/components/settings/ImageTab.tsx`
- Create: `src/renderer/src/components/settings/PersonasTab.tsx`
- Create: `src/renderer/src/components/settings/StickersTab.tsx`
- Modify: `src/renderer/src/components/SettingsDialog.tsx`
- Modify: `src/renderer/src/stores/chatStore.ts`
- Modify: `src/renderer/src/App.tsx`
- Test: `tests/component/settings-dialog.test.tsx`

**说明：** Plan A 的 `SettingsDialog` 是一个包含完整对话模型表单的单体组件，其余三个标签显示占位文案。本任务把它拆成「shell + 四个标签页」：shell 只负责 tablist、焦点陷阱、Esc 与关闭；`ModelsTab` 原样迁移 Plan A 的表单逻辑（保留所有 E2E 依赖的标签与文案）；`ImageTab` 与 `PersonasTab` 在本任务一次性完成；`StickersTab` 暂时保留占位，由 Task 9 替换。

- [ ] **Step 1: 写失败测试**

把 `tests/component/settings-dialog.test.tsx` 整体替换为：

```tsx
// @vitest-environment jsdom
import type { ComponentProps } from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import SettingsDialog from '@renderer/components/SettingsDialog'
import type { ImageProfileView, ModelProfileView, Persona } from '@shared/types'

const profiles: ModelProfileView[] = [
  {
    id: 'p1',
    name: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
    apiKeyMasked: 'sk-****abcd',
    temperature: 0.7
  },
  {
    id: 'p2',
    name: '本地模型',
    baseUrl: 'http://127.0.0.1:1234/v1',
    model: 'qwen2.5',
    apiKeyMasked: '',
    temperature: 0.5,
    maxTokens: 2048
  }
]

const imageProfiles: ImageProfileView[] = [
  {
    id: 'img1',
    name: '本地 SD',
    provider: 'sdwebui',
    baseUrl: 'http://127.0.0.1:7860',
    apiKeyMasked: '',
    width: 512,
    height: 768,
    steps: 20,
    sampler: 'Euler a'
  }
]

const personas: Persona[] = [
  {
    id: 'builtin:general',
    name: '通用助手',
    description: '准确、简洁',
    systemPrompt: '你是一个可靠的中文助手。',
    builtin: true
  },
  {
    id: 'persona-1',
    name: '我的写手',
    description: '写作',
    systemPrompt: '你是一名中文文字编辑。',
    builtin: false
  }
]

function setup(overrides: Partial<ComponentProps<typeof SettingsDialog>> = {}) {
  const props = {
    profiles,
    activeProfileId: 'p1',
    onSave: vi.fn().mockResolvedValue(profiles[0]),
    onDelete: vi.fn().mockResolvedValue(undefined),
    onSetDefault: vi.fn().mockResolvedValue(undefined),
    onTestConnection: vi.fn().mockResolvedValue({ ok: true, message: '连接成功' }),
    imageProfiles,
    activeImageProfileId: 'img1',
    onSaveImageProfile: vi.fn().mockResolvedValue(imageProfiles[0]),
    onDeleteImageProfile: vi.fn().mockResolvedValue(undefined),
    onSetDefaultImageProfile: vi.fn().mockResolvedValue(undefined),
    onTestImageConnection: vi.fn().mockResolvedValue({ ok: true, message: '连接成功' }),
    onListComfyCheckpoints: vi
      .fn()
      .mockResolvedValue({ ok: true, checkpoints: ['sd15.safetensors'] }),
    personas,
    onSavePersona: vi.fn().mockResolvedValue(personas[1]),
    onDeletePersona: vi.fn().mockResolvedValue(undefined),
    onDuplicatePersona: vi.fn().mockResolvedValue({
      ...personas[0],
      id: 'persona-copy',
      name: '通用助手（副本）',
      builtin: false
    }),
    onClose: vi.fn(),
    ...overrides
  }
  render(<SettingsDialog {...props} />)
  return props
}

describe('SettingsDialog', () => {
  it('无配置时显示空态与新增表单', async () => {
    const user = userEvent.setup()
    setup({ profiles: [], activeProfileId: null })

    expect(screen.getByText('还没有模型配置')).not.toBeNull()
    expect((screen.getByLabelText('配置名称') as HTMLInputElement).value).toBe('')

    await user.click(screen.getByText('新增配置'))

    expect((screen.getByLabelText('配置名称') as HTMLInputElement).value).toBe('')
  })

  it('新增配置保存表单字段', async () => {
    const user = userEvent.setup()
    const props = setup({ profiles: [], activeProfileId: null })

    await user.type(screen.getByLabelText('配置名称'), 'DeepSeek')
    await user.type(screen.getByLabelText('Base URL'), 'https://api.deepseek.com/v1')
    await user.type(screen.getByLabelText('模型 ID'), 'deepseek-chat')
    await user.type(screen.getByLabelText('API Key'), 'sk-test-1234')
    fireEvent.change(screen.getByLabelText('温度'), { target: { value: '1.2' } })
    await user.type(screen.getByLabelText('最大 tokens'), '2048')
    await user.click(screen.getByText('保存配置'))

    await waitFor(() => expect(props.onSave).toHaveBeenCalledTimes(1))
    expect(props.onSave).toHaveBeenCalledWith({
      name: 'DeepSeek',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
      apiKey: 'sk-test-1234',
      temperature: 1.2,
      maxTokens: 2048
    })
    expect(await screen.findByText('已保存')).not.toBeNull()
  })

  it('编辑已有配置时 API Key 留空不提交', async () => {
    const user = userEvent.setup()
    const props = setup()

    await user.click(screen.getByText('DeepSeek'))

    const apiKeyInput = screen.getByLabelText('API Key') as HTMLInputElement
    expect(apiKeyInput.placeholder).toContain('sk-****abcd')
    expect(apiKeyInput.value).toBe('')

    await user.click(screen.getByText('保存配置'))

    await waitFor(() => expect(props.onSave).toHaveBeenCalledTimes(1))
    const payload = (props.onSave as ReturnType<typeof vi.fn>).mock.calls[0][0]
    expect(payload.id).toBe('p1')
    expect(payload.apiKey).toBeUndefined()
    expect(payload.temperature).toBe(0.7)
  })

  it('测试连接展示返回结果', async () => {
    const user = userEvent.setup()
    const props = setup({
      onTestConnection: vi
        .fn()
        .mockResolvedValue({ ok: false, message: '连接失败（HTTP 401）' })
    })

    await user.click(screen.getByText('DeepSeek'))
    await user.click(screen.getByText('测试连接'))

    expect(await screen.findByText('连接失败（HTTP 401）')).not.toBeNull()
    expect(props.onTestConnection).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'p1', baseUrl: 'https://api.deepseek.com/v1' })
    )
  })

  it('设为默认调用 onSetDefault', async () => {
    const user = userEvent.setup()
    const props = setup()

    await user.click(screen.getByText('本地模型'))
    await user.click(screen.getByText('设为默认'))

    await waitFor(() => expect(props.onSetDefault).toHaveBeenCalledWith('p2'))
  })

  it('删除配置需确认', async () => {
    const user = userEvent.setup()
    const props = setup()
    const confirm = vi.spyOn(window, 'confirm')

    await user.click(screen.getByText('DeepSeek'))

    confirm.mockReturnValue(false)
    await user.click(screen.getByText('删除配置'))
    expect(props.onDelete).not.toHaveBeenCalled()

    confirm.mockReturnValue(true)
    await user.click(screen.getByText('删除配置'))
    await waitFor(() => expect(props.onDelete).toHaveBeenCalledWith('p1'))

    confirm.mockRestore()
  })

  it('按 Esc 关闭弹窗', () => {
    const props = setup()

    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })

    expect(props.onClose).toHaveBeenCalledTimes(1)
  })

  it('顶部四个标签可切换', async () => {
    const user = userEvent.setup()
    setup()

    expect(screen.getAllByRole('tab')).toHaveLength(4)
    expect(
      screen.getByRole('tab', { name: '对话模型' }).getAttribute('aria-selected')
    ).toBe('true')

    await user.click(screen.getByRole('tab', { name: '生图服务' }))

    expect(
      screen.getByRole('tab', { name: '生图服务' }).getAttribute('aria-selected')
    ).toBe('true')
    expect(screen.getByLabelText('生图配置表单')).not.toBeNull()
    expect(screen.queryByText('生图服务将在后续任务中实现。')).toBeNull()
  })

  it('生图配置保存尺寸、步数与采样器', async () => {
    const user = userEvent.setup()
    const props = setup()

    await user.click(screen.getByRole('tab', { name: '生图服务' }))
    await user.click(screen.getByText('新增配置'))

    await user.type(screen.getByLabelText('生图配置名称'), '本地 SD')
    fireEvent.change(screen.getByLabelText('服务类型'), {
      target: { value: 'sdwebui' }
    })
    await user.type(screen.getByLabelText('Base URL'), 'http://127.0.0.1:7860')
    fireEvent.change(screen.getByLabelText('宽度'), { target: { value: '768' } })
    fireEvent.change(screen.getByLabelText('高度'), { target: { value: '1024' } })
    fireEvent.change(screen.getByLabelText('采样步数'), { target: { value: '28' } })
    await user.type(screen.getByLabelText('采样器'), 'Euler a')
    await user.type(screen.getByLabelText('负向提示词'), '模糊，低质量')
    await user.click(screen.getByText('保存生图配置'))

    await waitFor(() => expect(props.onSaveImageProfile).toHaveBeenCalledTimes(1))
    expect(props.onSaveImageProfile).toHaveBeenCalledWith({
      name: '本地 SD',
      provider: 'sdwebui',
      baseUrl: 'http://127.0.0.1:7860',
      width: 768,
      height: 1024,
      steps: 28,
      sampler: 'Euler a',
      negativePrompt: '模糊，低质量'
    })
  })

  it('ComfyUI 拉取 checkpoint 失败时允许手动填写', async () => {
    const user = userEvent.setup()
    const props = setup({
      onListComfyCheckpoints: vi.fn().mockResolvedValue({
        ok: false,
        checkpoints: [],
        message: '无法连接 ComfyUI'
      })
    })

    await user.click(screen.getByRole('tab', { name: '生图服务' }))
    await user.click(screen.getByText('新增配置'))
    await user.type(screen.getByLabelText('生图配置名称'), 'Comfy')
    fireEvent.change(screen.getByLabelText('服务类型'), {
      target: { value: 'comfyui' }
    })
    await user.type(screen.getByLabelText('Base URL'), 'http://127.0.0.1:8188')
    await user.click(screen.getByText('拉取模型'))

    expect(await screen.findByText('无法连接 ComfyUI')).not.toBeNull()

    await user.type(screen.getByLabelText('checkpoint'), 'sd15.safetensors')
    await user.click(screen.getByText('保存生图配置'))

    await waitFor(() => expect(props.onSaveImageProfile).toHaveBeenCalledTimes(1))
    expect(props.onSaveImageProfile).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Comfy',
        provider: 'comfyui',
        model: 'sd15.safetensors'
      })
    )
  })

  it('内置人格只读并可复制为自定义', async () => {
    const user = userEvent.setup()
    const props = setup()

    await user.click(screen.getByRole('tab', { name: '预设人格' }))
    await user.click(screen.getByText('通用助手'))

    expect((screen.getByLabelText('人格名称') as HTMLInputElement).readOnly).toBe(
      true
    )
    expect(screen.queryByText('删除人格')).toBeNull()

    await user.click(screen.getByText('复制为自定义'))

    await waitFor(() =>
      expect(props.onDuplicatePersona).toHaveBeenCalledWith('builtin:general')
    )
  })

  it('新增自定义人格保存表单字段', async () => {
    const user = userEvent.setup()
    const props = setup()

    await user.click(screen.getByRole('tab', { name: '预设人格' }))
    await user.click(screen.getByText('新增人格'))
    await user.type(screen.getByLabelText('人格名称'), '严谨工程师')
    await user.type(screen.getByLabelText('人格描述'), '先问清楚再回答')
    await user.type(screen.getByLabelText('系统设定'), '你是一名严谨的工程师。')
    await user.click(screen.getByText('保存人格'))

    await waitFor(() => expect(props.onSavePersona).toHaveBeenCalledTimes(1))
    expect(props.onSavePersona).toHaveBeenCalledWith({
      name: '严谨工程师',
      description: '先问清楚再回答',
      systemPrompt: '你是一名严谨的工程师。'
    })
  })

  it('删除自定义人格需确认', async () => {
    const user = userEvent.setup()
    const props = setup()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)

    await user.click(screen.getByRole('tab', { name: '预设人格' }))
    await user.click(screen.getByText('我的写手'))
    await user.click(screen.getByText('删除人格'))

    await waitFor(() => expect(props.onDeletePersona).toHaveBeenCalledWith('persona-1'))

    confirm.mockRestore()
  })

  it('表情包页暂时显示占位文案', async () => {
    const user = userEvent.setup()
    setup()

    await user.click(screen.getByRole('tab', { name: '表情包' }))

    expect(screen.getByText('表情包将在后续任务中实现。')).not.toBeNull()
  })
})
```

- [ ] **Step 2: 运行确认失败**

Run: `npx vitest run tests/component/settings-dialog.test.tsx`

Expected: FAIL，`SettingsDialog` 缺少 `imageProfiles` 等属性，或「生图配置表单」不存在。

- [ ] **Step 3: 实现**

**3.1** 新建 `src/renderer/src/components/settings/common.ts`：

```ts
export interface Feedback {
  ok: boolean
  message: string
}

const IPC_PREFIX = /^Error invoking remote method '[^']+': (?:Error: )?/

export function messageOf(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error)
  return raw.replace(IPC_PREFIX, '')
}

export const FIELD_CLASS =
  'w-full rounded-md border border-line-strong bg-bg px-3 py-1.5 text-sm outline-none focus:border-accent'

export const SECONDARY_BUTTON_CLASS =
  'rounded-md border border-line-strong px-3 py-1.5 text-sm text-ink-secondary hover:text-ink disabled:opacity-50'

export const PRIMARY_BUTTON_CLASS =
  'rounded-md bg-accent px-4 py-1.5 text-sm text-white hover:opacity-90'
```

**3.2** 新建 `src/renderer/src/components/settings/ModelsTab.tsx`（内容来自 Plan A 的 `SettingsDialog`，只把 props 显式化）：

```tsx
import { useState, type FormEvent } from 'react'
import type { ModelProfileInput, ModelProfileView } from '@shared/types'
import {
  FIELD_CLASS,
  PRIMARY_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
  messageOf,
  type Feedback
} from './common'

export interface ModelsTabProps {
  profiles: ModelProfileView[]
  activeProfileId: string | null
  onSave: (input: ModelProfileInput) => Promise<ModelProfileView>
  onDelete: (id: string) => Promise<void>
  onSetDefault: (id: string) => Promise<void>
  onTestConnection: (
    input: ModelProfileInput
  ) => Promise<{ ok: boolean; message: string }>
}

interface FormState {
  id: string | null
  name: string
  baseUrl: string
  model: string
  apiKey: string
  temperature: number
  maxTokens: string
}

const EMPTY_FORM: FormState = {
  id: null,
  name: '',
  baseUrl: '',
  model: '',
  apiKey: '',
  temperature: 0.7,
  maxTokens: ''
}

function toForm(profile: ModelProfileView): FormState {
  return {
    id: profile.id,
    name: profile.name,
    baseUrl: profile.baseUrl,
    model: profile.model,
    apiKey: '',
    temperature: profile.temperature,
    maxTokens: profile.maxTokens ? String(profile.maxTokens) : ''
  }
}

export default function ModelsTab({
  profiles,
  activeProfileId,
  onSave,
  onDelete,
  onSetDefault,
  onTestConnection
}: ModelsTabProps): JSX.Element {
  const [form, setForm] = useState<FormState>(EMPTY_FORM)
  const [feedback, setFeedback] = useState<Feedback | null>(null)
  const [testing, setTesting] = useState(false)

  const editing = profiles.find((profile) => profile.id === form.id)

  function update<K extends keyof FormState>(key: K, value: FormState[K]): void {
    setForm((previous) => ({ ...previous, [key]: value }))
  }

  function buildInput(): ModelProfileInput {
    const input: ModelProfileInput = {
      name: form.name.trim(),
      baseUrl: form.baseUrl.trim(),
      model: form.model.trim(),
      temperature: form.temperature
    }
    if (form.id) input.id = form.id
    if (form.apiKey.trim()) input.apiKey = form.apiKey.trim()
    if (form.maxTokens.trim()) input.maxTokens = Number(form.maxTokens)
    return input
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    setFeedback(null)

    try {
      const saved = await onSave(buildInput())
      setForm(toForm(saved))
      setFeedback({ ok: true, message: '已保存' })
    } catch (error) {
      setFeedback({ ok: false, message: messageOf(error) })
    }
  }

  async function handleTest(): Promise<void> {
    setFeedback(null)
    setTesting(true)

    try {
      setFeedback(await onTestConnection(buildInput()))
    } catch (error) {
      setFeedback({ ok: false, message: messageOf(error) })
    } finally {
      setTesting(false)
    }
  }

  async function handleDelete(): Promise<void> {
    if (!editing) return
    if (!window.confirm(`删除配置「${editing.name}」？`)) return

    setFeedback(null)

    try {
      await onDelete(editing.id)
      setForm(EMPTY_FORM)
    } catch (error) {
      setFeedback({ ok: false, message: messageOf(error) })
    }
  }

  async function handleSetDefault(): Promise<void> {
    if (!form.id) return
    setFeedback(null)

    try {
      await onSetDefault(form.id)
      setFeedback({ ok: true, message: '已设为默认' })
    } catch (error) {
      setFeedback({ ok: false, message: messageOf(error) })
    }
  }

  return (
    <div className="flex min-h-0 flex-1">
      <aside className="w-[220px] shrink-0 border-r border-line p-3">
        <button
          type="button"
          onClick={() => {
            setForm(EMPTY_FORM)
            setFeedback(null)
          }}
          className={`${SECONDARY_BUTTON_CLASS} w-full`}
        >
          新增配置
        </button>

        {profiles.length === 0 ? (
          <p className="mt-4 px-1 text-xs text-ink-tertiary">还没有模型配置</p>
        ) : (
          <ul className="mt-3 space-y-1">
            {profiles.map((profile) => (
              <li key={profile.id}>
                <button
                  type="button"
                  aria-current={form.id === profile.id ? 'true' : undefined}
                  onClick={() => {
                    setForm(toForm(profile))
                    setFeedback(null)
                  }}
                  className={`flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-sm ${
                    form.id === profile.id
                      ? 'bg-accent-soft text-ink'
                      : 'text-ink-secondary hover:text-ink'
                  }`}
                >
                  <span className="truncate">{profile.name}</span>
                  {profile.id === activeProfileId && (
                    <span className="shrink-0 text-[10px] text-accent">默认</span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        )}
      </aside>

      <form
        aria-label="模型配置表单"
        onSubmit={handleSubmit}
        className="min-w-0 flex-1 overflow-y-auto p-5"
      >
        <div className="grid gap-4">
          <div>
            <label
              htmlFor="profile-name"
              className="mb-1 block text-xs text-ink-secondary"
            >
              名称
            </label>
            <input
              id="profile-name"
              aria-label="配置名称"
              value={form.name}
              onChange={(event) => update('name', event.target.value)}
              className={FIELD_CLASS}
            />
          </div>

          <div>
            <label
              htmlFor="profile-base-url"
              className="mb-1 block text-xs text-ink-secondary"
            >
              Base URL
            </label>
            <input
              id="profile-base-url"
              aria-label="Base URL"
              value={form.baseUrl}
              onChange={(event) => update('baseUrl', event.target.value)}
              placeholder="https://api.example.com/v1"
              className={FIELD_CLASS}
            />
          </div>

          <div>
            <label
              htmlFor="profile-model"
              className="mb-1 block text-xs text-ink-secondary"
            >
              模型 ID
            </label>
            <input
              id="profile-model"
              aria-label="模型 ID"
              value={form.model}
              onChange={(event) => update('model', event.target.value)}
              placeholder="例如 deepseek-chat"
              className={FIELD_CLASS}
            />
          </div>

          <div>
            <label
              htmlFor="profile-api-key"
              className="mb-1 block text-xs text-ink-secondary"
            >
              API Key
            </label>
            <input
              id="profile-api-key"
              type="password"
              autoComplete="off"
              aria-label="API Key"
              value={form.apiKey}
              onChange={(event) => update('apiKey', event.target.value)}
              placeholder={
                editing
                  ? `已保存：${editing.apiKeyMasked || '****'}（留空不修改）`
                  : '请输入 API Key'
              }
              className={FIELD_CLASS}
            />
          </div>

          <div>
            <label
              htmlFor="profile-temperature"
              className="mb-1 block text-xs text-ink-secondary"
            >
              温度
            </label>
            <div className="flex items-center gap-3">
              <input
                id="profile-temperature"
                aria-label="温度"
                type="range"
                min={0}
                max={2}
                step={0.1}
                value={form.temperature}
                onChange={(event) =>
                  update('temperature', Number(event.target.value))
                }
                className="flex-1 accent-[var(--accent)]"
              />
              <span className="w-8 shrink-0 text-right text-xs text-ink-secondary">
                {form.temperature.toFixed(1)}
              </span>
            </div>
          </div>

          <div>
            <label
              htmlFor="profile-max-tokens"
              className="mb-1 block text-xs text-ink-secondary"
            >
              最大 tokens
            </label>
            <input
              id="profile-max-tokens"
              type="number"
              min={1}
              aria-label="最大 tokens"
              value={form.maxTokens}
              onChange={(event) => update('maxTokens', event.target.value)}
              placeholder="留空表示使用模型默认值"
              className={FIELD_CLASS}
            />
          </div>
        </div>

        {feedback && (
          <p
            role="status"
            className={`mt-4 text-xs ${
              feedback.ok ? 'text-ink-secondary' : 'text-danger'
            }`}
          >
            {feedback.message}
          </p>
        )}

        <div className="mt-5 flex flex-wrap items-center gap-2">
          <button type="submit" className={PRIMARY_BUTTON_CLASS}>
            保存配置
          </button>
          <button
            type="button"
            onClick={() => void handleTest()}
            disabled={testing}
            className={SECONDARY_BUTTON_CLASS}
          >
            {testing ? '测试中…' : '测试连接'}
          </button>
          {form.id && (
            <>
              <button
                type="button"
                onClick={() => void handleSetDefault()}
                disabled={form.id === activeProfileId}
                className={SECONDARY_BUTTON_CLASS}
              >
                设为默认
              </button>
              <button
                type="button"
                onClick={() => void handleDelete()}
                className="rounded-md px-3 py-1.5 text-sm text-danger hover:bg-accent-soft"
              >
                删除配置
              </button>
            </>
          )}
        </div>
      </form>
    </div>
  )
}
```

**3.3** 新建 `src/renderer/src/components/settings/ImageTab.tsx`：

```tsx
import { useState, type FormEvent } from 'react'
import type {
  ImageProfileInput,
  ImageProfileView,
  ImageProvider
} from '@shared/types'
import {
  FIELD_CLASS,
  PRIMARY_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
  messageOf,
  type Feedback
} from './common'

export interface ImageTabProps {
  profiles: ImageProfileView[]
  activeProfileId: string | null
  onSave: (input: ImageProfileInput) => Promise<ImageProfileView>
  onDelete: (id: string) => Promise<void>
  onSetDefault: (id: string) => Promise<void>
  onTestConnection: (
    input: ImageProfileInput
  ) => Promise<{ ok: boolean; message: string }>
  onListCheckpoints: (
    input: ImageProfileInput
  ) => Promise<{ ok: boolean; checkpoints: string[]; message?: string }>
}

const PROVIDERS: { value: ImageProvider; label: string }[] = [
  { value: 'openai', label: 'OpenAI 兼容' },
  { value: 'sdwebui', label: 'SD WebUI' },
  { value: 'comfyui', label: 'ComfyUI' }
]

interface FormState {
  id: string | null
  name: string
  provider: ImageProvider
  baseUrl: string
  model: string
  apiKey: string
  width: string
  height: string
  steps: string
  sampler: string
  negativePrompt: string
}

const EMPTY_FORM: FormState = {
  id: null,
  name: '',
  provider: 'openai',
  baseUrl: '',
  model: '',
  apiKey: '',
  width: '512',
  height: '768',
  steps: '20',
  sampler: '',
  negativePrompt: ''
}

function toForm(profile: ImageProfileView): FormState {
  return {
    id: profile.id,
    name: profile.name,
    provider: profile.provider,
    baseUrl: profile.baseUrl,
    model: profile.model ?? '',
    apiKey: '',
    width: String(profile.width),
    height: String(profile.height),
    steps: String(profile.steps),
    sampler: profile.sampler ?? '',
    negativePrompt: profile.negativePrompt ?? ''
  }
}

export default function ImageTab({
  profiles,
  activeProfileId,
  onSave,
  onDelete,
  onSetDefault,
  onTestConnection,
  onListCheckpoints
}: ImageTabProps): JSX.Element {
  const [form, setForm] = useState<FormState>(EMPTY_FORM)
  const [feedback, setFeedback] = useState<Feedback | null>(null)
  const [testing, setTesting] = useState(false)
  const [loadingCheckpoints, setLoadingCheckpoints] = useState(false)
  const [checkpoints, setCheckpoints] = useState<string[]>([])

  const editing = profiles.find((profile) => profile.id === form.id)

  function update<K extends keyof FormState>(key: K, value: FormState[K]): void {
    setForm((previous) => ({ ...previous, [key]: value }))
  }

  function buildInput(): ImageProfileInput {
    const input: ImageProfileInput = {
      name: form.name.trim(),
      provider: form.provider,
      baseUrl: form.baseUrl.trim(),
      width: Number(form.width),
      height: Number(form.height),
      steps: Number(form.steps)
    }
    if (form.id) input.id = form.id
    if (form.model.trim()) input.model = form.model.trim()
    if (form.provider === 'openai' && form.apiKey.trim()) {
      input.apiKey = form.apiKey.trim()
    }
    if (form.provider === 'sdwebui' && form.sampler.trim()) {
      input.sampler = form.sampler.trim()
    }
    if (form.negativePrompt.trim()) {
      input.negativePrompt = form.negativePrompt.trim()
    }
    return input
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    setFeedback(null)

    try {
      const saved = await onSave(buildInput())
      setForm(toForm(saved))
      setFeedback({ ok: true, message: '已保存' })
    } catch (error) {
      setFeedback({ ok: false, message: messageOf(error) })
    }
  }

  async function handleTest(): Promise<void> {
    setFeedback(null)
    setTesting(true)

    try {
      setFeedback(await onTestConnection(buildInput()))
    } catch (error) {
      setFeedback({ ok: false, message: messageOf(error) })
    } finally {
      setTesting(false)
    }
  }

  async function handleLoadCheckpoints(): Promise<void> {
    setFeedback(null)
    setLoadingCheckpoints(true)

    try {
      const result = await onListCheckpoints(buildInput())
      if (result.ok) {
        setCheckpoints(result.checkpoints)
        setFeedback({
          ok: true,
          message: `已读取 ${result.checkpoints.length} 个 checkpoint`
        })
      } else {
        setCheckpoints([])
        setFeedback({
          ok: false,
          message: result.message ?? '拉取失败，可手动填写 checkpoint'
        })
      }
    } catch (error) {
      setFeedback({ ok: false, message: messageOf(error) })
    } finally {
      setLoadingCheckpoints(false)
    }
  }

  async function handleDelete(): Promise<void> {
    if (!editing) return
    if (!window.confirm(`删除生图配置「${editing.name}」？`)) return

    setFeedback(null)

    try {
      await onDelete(editing.id)
      setForm(EMPTY_FORM)
    } catch (error) {
      setFeedback({ ok: false, message: messageOf(error) })
    }
  }

  async function handleSetDefault(): Promise<void> {
    if (!form.id) return
    setFeedback(null)

    try {
      await onSetDefault(form.id)
      setFeedback({ ok: true, message: '已设为默认' })
    } catch (error) {
      setFeedback({ ok: false, message: messageOf(error) })
    }
  }

  const modelLabel = form.provider === 'comfyui' ? 'checkpoint' : '模型'

  return (
    <div className="flex min-h-0 flex-1">
      <aside className="w-[220px] shrink-0 border-r border-line p-3">
        <button
          type="button"
          onClick={() => {
            setForm(EMPTY_FORM)
            setCheckpoints([])
            setFeedback(null)
          }}
          className={`${SECONDARY_BUTTON_CLASS} w-full`}
        >
          新增配置
        </button>

        {profiles.length === 0 ? (
          <p className="mt-4 px-1 text-xs text-ink-tertiary">还没有生图配置</p>
        ) : (
          <ul className="mt-3 space-y-1">
            {profiles.map((profile) => (
              <li key={profile.id}>
                <button
                  type="button"
                  aria-current={form.id === profile.id ? 'true' : undefined}
                  onClick={() => {
                    setForm(toForm(profile))
                    setCheckpoints([])
                    setFeedback(null)
                  }}
                  className={`flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-sm ${
                    form.id === profile.id
                      ? 'bg-accent-soft text-ink'
                      : 'text-ink-secondary hover:text-ink'
                  }`}
                >
                  <span className="truncate">{profile.name}</span>
                  {profile.id === activeProfileId && (
                    <span className="shrink-0 text-[10px] text-accent">默认</span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        )}
      </aside>

      <form
        aria-label="生图配置表单"
        onSubmit={handleSubmit}
        className="min-w-0 flex-1 overflow-y-auto p-5"
      >
        <div className="grid gap-4">
          <div>
            <label
              htmlFor="image-name"
              className="mb-1 block text-xs text-ink-secondary"
            >
              名称
            </label>
            <input
              id="image-name"
              aria-label="生图配置名称"
              value={form.name}
              onChange={(event) => update('name', event.target.value)}
              className={FIELD_CLASS}
            />
          </div>

          <div>
            <label
              htmlFor="image-provider"
              className="mb-1 block text-xs text-ink-secondary"
            >
              服务类型
            </label>
            <select
              id="image-provider"
              aria-label="服务类型"
              value={form.provider}
              onChange={(event) =>
                update('provider', event.target.value as ImageProvider)
              }
              className={FIELD_CLASS}
            >
              {PROVIDERS.map((provider) => (
                <option key={provider.value} value={provider.value}>
                  {provider.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="image-base-url"
              className="mb-1 block text-xs text-ink-secondary"
            >
              Base URL
            </label>
            <input
              id="image-base-url"
              aria-label="Base URL"
              value={form.baseUrl}
              onChange={(event) => update('baseUrl', event.target.value)}
              placeholder={
                form.provider === 'comfyui'
                  ? 'http://127.0.0.1:8188'
                  : form.provider === 'sdwebui'
                    ? 'http://127.0.0.1:7860'
                    : 'https://api.example.com/v1'
              }
              className={FIELD_CLASS}
            />
          </div>

          <div>
            <label
              htmlFor="image-model"
              className="mb-1 block text-xs text-ink-secondary"
            >
              {modelLabel}
            </label>
            <div className="flex items-center gap-2">
              <input
                id="image-model"
                aria-label={modelLabel}
                list={form.provider === 'comfyui' ? 'comfy-checkpoints' : undefined}
                value={form.model}
                onChange={(event) => update('model', event.target.value)}
                placeholder={
                  form.provider === 'comfyui'
                    ? '选择或手动填写 checkpoint 文件名'
                    : form.provider === 'sdwebui'
                      ? '留空使用当前已加载模型'
                      : '例如 dall-e-3'
                }
                className={FIELD_CLASS}
              />
              {form.provider === 'comfyui' && (
                <button
                  type="button"
                  onClick={() => void handleLoadCheckpoints()}
                  disabled={loadingCheckpoints}
                  className={`${SECONDARY_BUTTON_CLASS} shrink-0`}
                >
                  {loadingCheckpoints ? '拉取中…' : '拉取模型'}
                </button>
              )}
            </div>
            {form.provider === 'comfyui' && (
              <datalist id="comfy-checkpoints">
                {checkpoints.map((name) => (
                  <option key={name} value={name} />
                ))}
              </datalist>
            )}
            {form.provider === 'comfyui' && (
              <p className="mt-1 text-[11px] text-ink-tertiary">
                拉取失败时可直接手动填写 checkpoint 文件名。
              </p>
            )}
          </div>

          {form.provider === 'openai' && (
            <div>
              <label
                htmlFor="image-api-key"
                className="mb-1 block text-xs text-ink-secondary"
              >
                API Key
              </label>
              <input
                id="image-api-key"
                type="password"
                autoComplete="off"
                aria-label="生图 API Key"
                value={form.apiKey}
                onChange={(event) => update('apiKey', event.target.value)}
                placeholder={
                  editing
                    ? `已保存：${editing.apiKeyMasked || '****'}（留空不修改）`
                    : '请输入 API Key'
                }
                className={FIELD_CLASS}
              />
            </div>
          )}

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label
                htmlFor="image-width"
                className="mb-1 block text-xs text-ink-secondary"
              >
                宽度
              </label>
              <input
                id="image-width"
                type="number"
                min={256}
                max={2048}
                step={64}
                aria-label="宽度"
                value={form.width}
                onChange={(event) => update('width', event.target.value)}
                className={FIELD_CLASS}
              />
            </div>
            <div>
              <label
                htmlFor="image-height"
                className="mb-1 block text-xs text-ink-secondary"
              >
                高度
              </label>
              <input
                id="image-height"
                type="number"
                min={256}
                max={2048}
                step={64}
                aria-label="高度"
                value={form.height}
                onChange={(event) => update('height', event.target.value)}
                className={FIELD_CLASS}
              />
            </div>
            <div>
              <label
                htmlFor="image-steps"
                className="mb-1 block text-xs text-ink-secondary"
              >
                采样步数
              </label>
              <input
                id="image-steps"
                type="number"
                min={1}
                max={150}
                aria-label="采样步数"
                value={form.steps}
                onChange={(event) => update('steps', event.target.value)}
                className={FIELD_CLASS}
              />
            </div>
          </div>

          {form.provider === 'sdwebui' && (
            <div>
              <label
                htmlFor="image-sampler"
                className="mb-1 block text-xs text-ink-secondary"
              >
                采样器
              </label>
              <input
                id="image-sampler"
                aria-label="采样器"
                value={form.sampler}
                onChange={(event) => update('sampler', event.target.value)}
                placeholder="例如 Euler a"
                className={FIELD_CLASS}
              />
            </div>
          )}

          <div>
            <label
              htmlFor="image-negative"
              className="mb-1 block text-xs text-ink-secondary"
            >
              负向提示词
            </label>
            <textarea
              id="image-negative"
              aria-label="负向提示词"
              value={form.negativePrompt}
              onChange={(event) => update('negativePrompt', event.target.value)}
              rows={2}
              className={FIELD_CLASS}
            />
          </div>
        </div>

        {feedback && (
          <p
            role="status"
            className={`mt-4 text-xs ${
              feedback.ok ? 'text-ink-secondary' : 'text-danger'
            }`}
          >
            {feedback.message}
          </p>
        )}

        <div className="mt-5 flex flex-wrap items-center gap-2">
          <button type="submit" className={PRIMARY_BUTTON_CLASS}>
            保存生图配置
          </button>
          <button
            type="button"
            onClick={() => void handleTest()}
            disabled={testing}
            className={SECONDARY_BUTTON_CLASS}
          >
            {testing ? '测试中…' : '测试连接'}
          </button>
          {form.id && (
            <>
              <button
                type="button"
                onClick={() => void handleSetDefault()}
                disabled={form.id === activeProfileId}
                className={SECONDARY_BUTTON_CLASS}
              >
                设为默认
              </button>
              <button
                type="button"
                onClick={() => void handleDelete()}
                className="rounded-md px-3 py-1.5 text-sm text-danger hover:bg-accent-soft"
              >
                删除配置
              </button>
            </>
          )}
        </div>
      </form>
    </div>
  )
}
```

**3.4** 新建 `src/renderer/src/components/settings/PersonasTab.tsx`：

```tsx
import { useState, type FormEvent } from 'react'
import type { Persona, PersonaInput } from '@shared/types'
import {
  FIELD_CLASS,
  PRIMARY_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
  messageOf,
  type Feedback
} from './common'

export interface PersonasTabProps {
  personas: Persona[]
  onSave: (input: PersonaInput) => Promise<Persona>
  onDelete: (id: string) => Promise<void>
  onDuplicate: (id: string) => Promise<Persona>
}

interface FormState {
  id: string | null
  name: string
  description: string
  systemPrompt: string
  builtin: boolean
}

const EMPTY_FORM: FormState = {
  id: null,
  name: '',
  description: '',
  systemPrompt: '',
  builtin: false
}

function toForm(persona: Persona): FormState {
  return {
    id: persona.id,
    name: persona.name,
    description: persona.description,
    systemPrompt: persona.systemPrompt,
    builtin: persona.builtin
  }
}

export default function PersonasTab({
  personas,
  onSave,
  onDelete,
  onDuplicate
}: PersonasTabProps): JSX.Element {
  const [form, setForm] = useState<FormState>(EMPTY_FORM)
  const [feedback, setFeedback] = useState<Feedback | null>(null)

  const builtins = personas.filter((persona) => persona.builtin)
  const customs = personas.filter((persona) => !persona.builtin)

  function update<K extends keyof FormState>(key: K, value: FormState[K]): void {
    setForm((previous) => ({ ...previous, [key]: value }))
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    if (form.builtin) return
    setFeedback(null)

    const input: PersonaInput = {
      name: form.name.trim(),
      description: form.description.trim(),
      systemPrompt: form.systemPrompt.trim()
    }
    if (form.id) input.id = form.id

    try {
      const saved = await onSave(input)
      setForm(toForm(saved))
      setFeedback({ ok: true, message: '已保存' })
    } catch (error) {
      setFeedback({ ok: false, message: messageOf(error) })
    }
  }

  async function handleDuplicate(): Promise<void> {
    if (!form.id) return
    setFeedback(null)

    try {
      const created = await onDuplicate(form.id)
      setForm(toForm(created))
      setFeedback({ ok: true, message: '已复制为自定义人格' })
    } catch (error) {
      setFeedback({ ok: false, message: messageOf(error) })
    }
  }

  async function handleDelete(): Promise<void> {
    if (!form.id || form.builtin) return
    const name = form.name
    if (!window.confirm(`删除人格「${name}」？`)) return

    setFeedback(null)

    try {
      await onDelete(form.id)
      setForm(EMPTY_FORM)
    } catch (error) {
      setFeedback({ ok: false, message: messageOf(error) })
    }
  }

  return (
    <div className="flex min-h-0 flex-1">
      <aside className="w-[220px] shrink-0 overflow-y-auto border-r border-line p-3">
        <button
          type="button"
          onClick={() => {
            setForm(EMPTY_FORM)
            setFeedback(null)
          }}
          className={`${SECONDARY_BUTTON_CLASS} w-full`}
        >
          新增人格
        </button>

        <p className="mt-4 px-1 text-[11px] text-ink-tertiary">内置</p>
        <ul className="mt-1 space-y-1">
          {builtins.map((persona) => (
            <li key={persona.id}>
              <button
                type="button"
                aria-current={form.id === persona.id ? 'true' : undefined}
                onClick={() => {
                  setForm(toForm(persona))
                  setFeedback(null)
                }}
                className={`w-full truncate rounded-md px-2 py-1.5 text-left text-sm ${
                  form.id === persona.id
                    ? 'bg-accent-soft text-ink'
                    : 'text-ink-secondary hover:text-ink'
                }`}
              >
                {persona.name}
              </button>
            </li>
          ))}
        </ul>

        <p className="mt-4 px-1 text-[11px] text-ink-tertiary">我的</p>
        {customs.length === 0 ? (
          <p className="mt-1 px-1 text-xs text-ink-tertiary">还没有自定义人格</p>
        ) : (
          <ul className="mt-1 space-y-1">
            {customs.map((persona) => (
              <li key={persona.id}>
                <button
                  type="button"
                  aria-current={form.id === persona.id ? 'true' : undefined}
                  onClick={() => {
                    setForm(toForm(persona))
                    setFeedback(null)
                  }}
                  className={`w-full truncate rounded-md px-2 py-1.5 text-left text-sm ${
                    form.id === persona.id
                      ? 'bg-accent-soft text-ink'
                      : 'text-ink-secondary hover:text-ink'
                  }`}
                >
                  {persona.name}
                </button>
              </li>
            ))}
          </ul>
        )}
      </aside>

      <form
        aria-label="人格表单"
        onSubmit={handleSubmit}
        className="min-w-0 flex-1 overflow-y-auto p-5"
      >
        <div className="grid gap-4">
          <div>
            <label
              htmlFor="persona-name"
              className="mb-1 block text-xs text-ink-secondary"
            >
              名称
            </label>
            <input
              id="persona-name"
              aria-label="人格名称"
              readOnly={form.builtin}
              value={form.name}
              onChange={(event) => update('name', event.target.value)}
              className={FIELD_CLASS}
            />
          </div>

          <div>
            <label
              htmlFor="persona-description"
              className="mb-1 block text-xs text-ink-secondary"
            >
              描述
            </label>
            <input
              id="persona-description"
              aria-label="人格描述"
              readOnly={form.builtin}
              value={form.description}
              onChange={(event) => update('description', event.target.value)}
              placeholder="一句话说明这个人格"
              className={FIELD_CLASS}
            />
          </div>

          <div>
            <label
              htmlFor="persona-prompt"
              className="mb-1 block text-xs text-ink-secondary"
            >
              系统设定
            </label>
            <textarea
              id="persona-prompt"
              aria-label="系统设定"
              readOnly={form.builtin}
              value={form.systemPrompt}
              onChange={(event) => update('systemPrompt', event.target.value)}
              rows={10}
              className={FIELD_CLASS}
            />
          </div>
        </div>

        {feedback && (
          <p
            role="status"
            className={`mt-4 text-xs ${
              feedback.ok ? 'text-ink-secondary' : 'text-danger'
            }`}
          >
            {feedback.message}
          </p>
        )}

        <div className="mt-5 flex flex-wrap items-center gap-2">
          {form.builtin ? (
            <button
              type="button"
              onClick={() => void handleDuplicate()}
              className={PRIMARY_BUTTON_CLASS}
            >
              复制为自定义
            </button>
          ) : (
            <button type="submit" className={PRIMARY_BUTTON_CLASS}>
              保存人格
            </button>
          )}
          {form.id && !form.builtin && (
            <button
              type="button"
              onClick={() => void handleDelete()}
              className="rounded-md px-3 py-1.5 text-sm text-danger hover:bg-accent-soft"
            >
              删除人格
            </button>
          )}
        </div>
      </form>
    </div>
  )
}
```

**3.5** 新建 `src/renderer/src/components/settings/StickersTab.tsx`：

```tsx
export default function StickersTab(): JSX.Element {
  return (
    <p className="flex-1 p-5 text-sm text-ink-tertiary">
      表情包将在后续任务中实现。
    </p>
  )
}
```

**3.6** 把 `src/renderer/src/components/SettingsDialog.tsx` 整体替换为：

```tsx
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import type {
  ImageProfileInput,
  ImageProfileView,
  ModelProfileInput,
  ModelProfileView,
  Persona,
  PersonaInput
} from '@shared/types'
import ImageTab from './settings/ImageTab'
import ModelsTab from './settings/ModelsTab'
import PersonasTab from './settings/PersonasTab'
import StickersTab from './settings/StickersTab'

export interface SettingsDialogProps {
  profiles: ModelProfileView[]
  activeProfileId: string | null
  onSave: (input: ModelProfileInput) => Promise<ModelProfileView>
  onDelete: (id: string) => Promise<void>
  onSetDefault: (id: string) => Promise<void>
  onTestConnection: (
    input: ModelProfileInput
  ) => Promise<{ ok: boolean; message: string }>

  imageProfiles: ImageProfileView[]
  activeImageProfileId: string | null
  onSaveImageProfile: (input: ImageProfileInput) => Promise<ImageProfileView>
  onDeleteImageProfile: (id: string) => Promise<void>
  onSetDefaultImageProfile: (id: string) => Promise<void>
  onTestImageConnection: (
    input: ImageProfileInput
  ) => Promise<{ ok: boolean; message: string }>
  onListComfyCheckpoints: (
    input: ImageProfileInput
  ) => Promise<{ ok: boolean; checkpoints: string[]; message?: string }>

  personas: Persona[]
  onSavePersona: (input: PersonaInput) => Promise<Persona>
  onDeletePersona: (id: string) => Promise<void>
  onDuplicatePersona: (id: string) => Promise<Persona>

  onClose: () => void
}

type TabId = 'models' | 'image' | 'personas' | 'stickers'

const TABS: { id: TabId; label: string }[] = [
  { id: 'models', label: '对话模型' },
  { id: 'image', label: '生图服务' },
  { id: 'personas', label: '预设人格' },
  { id: 'stickers', label: '表情包' }
]

export default function SettingsDialog({
  profiles,
  activeProfileId,
  onSave,
  onDelete,
  onSetDefault,
  onTestConnection,
  imageProfiles,
  activeImageProfileId,
  onSaveImageProfile,
  onDeleteImageProfile,
  onSetDefaultImageProfile,
  onTestImageConnection,
  onListComfyCheckpoints,
  personas,
  onSavePersona,
  onDeletePersona,
  onDuplicatePersona,
  onClose
}: SettingsDialogProps): JSX.Element {
  const [activeTab, setActiveTab] = useState<TabId>('models')
  const dialogRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const first = dialogRef.current?.querySelector<HTMLElement>(
      'button, input, select, textarea'
    )
    first?.focus()
  }, [])

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key === 'Escape') {
      event.stopPropagation()
      onClose()
      return
    }
    if (event.key !== 'Tab') return

    const nodes = dialogRef.current?.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )
    if (!nodes || nodes.length === 0) return

    const list = Array.from(nodes)
    const first = list[0]
    const last = list[list.length - 1]

    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  }

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label="设置"
      onKeyDown={handleKeyDown}
      className="fixed inset-0 z-20 flex items-center justify-center bg-black/20"
    >
      <div className="flex h-[560px] w-[860px] flex-col rounded-lg border border-line bg-elevated shadow-lg">
        <header className="flex items-center justify-between border-b border-line px-5 py-3">
          <h2 className="serif text-lg">设置</h2>
          <button
            type="button"
            aria-label="关闭设置"
            onClick={onClose}
            className="rounded px-2 text-lg leading-none text-ink-secondary hover:text-ink"
          >
            ×
          </button>
        </header>

        <div
          role="tablist"
          aria-label="设置分类"
          className="flex gap-1 border-b border-line px-5 pt-2"
        >
          {TABS.map((tab) => (
            <button
              key={tab.id}
              role="tab"
              type="button"
              aria-selected={activeTab === tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`rounded-t-md px-3 py-1.5 text-sm ${
                activeTab === tab.id
                  ? 'border-b-2 border-accent text-ink'
                  : 'text-ink-secondary hover:text-ink'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {activeTab === 'models' && (
          <ModelsTab
            profiles={profiles}
            activeProfileId={activeProfileId}
            onSave={onSave}
            onDelete={onDelete}
            onSetDefault={onSetDefault}
            onTestConnection={onTestConnection}
          />
        )}

        {activeTab === 'image' && (
          <ImageTab
            profiles={imageProfiles}
            activeProfileId={activeImageProfileId}
            onSave={onSaveImageProfile}
            onDelete={onDeleteImageProfile}
            onSetDefault={onSetDefaultImageProfile}
            onTestConnection={onTestImageConnection}
            onListCheckpoints={onListComfyCheckpoints}
          />
        )}

        {activeTab === 'personas' && (
          <PersonasTab
            personas={personas}
            onSave={onSavePersona}
            onDelete={onDeletePersona}
            onDuplicate={onDuplicatePersona}
          />
        )}

        {activeTab === 'stickers' && <StickersTab />}
      </div>
    </div>
  )
}
```

**3.7** 修改 `src/renderer/src/stores/chatStore.ts`：类型导入加入 `Persona`、`PersonaInput`。

```ts
import type {
  AppConfigView,
  ChatMessage,
  Conversation,
  ConversationSummary,
  ImageProfileInput,
  ImageProfileView,
  ModelProfileInput,
  ModelProfileView,
  Persona,
  PersonaInput
} from '@shared/types'
```

在 `ChatState` 的 `listComfyCheckpoints` 类型声明之后新增：

```ts
  savePersona: (input: PersonaInput) => Promise<Persona>
  deletePersona: (id: string) => Promise<void>
  duplicatePersona: (id: string) => Promise<Persona>
```

在 `listComfyCheckpoints` 实现之后新增：

```ts
  savePersona: async (input) => {
    const persona = await window.api.savePersona(input)
    await get().reloadConfig()
    return persona
  },

  deletePersona: async (id) => {
    await window.api.deletePersona(id)
    await get().reloadConfig()
  },

  duplicatePersona: async (id) => {
    const persona = await window.api.duplicatePersona(id)
    await get().reloadConfig()
    return persona
  },
```

**3.8** 修改 `src/renderer/src/App.tsx`：把 `SettingsDialog` 的接线整体替换为：

```tsx
      {store.settingsOpen && (
        <SettingsDialog
          profiles={profiles}
          activeProfileId={store.activeProfile?.id ?? null}
          onSave={store.saveProfile}
          onDelete={store.deleteProfile}
          onSetDefault={store.setDefaultProfile}
          onTestConnection={store.testConnection}
          imageProfiles={store.config?.imageProfiles ?? []}
          activeImageProfileId={store.activeImageProfile?.id ?? null}
          onSaveImageProfile={store.saveImageProfile}
          onDeleteImageProfile={store.deleteImageProfile}
          onSetDefaultImageProfile={store.setActiveImageProfile}
          onTestImageConnection={store.testImageConnection}
          onListComfyCheckpoints={store.listComfyCheckpoints}
          personas={[...store.builtinPersonas, ...(store.config?.personas ?? [])]}
          onSavePersona={store.savePersona}
          onDeletePersona={store.deletePersona}
          onDuplicatePersona={store.duplicatePersona}
          onClose={store.closeSettings}
        />
      )}
```

- [ ] **Step 4: 运行确认通过**

Run: `npx vitest run tests/component/settings-dialog.test.tsx`

Expected: PASS，14 个用例通过。

Run: `npx vitest run tests/component`

Expected: PASS，既有组件测试与本任务用例全部通过。

Run: `npm run typecheck`

Expected: 无类型错误。

- [ ] **Step 5: 提交**

```powershell
git add src/renderer/src/components/SettingsDialog.tsx src/renderer/src/components/settings src/renderer/src/stores/chatStore.ts src/renderer/src/App.tsx tests/component/settings-dialog.test.tsx
git commit -m "refactor: split settings dialog into tab components"
```

---

### Task 8: 内置表情包素材与 StickerService

**Files:**

- Create: `scripts/generate-builtin-stickers.mjs`
- Create: `resources/stickers/builtin/*.png`（脚本生成，共 20 个）
- Create: `src/main/stickers/builtin.ts`
- Create: `src/main/stickers/service.ts`
- Modify: `src/main/storage/config.ts`
- Test: `tests/unit/stickers-service.test.ts`

- [ ] **Step 1: 写失败测试**

`tests/unit/stickers-service.test.ts`：

```ts
import { existsSync } from 'node:fs'
import { copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Sticker } from '../../src/shared/types'
import { STICKER_IMPORT_MAX_BYTES } from '../../src/shared/types'
import { BUILTIN_STICKERS } from '../../src/main/stickers/builtin'
import { StickerService } from '../../src/main/stickers/service'

const PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
)

class MemoryConfig {
  private stickers: Sticker[] = []

  getStickers(): Sticker[] {
    return this.stickers.map((sticker) => ({ ...sticker }))
  }

  async saveStickers(stickers: Sticker[]): Promise<void> {
    this.stickers = stickers.map((sticker) => ({ ...sticker }))
  }
}

let root: string
let userDir: string
let builtinDir: string
let sourceDir: string
let config: MemoryConfig
let service: StickerService

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'ai-chat-stickers-'))
  userDir = join(root, 'stickers')
  builtinDir = join(root, 'builtin')
  sourceDir = join(root, 'source')
  await mkdir(userDir, { recursive: true })
  await mkdir(builtinDir, { recursive: true })
  await mkdir(sourceDir, { recursive: true })
  config = new MemoryConfig()
  service = new StickerService(userDir, builtinDir, config)
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

async function writeSource(name: string, bytes: Buffer = PNG_BYTES): Promise<string> {
  const file = join(sourceDir, name)
  await writeFile(file, bytes)
  return file
}

async function importOne(name: string): Promise<Sticker> {
  const result = await service.import([await writeSource(name)])
  expect(result.errors).toEqual([])
  return result.imported[0]
}

describe('StickerService', () => {
  it('列出全部内置表情包', () => {
    const stickers = service.list()
    expect(stickers).toHaveLength(BUILTIN_STICKERS.length)
    expect(stickers.every((sticker) => sticker.source === 'builtin')).toBe(true)
  })

  it('导入图片并复制到用户目录', async () => {
    const result = await service.import([await writeSource('开心.png')])

    expect(result.errors).toEqual([])
    expect(result.imported).toHaveLength(1)
    const sticker = result.imported[0]
    expect(sticker.name).toBe('开心')
    expect(sticker.source).toBe('user')
    const target = join(userDir, sticker.file)
    expect(existsSync(target)).toBe(true)
    expect((await readFile(target)).equals(PNG_BYTES)).toBe(true)
    expect(config.getStickers()).toEqual([sticker])
  })

  it('同名或与内置重名时自动追加序号', async () => {
    const first = join(sourceDir, 'one')
    const second = join(sourceDir, 'two')
    await mkdir(first)
    await mkdir(second)
    await copyFile(await writeSource('开心.png'), join(first, '开心.png'))
    await copyFile(join(first, '开心.png'), join(second, '开心.png'))

    const result = await service.import([
      join(first, '开心.png'),
      join(second, '开心.png'),
      await writeSource('微笑.png')
    ])

    expect(result.errors).toEqual([])
    expect(result.imported.map((sticker) => sticker.name)).toEqual([
      '开心',
      '开心2',
      '微笑2'
    ])
  })

  it('把过长的文件名截断到 12 个字符', async () => {
    const sticker = await importOne('这是一个非常非常长的表情包名字.png')
    expect(Array.from(sticker.name)).toHaveLength(12)
  })

  it('拒绝超过 5MB 的文件', async () => {
    const file = await writeSource(
      'big.png',
      Buffer.alloc(STICKER_IMPORT_MAX_BYTES + 1)
    )
    const result = await service.import([file])

    expect(result.imported).toEqual([])
    expect(result.errors).toEqual([
      { file: 'big.png', message: '文件超过 5MB 限制' }
    ])
    expect(config.getStickers()).toEqual([])
  })

  it('拒绝不支持的扩展名', async () => {
    const result = await service.import([await writeSource('a.bmp')])

    expect(result.imported).toEqual([])
    expect(result.errors[0].message).toContain('仅支持')
  })

  it('缺失文件时记录错误并继续处理其余文件', async () => {
    const ok = await writeSource('ok.png')
    const result = await service.import([join(sourceDir, 'missing.png'), ok])

    expect(result.imported.map((sticker) => sticker.name)).toEqual(['ok'])
    expect(result.errors).toEqual([
      { file: 'missing.png', message: '文件不存在' }
    ])
  })

  it('重命名用户表情包', async () => {
    const sticker = await importOne('开心.png')
    const updated = await service.rename(sticker.id, ' 快乐 ')

    expect(updated.name).toBe('快乐')
    expect(config.getStickers()[0].name).toBe('快乐')
    expect(service.resolve(sticker.id)?.name).toBe('快乐')
  })

  it('重命名时校验长度与非法字符', async () => {
    const sticker = await importOne('开心.png')

    await expect(service.rename(sticker.id, '')).rejects.toThrow('1–12')
    await expect(service.rename(sticker.id, '一二三四五六七八九十一二三')).rejects.toThrow(
      '1–12'
    )
    await expect(service.rename(sticker.id, 'a[b]')).rejects.toThrow('不能包含')
    await expect(service.rename(sticker.id, 'a\nb')).rejects.toThrow('不能包含')
  })

  it('重命名时不能与内置或其他表情重名', async () => {
    const first = await importOne('开心.png')
    const second = await importOne('快乐.png')

    await expect(service.rename(second.id, '微笑')).rejects.toThrow('已存在')
    await expect(service.rename(second.id, '开心')).rejects.toThrow('已存在')
    await expect(service.rename(first.id, '开心')).resolves.toMatchObject({
      name: '开心'
    })
  })

  it('删除用户表情包时同时删除文件', async () => {
    const sticker = await importOne('开心.png')

    await service.delete(sticker.id)

    expect(config.getStickers()).toEqual([])
    expect(existsSync(join(userDir, sticker.file))).toBe(false)
    expect(service.resolve(sticker.id)).toBeNull()
  })

  it('拒绝删除内置表情包', async () => {
    await expect(service.delete('builtin:smile')).rejects.toThrow('内置')
    expect(service.list()).toHaveLength(BUILTIN_STICKERS.length)
  })

  it('resolveFile 返回内置与用户文件的绝对路径', async () => {
    const builtin = BUILTIN_STICKERS[0]
    expect(service.resolveFile(builtin)).toBe(join(builtinDir, builtin.file))

    const sticker = await importOne('开心.png')
    expect(service.resolveFile(sticker)).toBe(join(userDir, sticker.file))
  })

  it('内置素材文件随仓库提供且大小合理', async () => {
    for (const sticker of BUILTIN_STICKERS) {
      const info = await stat(join('resources', 'stickers', 'builtin', sticker.file))
      expect(info.size).toBeGreaterThan(100)
    }
  })
})
```

- [ ] **Step 2: 运行确认失败**

Run: `npx vitest run tests/unit/stickers-service.test.ts`

Expected: FAIL，提示找不到 `src/main/stickers/service`。

- [ ] **Step 3: 实现**

`scripts/generate-builtin-stickers.mjs`：

```js
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateSync } from 'node:zlib'

const SIZE = 128
const INK = [70, 55, 40]
const FACE = [255, 211, 107]
const FACE_EDGE = [232, 179, 60]
const PINK = [245, 152, 152]
const WHITE = [255, 255, 255]
const BLUE = [120, 190, 235]
const RED = [226, 92, 92]
const GREEN = [96, 172, 112]
const SAND = [196, 176, 138]

const here = dirname(fileURLToPath(import.meta.url))
const outDir = join(here, '..', 'resources', 'stickers', 'builtin')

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

function blend(canvas, x, y, color, alpha) {
  if (x < 0 || y < 0 || x >= canvas.size || y >= canvas.size) return
  const index = (y * canvas.size + x) * 4
  const sourceAlpha = alpha / 255
  if (sourceAlpha <= 0) return
  const targetAlpha = canvas.data[index + 3] / 255
  const outAlpha = sourceAlpha + targetAlpha * (1 - sourceAlpha)
  if (outAlpha <= 0) return
  for (let channel = 0; channel < 3; channel += 1) {
    const source = color[channel]
    const target = canvas.data[index + channel]
    canvas.data[index + channel] = Math.round(
      (source * sourceAlpha + target * targetAlpha * (1 - sourceAlpha)) / outAlpha
    )
  }
  canvas.data[index + 3] = Math.round(outAlpha * 255)
}

function fillCircle(canvas, cx, cy, radius, color, alpha = 255) {
  const minX = Math.max(0, Math.floor(cx - radius))
  const maxX = Math.min(canvas.size - 1, Math.ceil(cx + radius))
  const minY = Math.max(0, Math.floor(cy - radius))
  const maxY = Math.min(canvas.size - 1, Math.ceil(cy + radius))
  for (let y = minY; y <= maxY; y += 1) {
    for (let x = minX; x <= maxX; x += 1) {
      const dx = x + 0.5 - cx
      const dy = y + 0.5 - cy
      if (dx * dx + dy * dy <= radius * radius) blend(canvas, x, y, color, alpha)
    }
  }
}

function fillEllipse(canvas, cx, cy, rx, ry, color, alpha = 255) {
  const minX = Math.max(0, Math.floor(cx - rx))
  const maxX = Math.min(canvas.size - 1, Math.ceil(cx + rx))
  const minY = Math.max(0, Math.floor(cy - ry))
  const maxY = Math.min(canvas.size - 1, Math.ceil(cy + ry))
  for (let y = minY; y <= maxY; y += 1) {
    for (let x = minX; x <= maxX; x += 1) {
      const dx = (x + 0.5 - cx) / rx
      const dy = (y + 0.5 - cy) / ry
      if (dx * dx + dy * dy <= 1) blend(canvas, x, y, color, alpha)
    }
  }
}

function line(canvas, x0, y0, x1, y1, thickness, color) {
  const distance = Math.hypot(x1 - x0, y1 - y0)
  const steps = Math.max(1, Math.ceil(distance))
  for (let step = 0; step <= steps; step += 1) {
    const ratio = step / steps
    fillCircle(
      canvas,
      x0 + (x1 - x0) * ratio,
      y0 + (y1 - y0) * ratio,
      thickness / 2,
      color
    )
  }
}

function arc(canvas, cx, cy, radius, start, end, thickness, color) {
  const steps = Math.max(12, Math.ceil(Math.abs(end - start) * radius))
  for (let step = 0; step <= steps; step += 1) {
    const angle = start + ((end - start) * step) / steps
    fillCircle(
      canvas,
      cx + Math.cos(angle) * radius,
      cy + Math.sin(angle) * radius,
      thickness / 2,
      color
    )
  }
}

function fillTriangle(canvas, ax, ay, bx, by, cx, cy, color) {
  const minX = Math.max(0, Math.floor(Math.min(ax, bx, cx)))
  const maxX = Math.min(canvas.size - 1, Math.ceil(Math.max(ax, bx, cx)))
  const minY = Math.max(0, Math.floor(Math.min(ay, by, cy)))
  const maxY = Math.min(canvas.size - 1, Math.ceil(Math.max(ay, by, cy)))
  const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
  if (area === 0) return
  for (let y = minY; y <= maxY; y += 1) {
    for (let x = minX; x <= maxX; x += 1) {
      const px = x + 0.5
      const py = y + 0.5
      const w0 = ((bx - px) * (cy - py) - (by - py) * (cx - px)) / area
      const w1 = ((cx - px) * (ay - py) - (cy - py) * (ax - px)) / area
      const w2 = 1 - w0 - w1
      if (w0 >= 0 && w1 >= 0 && w2 >= 0) blend(canvas, x, y, color, 255)
    }
  }
}

function drawFace(canvas) {
  fillCircle(canvas, 64, 64, 62, FACE_EDGE)
  fillCircle(canvas, 64, 64, 58, FACE)
}

function drawEyes(canvas, type) {
  const left = 45
  const right = 83
  const y = 56

  switch (type) {
    case 'dot':
      for (const x of [left, right]) {
        fillCircle(canvas, x, y, 6, INK)
        fillCircle(canvas, x - 2, y - 2, 2, WHITE)
      }
      break
    case 'happy':
      for (const x of [left, right]) {
        arc(canvas, x, y + 5, 10, Math.PI * 1.12, Math.PI * 1.88, 5, INK)
      }
      break
    case 'closed':
      for (const x of [left, right]) line(canvas, x - 9, y, x + 9, y, 5, INK)
      break
    case 'wink':
      arc(canvas, left, y + 5, 10, Math.PI * 1.12, Math.PI * 1.88, 5, INK)
      line(canvas, right - 9, y, right + 9, y, 5, INK)
      break
    case 'surprised':
      for (const x of [left, right]) {
        fillCircle(canvas, x, y, 10, WHITE)
        fillCircle(canvas, x, y + 1, 5, INK)
      }
      break
    case 'sad':
      for (const x of [left, right]) fillCircle(canvas, x, y + 2, 5, INK)
      line(canvas, left - 10, y - 8, left + 8, y - 14, 4, INK)
      line(canvas, right + 10, y - 8, right - 8, y - 14, 4, INK)
      break
    case 'angry':
      for (const x of [left, right]) fillCircle(canvas, x, y + 2, 5, INK)
      line(canvas, left - 10, y - 14, left + 8, y - 8, 4, INK)
      line(canvas, right + 10, y - 14, right - 8, y - 8, 4, INK)
      break
    case 'cool':
      fillEllipse(canvas, left, y, 14, 10, INK)
      fillEllipse(canvas, right, y, 14, 10, INK)
      line(canvas, left + 12, y - 1, right - 12, y - 1, 4, INK)
      line(canvas, left - 14, y - 2, left - 22, y - 6, 3, INK)
      line(canvas, right + 14, y - 2, right + 22, y - 6, 3, INK)
      fillCircle(canvas, left - 5, y - 3, 2, WHITE)
      fillCircle(canvas, right - 5, y - 3, 2, WHITE)
      break
    case 'star':
      for (const x of [left, right]) {
        line(canvas, x - 9, y, x + 9, y, 4, INK)
        line(canvas, x, y - 9, x, y + 9, 4, INK)
        line(canvas, x - 5, y - 5, x + 5, y + 5, 3, INK)
        line(canvas, x + 5, y - 5, x - 5, y + 5, 3, INK)
      }
      break
    case 'half':
      for (const x of [left, right]) {
        fillCircle(canvas, x, y + 1, 6, INK)
        line(canvas, x - 9, y - 4, x + 9, y - 4, 5, INK)
      }
      break
    default:
      break
  }
}

function drawMouth(canvas, type) {
  switch (type) {
    case 'smile':
      arc(canvas, 64, 76, 20, Math.PI * 0.18, Math.PI * 0.82, 5, INK)
      break
    case 'grin':
      fillEllipse(canvas, 64, 86, 24, 16, INK)
      fillEllipse(canvas, 64, 78, 26, 12, FACE)
      fillEllipse(canvas, 64, 96, 10, 5, PINK)
      break
    case 'open':
      fillEllipse(canvas, 64, 88, 10, 13, INK)
      fillEllipse(canvas, 64, 96, 6, 4, PINK)
      break
    case 'frown':
      arc(canvas, 64, 100, 18, Math.PI * 1.18, Math.PI * 1.82, 5, INK)
      break
    case 'flat':
      line(canvas, 52, 90, 76, 90, 5, INK)
      break
    case 'small':
      fillCircle(canvas, 64, 90, 5, INK)
      break
    case 'smirk':
      arc(canvas, 58, 82, 18, Math.PI * 0.1, Math.PI * 0.55, 5, INK)
      line(canvas, 74, 88, 80, 85, 4, INK)
      break
    case 'wavy':
      arc(canvas, 54, 88, 9, Math.PI * 0.15, Math.PI * 0.85, 4, INK)
      arc(canvas, 72, 88, 9, Math.PI * 1.15, Math.PI * 1.85, 4, INK)
      break
    default:
      break
  }
}

function drawBlush(canvas) {
  fillEllipse(canvas, 32, 76, 10, 6, PINK, 140)
  fillEllipse(canvas, 96, 76, 10, 6, PINK, 140)
}

function drawSparkle(canvas) {
  for (const [x, y, size] of [
    [20, 24, 7],
    [108, 30, 5]
  ]) {
    line(canvas, x - size, y, x + size, y, 3, WHITE)
    line(canvas, x, y - size, x, y + size, 3, WHITE)
    line(canvas, x - size * 0.6, y - size * 0.6, x + size * 0.6, y + size * 0.6, 2, WHITE)
    line(canvas, x + size * 0.6, y - size * 0.6, x - size * 0.6, y + size * 0.6, 2, WHITE)
  }
}

function drawTear(canvas) {
  fillEllipse(canvas, 88, 74, 4, 7, BLUE)
  fillEllipse(canvas, 88, 67, 2.5, 3, BLUE)
}

function drawSweat(canvas) {
  fillEllipse(canvas, 100, 42, 5, 8, BLUE)
  fillTriangle(canvas, 95, 38, 105, 38, 100, 28, BLUE)
}

function drawZzz(canvas) {
  for (const [x, y, size] of [
    [92, 30, 10],
    [104, 18, 7],
    [112, 9, 5]
  ]) {
    line(canvas, x, y, x + size, y, 3, INK)
    line(canvas, x + size, y, x, y + size, 3, INK)
    line(canvas, x, y + size, x + size, y + size, 3, INK)
  }
}

function drawAnger(canvas) {
  line(canvas, 14, 14, 30, 30, 4, RED)
  line(canvas, 30, 14, 14, 30, 4, RED)
}

function drawQuestion(canvas) {
  arc(canvas, 100, 34, 9, Math.PI * 1.05, Math.PI * 2.35, 4, INK)
  line(canvas, 105, 42, 105, 48, 4, INK)
  fillCircle(canvas, 105, 55, 2.5, INK)
}

function drawCheck(canvas) {
  line(canvas, 96, 30, 103, 38, 5, GREEN)
  line(canvas, 103, 38, 117, 17, 5, GREEN)
}

function drawHeart(canvas) {
  fillCircle(canvas, 99, 26, 6, RED)
  fillCircle(canvas, 110, 26, 6, RED)
  fillTriangle(canvas, 93, 28, 116, 28, 104, 43, RED)
}

function drawDots(canvas) {
  fillCircle(canvas, 94, 26, 4, SAND)
  fillCircle(canvas, 104, 20, 3.5, SAND)
  fillCircle(canvas, 112, 14, 3, SAND)
}

function drawConfetti(canvas) {
  const colors = [RED, BLUE, GREEN, [240, 170, 90]]
  const dots = [
    [18, 20],
    [28, 34],
    [104, 20],
    [114, 34],
    [16, 44],
    [112, 48]
  ]
  dots.forEach(([x, y], index) => {
    fillCircle(canvas, x, y, 3, colors[index % colors.length])
  })
}

const MARKS = {
  sparkle: drawSparkle,
  tear: drawTear,
  sweat: drawSweat,
  zzz: drawZzz,
  anger: drawAnger,
  question: drawQuestion,
  check: drawCheck,
  heart: drawHeart,
  dots: drawDots,
  confetti: drawConfetti
}

const STICKERS = [
  { file: 'smile.png', eyes: 'dot', mouth: 'smile' },
  { file: 'laugh.png', eyes: 'happy', mouth: 'grin', blush: true },
  { file: 'wink.png', eyes: 'wink', mouth: 'smile' },
  { file: 'question.png', eyes: 'dot', mouth: 'flat', mark: 'question' },
  { file: 'speechless.png', eyes: 'closed', mouth: 'flat', mark: 'sweat' },
  { file: 'cheer.png', eyes: 'happy', mouth: 'grin', mark: 'sparkle' },
  { file: 'night.png', eyes: 'closed', mouth: 'small', mark: 'zzz' },
  { file: 'angry.png', eyes: 'angry', mouth: 'frown', mark: 'anger' },
  { file: 'cry.png', eyes: 'sad', mouth: 'frown', mark: 'tear' },
  { file: 'shy.png', eyes: 'happy', mouth: 'small', blush: true },
  { file: 'cool.png', eyes: 'cool', mouth: 'smirk' },
  { file: 'think.png', eyes: 'dot', mouth: 'flat', mark: 'dots' },
  { file: 'yes.png', eyes: 'happy', mouth: 'smile', mark: 'check' },
  { file: 'love.png', eyes: 'happy', mouth: 'smile', mark: 'heart' },
  { file: 'surprised.png', eyes: 'surprised', mouth: 'open' },
  { file: 'sad.png', eyes: 'sad', mouth: 'wavy' },
  { file: 'smirk.png', eyes: 'dot', mouth: 'smirk' },
  { file: 'excited.png', eyes: 'star', mouth: 'grin', mark: 'sparkle' },
  { file: 'sleepy.png', eyes: 'half', mouth: 'small' },
  { file: 'celebrate.png', eyes: 'happy', mouth: 'grin', mark: 'confetti' }
]

mkdirSync(outDir, { recursive: true })

for (const spec of STICKERS) {
  const canvas = createCanvas(SIZE)
  drawFace(canvas)
  drawEyes(canvas, spec.eyes)
  drawMouth(canvas, spec.mouth)
  if (spec.blush) drawBlush(canvas)
  if (spec.mark) MARKS[spec.mark](canvas)
  writeFileSync(join(outDir, spec.file), encodePng(SIZE, SIZE, canvas.data))
}

console.log(`generated ${STICKERS.length} stickers in ${outDir}`)
```

运行脚本生成素材：

```powershell
node scripts/generate-builtin-stickers.mjs
```

Expected: 输出 `generated 20 stickers in ...`，且 `resources/stickers/builtin` 下出现 20 个 PNG。

`src/main/stickers/builtin.ts`：

```ts
import type { Sticker } from '../../shared/types'

export const BUILTIN_STICKERS: Sticker[] = [
  { id: 'builtin:smile', name: '微笑', source: 'builtin', file: 'smile.png' },
  { id: 'builtin:laugh', name: '大笑', source: 'builtin', file: 'laugh.png' },
  { id: 'builtin:wink', name: '眨眼', source: 'builtin', file: 'wink.png' },
  { id: 'builtin:question', name: '疑问', source: 'builtin', file: 'question.png' },
  {
    id: 'builtin:speechless',
    name: '无语',
    source: 'builtin',
    file: 'speechless.png'
  },
  { id: 'builtin:cheer', name: '加油', source: 'builtin', file: 'cheer.png' },
  { id: 'builtin:night', name: '晚安', source: 'builtin', file: 'night.png' },
  { id: 'builtin:angry', name: '生气', source: 'builtin', file: 'angry.png' },
  { id: 'builtin:cry', name: '哭泣', source: 'builtin', file: 'cry.png' },
  { id: 'builtin:shy', name: '害羞', source: 'builtin', file: 'shy.png' },
  { id: 'builtin:cool', name: '酷', source: 'builtin', file: 'cool.png' },
  { id: 'builtin:think', name: '思考', source: 'builtin', file: 'think.png' },
  { id: 'builtin:yes', name: '好的', source: 'builtin', file: 'yes.png' },
  { id: 'builtin:love', name: '喜欢', source: 'builtin', file: 'love.png' },
  {
    id: 'builtin:surprised',
    name: '惊讶',
    source: 'builtin',
    file: 'surprised.png'
  },
  { id: 'builtin:sad', name: '委屈', source: 'builtin', file: 'sad.png' },
  { id: 'builtin:smirk', name: '坏笑', source: 'builtin', file: 'smirk.png' },
  {
    id: 'builtin:excited',
    name: '期待',
    source: 'builtin',
    file: 'excited.png'
  },
  {
    id: 'builtin:sleepy',
    name: '犯困',
    source: 'builtin',
    file: 'sleepy.png'
  },
  {
    id: 'builtin:celebrate',
    name: '庆祝',
    source: 'builtin',
    file: 'celebrate.png'
  }
]
```

在 `src/main/storage/config.ts` 的 `setSidebarCollapsed` 方法之后追加：

```ts
  getStickers(): Sticker[] {
    return this.config.stickers.map((sticker) => ({ ...sticker }))
  }

  async saveStickers(stickers: Sticker[]): Promise<void> {
    this.config.stickers = stickers.map((sticker) => ({ ...sticker }))
    await this.persist()
  }
```

并在该文件顶部的类型导入中加入 `Sticker`：

```ts
import type {
  AppConfig,
  AppConfigView,
  ChatProfileSecret,
  ImageProfile,
  ImageProfileView,
  ModelProfile,
  ModelProfileInput,
  ModelProfileView,
  Sticker
} from '../../shared/types'
```

`src/main/stickers/service.ts`：

```ts
import { randomUUID } from 'node:crypto'
import { copyFile, rename, rm, stat } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import type { Sticker, StickerImportResult } from '../../shared/types'
import {
  STICKER_IMPORT_MAX_BYTES,
  STICKER_NAME_MAX
} from '../../shared/types'
import { KeyedQueue, ensureDir } from '../storage/fs'
import { BUILTIN_STICKERS } from './builtin'

const ALLOWED_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp'])
const INVALID_NAME = /[[\]\r\n]/

export interface StickerConfig {
  getStickers(): Sticker[]
  saveStickers(stickers: Sticker[]): Promise<void>
}

export class StickerService {
  private readonly queue = new KeyedQueue()

  constructor(
    private readonly userDir: string,
    private readonly builtinDir: string,
    private readonly config: StickerConfig
  ) {}

  list(): Sticker[] {
    return [...BUILTIN_STICKERS, ...this.config.getStickers()]
  }

  resolve(id: string): Sticker | null {
    return this.list().find((sticker) => sticker.id === id) ?? null
  }

  resolveFile(sticker: Sticker): string {
    return sticker.source === 'builtin'
      ? join(this.builtinDir, sticker.file)
      : join(this.userDir, sticker.file)
  }

  async import(files: string[]): Promise<StickerImportResult> {
    await ensureDir(this.userDir)
    const imported: Sticker[] = []
    const errors: { file: string; message: string }[] = []

    for (const file of files) {
      const label = basename(file)
      try {
        const extension = extname(file).toLowerCase()
        if (!ALLOWED_EXTENSIONS.has(extension)) {
          throw new Error('仅支持 PNG、JPG、GIF、WebP 格式')
        }
        const info = await stat(file)
        if (!info.isFile()) throw new Error('不是有效的文件')
        if (info.size > STICKER_IMPORT_MAX_BYTES) {
          throw new Error('文件超过 5MB 限制')
        }

        const stored = `${randomUUID()}${extension}`
        const tmp = join(this.userDir, `${stored}.tmp`)
        await copyFile(file, tmp)
        await rename(tmp, join(this.userDir, stored))

        const sticker: Sticker = {
          id: randomUUID(),
          name: this.uniqueName(this.deriveName(label)),
          source: 'user',
          file: stored
        }
        await this.config.saveStickers([...this.config.getStickers(), sticker])
        imported.push(sticker)
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code
        const message =
          code === 'ENOENT'
            ? '文件不存在'
            : error instanceof Error
              ? error.message
              : '导入失败'
        errors.push({ file: label, message })
      }
    }

    return { imported, errors }
  }

  async rename(id: string, rawName: string): Promise<Sticker> {
    return this.queue.run('stickers', async () => {
      const sticker = this.requireUserSticker(id)
      const name = rawName.trim()
      if (Array.from(name).length < 1 || Array.from(name).length > STICKER_NAME_MAX) {
        throw new Error('表情包名称需为 1–12 个字符')
      }
      if (INVALID_NAME.test(name)) {
        throw new Error('表情包名称不能包含 [ ] 或换行')
      }
      if (this.nameTaken(name, id)) {
        throw new Error('名称已存在')
      }

      const stickers = this.config
        .getStickers()
        .map((item) => (item.id === id ? { ...item, name } : item))
      await this.config.saveStickers(stickers)
      return { ...sticker, name }
    })
  }

  async delete(id: string): Promise<void> {
    await this.queue.run('stickers', async () => {
      const sticker = this.requireUserSticker(id)
      await this.config.saveStickers(
        this.config.getStickers().filter((item) => item.id !== id)
      )
      await rm(this.resolveFile(sticker), { force: true })
    })
  }

  private requireUserSticker(id: string): Sticker {
    if (BUILTIN_STICKERS.some((sticker) => sticker.id === id)) {
      throw new Error('内置表情包不能修改或删除')
    }
    const sticker = this.config.getStickers().find((item) => item.id === id)
    if (!sticker) throw new Error('表情包不存在')
    return sticker
  }

  private deriveName(fileName: string): string {
    const extension = extname(fileName)
    const base = fileName.slice(0, fileName.length - extension.length)
    const cleaned = base
      .replace(/[[\]\r\n]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
    return this.truncate(cleaned || '表情')
  }

  private uniqueName(base: string): string {
    const taken = new Set(
      this.list().map((sticker) => sticker.name.toLowerCase())
    )
    if (!taken.has(base.toLowerCase())) return base

    for (let index = 2; index < 1000; index += 1) {
      const suffix = String(index)
      const head = this.truncate(base, STICKER_NAME_MAX - suffix.length)
      const candidate = `${head}${suffix}`
      if (!taken.has(candidate.toLowerCase())) return candidate
    }

    return `${this.truncate(base, STICKER_NAME_MAX - 4)}${Date.now() % 10000}`
  }

  private nameTaken(name: string, exceptId: string): boolean {
    return this.list().some(
      (sticker) =>
        sticker.id !== exceptId &&
        sticker.name.toLowerCase() === name.toLowerCase()
    )
  }

  private truncate(value: string, limit = STICKER_NAME_MAX): string {
    return Array.from(value).slice(0, limit).join('')
  }
}
```

- [ ] **Step 4: 运行确认通过**

Run: `npx vitest run tests/unit/stickers-service.test.ts`

Expected: PASS，14 个用例通过。

Run: `npm run typecheck`

Expected: 无类型错误。

- [ ] **Step 5: 提交**

```powershell
git add scripts/generate-builtin-stickers.mjs resources/stickers/builtin src/main/stickers src/main/storage/config.ts tests/unit/stickers-service.test.ts
git commit -m "feat: add builtin stickers and sticker service"
```

---

### Task 9: 表情包 IPC、media 路由与设置表情包页

**Files:**
- Create: `src/renderer/src/lib/stickerUrl.ts`
- Create: `src/renderer/src/components/settings/StickersTab.tsx`（替换 Task 7 的占位实现）
- Modify: `src/main/media.ts`
- Modify: `src/main/index.ts`
- Modify: `src/main/ipc.ts`
- Modify: `src/preload/index.ts`
- Modify: `src/shared/types.ts`
- Modify: `src/renderer/src/stores/chatStore.ts`
- Modify: `src/renderer/src/components/SettingsDialog.tsx`
- Modify: `src/renderer/src/App.tsx`
- Test: `tests/unit/media.test.ts`（整体替换）
- Test: `tests/component/stickers-tab.test.tsx`
- Test: `tests/component/settings-dialog.test.tsx`（补充 props 与一个用例）

**说明：** Plan A 的 `media://` 只有 `images` 与 `stickers` 两个 root，且用户表情包与内置表情包无法区分。本任务把协议扩展为 `images` / `stickers/user` / `stickers/builtin` 三根目录，并打通 `StickerService` 的 IPC、preload、渲染层状态与设置页管理界面。Task 10 与 Task 11 会复用本任务创建的 `stickerUrl()`。

- [ ] **Step 1: 写失败测试**

整体替换 `tests/unit/media.test.ts`：

```ts
import { describe, expect, it } from 'vitest'
import { join, resolve } from 'node:path'
import { resolveMediaPath } from '../../src/main/media'

const dataDir = resolve('C:/data/ai-chat')
const roots = {
  images: join(dataDir, 'images'),
  stickers: join(dataDir, 'stickers'),
  builtinStickers: resolve('C:/app/resources/stickers/builtin')
}

describe('resolveMediaPath', () => {
  it('解析 images 下的图片', () => {
    expect(resolveMediaPath('media://images/conv-1/a.png', roots)).toBe(
      join(roots.images, 'conv-1', 'a.png')
    )
  })

  it('解析用户表情包', () => {
    expect(resolveMediaPath('media://stickers/user/s1.png', roots)).toBe(
      join(roots.stickers, 's1.png')
    )
  })

  it('解析内置表情包', () => {
    expect(resolveMediaPath('media://stickers/builtin/smile.png', roots)).toBe(
      join(roots.builtinStickers, 'smile.png')
    )
  })

  it('拒绝未知 host', () => {
    expect(resolveMediaPath('media://config/config.json', roots)).toBeNull()
  })

  it('拒绝未知的表情包分组', () => {
    expect(resolveMediaPath('media://stickers/other/a.png', roots)).toBeNull()
  })

  it('拒绝缺少分组或文件名的表情包路径', () => {
    expect(resolveMediaPath('media://stickers/', roots)).toBeNull()
    expect(resolveMediaPath('media://stickers/builtin', roots)).toBeNull()
    expect(resolveMediaPath('media://stickers/builtin/', roots)).toBeNull()
  })

  it('拒绝表情包路径中的编码穿越', () => {
    expect(
      resolveMediaPath('media://stickers/builtin/%2e%2e/%2e%2e/config.json', roots)
    ).toBeNull()
    expect(
      resolveMediaPath('media://stickers/user/%2e%2e/%2e%2e/config.json', roots)
    ).toBeNull()
  })

  it('拒绝非 media 协议', () => {
    expect(resolveMediaPath('file:///C:/data/a.png', roots)).toBeNull()
  })

  it('拒绝编码后的路径穿越', () => {
    expect(
      resolveMediaPath('media://images/%2e%2e/%2e%2e/config.json', roots)
    ).toBeNull()
  })

  it('拒绝反斜杠与控制字符', () => {
    expect(resolveMediaPath('media://images/a%5Cb.png', roots)).toBeNull()
    expect(resolveMediaPath('media://images/a%00.png', roots)).toBeNull()
  })

  it('拒绝空路径段', () => {
    expect(resolveMediaPath('media://images//a.png', roots)).toBeNull()
    expect(resolveMediaPath('media://images/', roots)).toBeNull()
  })

  it('拒绝非法 URL 与非法转义', () => {
    expect(resolveMediaPath('not a url', roots)).toBeNull()
    expect(resolveMediaPath('media://images/%E0%A4%A.png', roots)).toBeNull()
  })
})
```

新建 `tests/component/stickers-tab.test.tsx`：

```tsx
// @vitest-environment jsdom
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import StickersTab from '@renderer/components/settings/StickersTab'
import type { Sticker, StickerImportResult } from '@shared/types'

const stickers: Sticker[] = [
  { id: 'builtin:smile', name: '微笑', source: 'builtin', file: 'smile.png' },
  { id: 'builtin:laugh', name: '大笑', source: 'builtin', file: 'laugh.png' },
  { id: 'user-1', name: '开心', source: 'user', file: 'happy.png' }
]

const EMPTY: StickerImportResult = { imported: [], errors: [] }

function setup(overrides: Partial<React.ComponentProps<typeof StickersTab>> = {}) {
  const props = {
    stickers,
    onImport: vi.fn().mockResolvedValue(EMPTY),
    onRename: vi.fn().mockResolvedValue({ ...stickers[2], name: '开心2' }),
    onDelete: vi.fn().mockResolvedValue(undefined),
    ...overrides
  }
  render(<StickersTab {...props} />)
  return props
}

describe('StickersTab', () => {
  it('按内置与我的分组展示表情包', () => {
    setup()

    expect(screen.getByText('内置表情')).not.toBeNull()
    expect(screen.getByText('我的表情')).not.toBeNull()
    expect(screen.getAllByRole('img')).toHaveLength(3)
  })

  it('用 media 协议加载内置与用户表情包', () => {
    setup()

    expect(screen.getByAltText('微笑').getAttribute('src')).toBe(
      'media://stickers/builtin/smile.png'
    )
    expect(screen.getByAltText('开心').getAttribute('src')).toBe(
      'media://stickers/user/happy.png'
    )
  })

  it('内置表情包不显示改名与删除', () => {
    setup()

    expect(screen.queryByLabelText('改名 微笑')).toBeNull()
    expect(screen.queryByLabelText('删除 微笑')).toBeNull()
    expect(screen.getByLabelText('改名 开心')).not.toBeNull()
  })

  it('导入成功后显示数量', async () => {
    const user = userEvent.setup()
    const props = setup({
      onImport: vi.fn().mockResolvedValue({
        imported: [{ id: 'user-2', name: '新表情', source: 'user', file: 'new.png' }],
        errors: []
      })
    })

    await user.click(screen.getByRole('button', { name: '导入表情包' }))

    await waitFor(() => {
      expect(screen.getByText('已导入 1 个表情包')).not.toBeNull()
    })
    expect(props.onImport).toHaveBeenCalledTimes(1)
  })

  it('导入失败时逐条展示错误', async () => {
    const user = userEvent.setup()
    setup({
      onImport: vi.fn().mockResolvedValue({
        imported: [],
        errors: [
          { file: 'big.png', message: '文件超过 5MB 限制' },
          { file: 'a.bmp', message: '仅支持 PNG / JPG / GIF / WebP' }
        ]
      })
    })

    await user.click(screen.getByRole('button', { name: '导入表情包' }))

    await waitFor(() => {
      expect(screen.getByText('big.png：文件超过 5MB 限制')).not.toBeNull()
    })
    expect(screen.getByText('a.bmp：仅支持 PNG / JPG / GIF / WebP')).not.toBeNull()
  })

  it('取消选择文件时不显示提示', async () => {
    const user = userEvent.setup()
    setup({ onImport: vi.fn().mockResolvedValue(EMPTY) })

    await user.click(screen.getByRole('button', { name: '导入表情包' }))

    await waitFor(() => {
      expect(screen.queryByRole('status')).toBeNull()
    })
  })

  it('改名提交后关闭表单并显示提示', async () => {
    const user = userEvent.setup()
    const props = setup()

    await user.click(screen.getByLabelText('改名 开心'))
    const input = screen.getByLabelText('表情包名称')
    await user.clear(input)
    await user.type(input, '开心2')
    await user.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => {
      expect(props.onRename).toHaveBeenCalledWith('user-1', '开心2')
    })
    await waitFor(() => {
      expect(screen.queryByLabelText('表情包名称')).toBeNull()
    })
    expect(screen.getByText('已把表情包重命名为「开心2」')).not.toBeNull()
  })

  it('改名失败时就地提示且保留表单', async () => {
    const user = userEvent.setup()
    setup({
      onRename: vi.fn().mockRejectedValue(new Error('名称已存在'))
    })

    await user.click(screen.getByLabelText('改名 开心'))
    await user.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => {
      expect(screen.getByText('名称已存在')).not.toBeNull()
    })
    expect(screen.getByLabelText('表情包名称')).not.toBeNull()
  })

  it('删除需要二次确认', async () => {
    const user = userEvent.setup()
    const props = setup()

    await user.click(screen.getByLabelText('删除 开心'))
    expect(props.onDelete).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: '确认删除' }))

    await waitFor(() => {
      expect(props.onDelete).toHaveBeenCalledWith('user-1')
    })
  })

  it('取消删除不调用删除动作', async () => {
    const user = userEvent.setup()
    const props = setup()

    await user.click(screen.getByLabelText('删除 开心'))
    await user.click(screen.getByRole('button', { name: '取消' }))

    expect(props.onDelete).not.toHaveBeenCalled()
    expect(screen.getByLabelText('删除 开心')).not.toBeNull()
  })

  it('没有用户表情包时显示空态', () => {
    setup({ stickers: stickers.filter((sticker) => sticker.source === 'builtin') })

    expect(screen.getByText('还没有导入表情包')).not.toBeNull()
    expect(screen.queryByText('开心')).toBeNull()
  })
})
```

修改 `tests/component/settings-dialog.test.tsx`：

在 `personas` 常量之后新增：

```tsx
const stickers: Sticker[] = [
  { id: 'builtin:smile', name: '微笑', source: 'builtin', file: 'smile.png' }
]
```

把类型导入改为：

```tsx
import type {
  ImageProfileView,
  ModelProfileView,
  Persona,
  Sticker
} from '@shared/types'
```

在 `setup()` 的默认 props 中、`onDuplicatePersona` 之后新增：

```tsx
    stickers,
    onImportStickers: vi.fn().mockResolvedValue({ imported: [], errors: [] }),
    onRenameSticker: vi.fn().mockResolvedValue(stickers[0]),
    onDeleteSticker: vi.fn().mockResolvedValue(undefined),
```

在 `describe('SettingsDialog')` 内新增一个用例：

```tsx
  it('表情包标签展示内置表情', async () => {
    const user = userEvent.setup()
    setup()

    await user.click(screen.getByRole('tab', { name: '表情包' }))

    expect(screen.getByText('内置表情')).not.toBeNull()
    expect(screen.getByAltText('微笑')).not.toBeNull()
  })
```

- [ ] **Step 2: 运行确认失败**

Run: `npx vitest run tests/unit/media.test.ts`

Expected: FAIL，`media://stickers/user/s1.png` 无法解析（现有实现把 `user` 当成文件名）。

Run: `npx vitest run tests/component/stickers-tab.test.tsx`

Expected: FAIL，`StickersTab` 不接受 props 且没有分组网格。

- [ ] **Step 3: 实现**

**3.1** 把 `src/main/media.ts` 整体替换为：

```ts
import { resolve, sep } from 'node:path'

export interface MediaRoots {
  images: string
  stickers: string
  builtinStickers: string
}

export function resolveMediaPath(
  rawUrl: string,
  roots: MediaRoots
): string | null {
  let url: URL
  try {
    url = new URL(rawUrl)
  } catch {
    return null
  }

  if (url.protocol !== 'media:') return null

  let pathname: string
  try {
    pathname = decodeURIComponent(url.pathname)
  } catch {
    return null
  }

  if (
    !pathname.startsWith('/') ||
    pathname.includes('\\') ||
    pathname.includes('\0')
  ) {
    return null
  }

  const segments = pathname.slice(1).split('/')
  if (
    segments.some(
      (segment) => segment === '' || segment === '.' || segment === '..'
    )
  ) {
    return null
  }

  let root: string | null = null
  let parts = segments

  if (url.hostname === 'images') {
    root = roots.images
  } else if (url.hostname === 'stickers') {
    const [scope, ...rest] = segments
    if (scope === 'builtin') {
      root = roots.builtinStickers
    } else if (scope === 'user') {
      root = roots.stickers
    } else {
      return null
    }
    parts = rest
    if (parts.length === 0) return null
  } else {
    return null
  }

  const base = resolve(root)
  const target = resolve(base, ...parts)
  if (!target.startsWith(base + sep)) return null
  return target
}
```

**3.2** 修改 `src/main/index.ts`：顶部新增。

```ts
import { StickerService } from './stickers/service'
```

在 `bootstrap()` 中，把目录计算改为：

```ts
  const dataDir = process.env.AI_CHAT_DATA_DIR ?? app.getPath('userData')
  const imagesDir = join(dataDir, 'images')
  const stickersDir = join(dataDir, 'stickers')
  const builtinStickersDir = app.isPackaged
    ? join(process.resourcesPath, 'resources', 'stickers', 'builtin')
    : join(app.getAppPath(), 'resources', 'stickers', 'builtin')

  await ensureDir(dataDir)
  await ensureDir(stickersDir)
  await cleanupStaleTmp(dataDir, 24 * 60 * 60 * 1000)
```

把 `protocol.handle('media', ...)` 的 roots 改为：

```ts
    const filePath = resolveMediaPath(request.url, {
      images: imagesDir,
      stickers: stickersDir,
      builtinStickers: builtinStickersDir
    })
```

把 `registerIpc({ ... })` 改为：

```ts
  registerIpc({
    configStore,
    repo,
    chatService: new ChatService(),
    stickerService: new StickerService(stickersDir, builtinStickersDir, configStore),
    getWindow: () => mainWindow
  })
```

**3.3** 修改 `src/main/ipc.ts`。

顶部改为：

```ts
import { dialog, ipcMain, type BrowserWindow } from 'electron'
```

新增类型导入：

```ts
import type { StickerService } from './stickers/service'
```

`IpcDeps` 增加：

```ts
  stickerService: StickerService
```

`registerIpc` 的解构改为：

```ts
  const { configStore, repo, chatService, stickerService, getWindow, onTurnComplete } =
    deps
```

在 `persona:duplicate` 之后新增：

```ts
  ipcMain.handle('sticker:list', () => stickerService.list())

  ipcMain.handle('sticker:import', async () => {
    const result = await dialog.showOpenDialog({
      title: '导入表情包',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: '图片', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp'] }
      ]
    })
    if (result.canceled || result.filePaths.length === 0) {
      return { imported: [], errors: [] }
    }
    return stickerService.import(result.filePaths)
  })

  ipcMain.handle(
    'sticker:rename',
    (_event, { id, name }: { id: string; name: string }) =>
      stickerService.rename(id, name)
  )

  ipcMain.handle('sticker:delete', async (_event, { id }: { id: string }) => {
    await stickerService.delete(id)
    return { ok: true }
  })
```

**3.4** 修改 `src/shared/types.ts` 的 `AppApi`，在 `duplicatePersona` 之后新增：

```ts
  listStickers(): Promise<Sticker[]>
  importStickers(): Promise<StickerImportResult>
  renameSticker(id: string, name: string): Promise<Sticker>
  deleteSticker(id: string): Promise<{ ok: true }>
```

**3.5** 修改 `src/preload/index.ts`，在 `duplicatePersona` 之后新增：

```ts
  listStickers: () => ipcRenderer.invoke('sticker:list'),
  importStickers: () => ipcRenderer.invoke('sticker:import'),
  renameSticker: (id, name) => ipcRenderer.invoke('sticker:rename', { id, name }),
  deleteSticker: (id) => ipcRenderer.invoke('sticker:delete', { id }),
```

**3.6** 修改 `src/renderer/src/stores/chatStore.ts`。

类型导入加入 `Sticker`、`StickerImportResult`：

```ts
import type {
  AppConfigView,
  ChatMessage,
  Conversation,
  ConversationSummary,
  ImageProfileInput,
  ImageProfileView,
  ModelProfileInput,
  ModelProfileView,
  Persona,
  PersonaInput,
  Sticker,
  StickerImportResult
} from '@shared/types'
```

`ChatState` 在 `builtinPersonas` 之后新增：

```ts
  stickers: Sticker[]
```

初始状态在 `builtinPersonas: []` 之后新增：

```ts
  stickers: [],
```

在 `ChatState` 的 `duplicatePersona` 之后新增：

```ts
  reloadStickers: () => Promise<void>
  importStickers: () => Promise<StickerImportResult>
  renameSticker: (id: string, name: string) => Promise<Sticker>
  deleteSticker: (id: string) => Promise<void>
```

在 `duplicatePersona` 的实现之后新增：

```ts
  reloadStickers: async () => {
    set({ stickers: await window.api.listStickers() })
  },

  importStickers: async () => {
    const result = await window.api.importStickers()
    await get().reloadStickers()
    return result
  },

  renameSticker: async (id, name) => {
    const sticker = await window.api.renameSticker(id, name)
    await get().reloadStickers()
    return sticker
  },

  deleteSticker: async (id) => {
    await window.api.deleteSticker(id)
    await get().reloadStickers()
  },
```

在 `init()` 里，把这一段：

```ts
    await get().reloadConfig()
    await get().reloadConversations()
```

改为：

```ts
    await get().reloadConfig()
    await get().reloadStickers()
    await get().reloadConversations()
```

**3.7** 新建 `src/renderer/src/lib/stickerUrl.ts`：

```ts
import type { Sticker } from '@shared/types'

export function stickerUrl(sticker: Sticker): string {
  const scope = sticker.source === 'builtin' ? 'builtin' : 'user'
  return `media://stickers/${scope}/${encodeURIComponent(sticker.file)}`
}
```

**3.8** 把 `src/renderer/src/components/settings/StickersTab.tsx` 整体替换为：

```tsx
import { useState, type FormEvent } from 'react'
import type { Sticker, StickerImportResult } from '@shared/types'
import { stickerUrl } from '../../lib/stickerUrl'

export interface StickersTabProps {
  stickers: Sticker[]
  onImport: () => Promise<StickerImportResult>
  onRename: (id: string, name: string) => Promise<Sticker>
  onDelete: (id: string) => Promise<void>
}

interface Notice {
  tone: 'ok' | 'error'
  lines: string[]
}

function messageOf(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback
}

export default function StickersTab({
  stickers,
  onImport,
  onRename,
  onDelete
}: StickersTabProps): JSX.Element {
  const [notice, setNotice] = useState<Notice | null>(null)
  const [busy, setBusy] = useState(false)
  const [renaming, setRenaming] = useState<Sticker | null>(null)
  const [draftName, setDraftName] = useState('')
  const [renameError, setRenameError] = useState<string | null>(null)
  const [confirmingId, setConfirmingId] = useState<string | null>(null)

  const builtin = stickers.filter((sticker) => sticker.source === 'builtin')
  const user = stickers.filter((sticker) => sticker.source === 'user')

  async function handleImport(): Promise<void> {
    if (busy) return
    setBusy(true)
    setNotice(null)
    setRenaming(null)
    setConfirmingId(null)

    try {
      const result = await onImport()
      if (result.imported.length === 0 && result.errors.length === 0) return

      const lines: string[] = []
      if (result.imported.length > 0) {
        lines.push(`已导入 ${result.imported.length} 个表情包`)
      }
      for (const error of result.errors) {
        lines.push(`${error.file}：${error.message}`)
      }
      setNotice({ tone: result.errors.length > 0 ? 'error' : 'ok', lines })
    } catch (error) {
      setNotice({ tone: 'error', lines: [messageOf(error, '导入失败')] })
    } finally {
      setBusy(false)
    }
  }

  function startRename(sticker: Sticker): void {
    setRenaming(sticker)
    setDraftName(sticker.name)
    setRenameError(null)
    setNotice(null)
    setConfirmingId(null)
  }

  async function submitRename(event: FormEvent): Promise<void> {
    event.preventDefault()
    if (!renaming || busy) return

    setBusy(true)
    setRenameError(null)
    try {
      const updated = await onRename(renaming.id, draftName)
      setRenaming(null)
      setNotice({ tone: 'ok', lines: [`已把表情包重命名为「${updated.name}」`] })
    } catch (error) {
      setRenameError(messageOf(error, '改名失败'))
    } finally {
      setBusy(false)
    }
  }

  async function handleDelete(sticker: Sticker): Promise<void> {
    if (busy) return
    setBusy(true)
    setNotice(null)
    try {
      await onDelete(sticker.id)
      setConfirmingId(null)
      setNotice({ tone: 'ok', lines: [`已删除表情包「${sticker.name}」`] })
    } catch (error) {
      setNotice({ tone: 'error', lines: [messageOf(error, '删除失败')] })
    } finally {
      setBusy(false)
    }
  }

  function renderSticker(sticker: Sticker): JSX.Element {
    if (renaming?.id === sticker.id) {
      return (
        <li
          key={sticker.id}
          className="rounded-md border border-line bg-surface p-2"
        >
          <img
            src={stickerUrl(sticker)}
            alt={sticker.name}
            className="mx-auto h-16 w-16 object-contain"
          />
          <form onSubmit={(event) => void submitRename(event)} className="mt-1">
            <input
              aria-label="表情包名称"
              value={draftName}
              maxLength={12}
              onChange={(event) => setDraftName(event.target.value)}
              className="w-full rounded border border-line-strong bg-elevated px-2 py-1 text-xs"
            />
            {renameError && (
              <p role="status" className="mt-1 text-xs text-danger">
                {renameError}
              </p>
            )}
            <div className="mt-1 flex justify-end gap-1">
              <button
                type="submit"
                disabled={busy}
                className="rounded px-2 py-0.5 text-xs text-accent hover:bg-accent-soft disabled:opacity-50"
              >
                保存
              </button>
              <button
                type="button"
                onClick={() => setRenaming(null)}
                className="rounded px-2 py-0.5 text-xs text-ink-secondary hover:text-ink"
              >
                取消
              </button>
            </div>
          </form>
        </li>
      )
    }

    return (
      <li
        key={sticker.id}
        className="group rounded-md border border-line bg-surface p-2"
      >
        <img
          src={stickerUrl(sticker)}
          alt={sticker.name}
          className="mx-auto h-16 w-16 object-contain"
        />
        <p className="mt-1 truncate text-center text-xs text-ink-secondary">
          {sticker.name}
        </p>
        {sticker.source === 'user' && (
          <div className="mt-1 flex justify-center gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100">
            {confirmingId === sticker.id ? (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleDelete(sticker)}
                  className="rounded px-1.5 py-0.5 text-xs text-danger hover:bg-accent-soft disabled:opacity-50"
                >
                  确认删除
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmingId(null)}
                  className="rounded px-1.5 py-0.5 text-xs text-ink-secondary hover:text-ink"
                >
                  取消
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  aria-label={`改名 ${sticker.name}`}
                  onClick={() => startRename(sticker)}
                  className="rounded px-1.5 py-0.5 text-xs text-ink-secondary hover:text-ink"
                >
                  改名
                </button>
                <button
                  type="button"
                  aria-label={`删除 ${sticker.name}`}
                  onClick={() => setConfirmingId(sticker.id)}
                  className="rounded px-1.5 py-0.5 text-xs text-danger hover:bg-accent-soft"
                >
                  删除
                </button>
              </>
            )}
          </div>
        )}
      </li>
    )
  }

  return (
    <div className="flex-1 overflow-y-auto p-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h3 className="text-sm font-medium">表情包</h3>
          <p className="mt-1 text-xs text-ink-tertiary">
            支持 PNG / JPG / GIF / WebP，单个不超过 5MB。
          </p>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleImport()}
          className="rounded-md border border-line-strong px-3 py-1.5 text-sm hover:bg-accent-soft disabled:opacity-50"
        >
          导入表情包
        </button>
      </div>

      {notice && (
        <div
          role="status"
          className={`mt-3 rounded-md border px-3 py-2 text-xs ${
            notice.tone === 'error'
              ? 'border-danger/40 bg-danger/5 text-danger'
              : 'border-line bg-accent-soft text-ink-secondary'
          }`}
        >
          {notice.lines.map((line, index) => (
            <p key={index}>{line}</p>
          ))}
        </div>
      )}

      <section aria-labelledby="builtin-sticker-heading" className="mt-5">
        <h4
          id="builtin-sticker-heading"
          className="text-xs font-medium text-ink-secondary"
        >
          内置表情
        </h4>
        <ul className="mt-2 grid grid-cols-5 gap-2">
          {builtin.map(renderSticker)}
        </ul>
      </section>

      <section aria-labelledby="user-sticker-heading" className="mt-5">
        <h4
          id="user-sticker-heading"
          className="text-xs font-medium text-ink-secondary"
        >
          我的表情
        </h4>
        {user.length === 0 ? (
          <p className="mt-2 text-xs text-ink-tertiary">还没有导入表情包</p>
        ) : (
          <ul className="mt-2 grid grid-cols-5 gap-2">
            {user.map(renderSticker)}
          </ul>
        )}
      </section>
    </div>
  )
}
```

**3.9** 修改 `src/renderer/src/components/SettingsDialog.tsx`。

类型导入加入 `Sticker`、`StickerImportResult`：

```tsx
import type {
  ImageProfileInput,
  ImageProfileView,
  ModelProfileInput,
  ModelProfileView,
  Persona,
  PersonaInput,
  Sticker,
  StickerImportResult
} from '@shared/types'
```

`SettingsDialogProps` 在 `onDuplicatePersona` 之后新增：

```tsx
  stickers: Sticker[]
  onImportStickers: () => Promise<StickerImportResult>
  onRenameSticker: (id: string, name: string) => Promise<Sticker>
  onDeleteSticker: (id: string) => Promise<void>
```

函数参数解构在 `onDuplicatePersona` 之后新增：

```tsx
  stickers,
  onImportStickers,
  onRenameSticker,
  onDeleteSticker,
```

把表情包标签的渲染改为：

```tsx
        {activeTab === 'stickers' && (
          <StickersTab
            stickers={stickers}
            onImport={onImportStickers}
            onRename={onRenameSticker}
            onDelete={onDeleteSticker}
          />
        )}
```

**3.10** 修改 `src/renderer/src/App.tsx`：在 `SettingsDialog` 上、`onDuplicatePersona` 之后新增：

```tsx
          stickers={store.stickers}
          onImportStickers={store.importStickers}
          onRenameSticker={store.renameSticker}
          onDeleteSticker={store.deleteSticker}
```

- [ ] **Step 4: 运行确认通过**

Run: `npx vitest run tests/unit/media.test.ts`

Expected: PASS，12 个用例通过。

Run: `npx vitest run tests/component/stickers-tab.test.tsx`

Expected: PASS，11 个用例通过。

Run: `npx vitest run tests/component/settings-dialog.test.tsx`

Expected: PASS，15 个用例通过。

Run: `npm run typecheck`

Expected: 无类型错误。

- [ ] **Step 5: 提交**

```powershell
git add src/main/media.ts src/main/index.ts src/main/ipc.ts src/preload/index.ts src/shared/types.ts src/renderer/src/lib/stickerUrl.ts src/renderer/src/components/settings/StickersTab.tsx src/renderer/src/components/SettingsDialog.tsx src/renderer/src/stores/chatStore.ts src/renderer/src/App.tsx tests/unit/media.test.ts tests/component/stickers-tab.test.tsx tests/component/settings-dialog.test.tsx
git commit -m "feat: expose sticker IPC and user sticker management"
```

---

### Task 10: Emoji 与表情包输入面板

**Files:**
- Create: `src/renderer/src/lib/emoji.ts`
- Create: `src/renderer/src/components/EmojiPicker.tsx`
- Create: `src/renderer/src/components/StickerPanel.tsx`
- Create: `src/main/chat/prompt.ts`
- Modify: `src/renderer/src/components/Composer.tsx`（整体替换）
- Modify: `src/renderer/src/App.tsx`（Composer 新增 props）
- Modify: `src/renderer/src/stores/chatStore.ts`（`sendSticker`、`runTurn` 透传 `stickerId`）
- Modify: `src/main/ipc.ts`（`ChatSendInput.stickerId`、表情消息落盘、注入表情指令）
- Test: `tests/unit/emoji.test.ts`、`tests/unit/chat-prompt.test.ts`、`tests/component/emoji-picker.test.tsx`；整体替换 `tests/component/composer.test.tsx`

**说明：** 本任务实现设计文档 8.3 的 Emoji / 表情包浮层，以及「点击表情包立即发送」的完整链路。输入区的「对话 / 生图」分段与 `/image ` 前缀依赖 `generateImage`，放到 Task 13 与本任务的面板合并实现。

**关键决策：**
- 「最近使用」只存 Unicode emoji 字符，最多 24 个，键名 `ai-chat.recent-emoji`，损坏数据一律当空数组。
- Emoji 面板的每个分组是一个 `role="grid"`，单元格是 `role="gridcell"` 的按钮；方向键在全部 emoji 的扁平列表中移动（左右 ±1，上下 ±8）。
- 点击 emoji 只插入光标处、浮层保持打开；点击表情包立即发送并关闭浮层。
- 用户消息与助手占位由渲染层先生成，主进程 `applyUserMessage` 在新建消息时写入 `kind: 'sticker'` 与 `sticker` 快照；表情包被删除后历史消息仍可渲染。
- 表情包名称随 `[sticker:名称]` 指令注入 system 段，最多 40 个名称。

- [ ] **Step 1: 写失败测试**

`tests/unit/emoji.test.ts`：

```ts
// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import {
  EMOJI_GROUPS,
  RECENT_EMOJI_KEY,
  loadRecentEmoji,
  pushRecentEmoji,
  searchEmoji
} from '../../src/renderer/src/lib/emoji'

beforeEach(() => {
  window.localStorage.clear()
})

describe('EMOJI_GROUPS', () => {
  it('至少 4 个分组且都非空', () => {
    expect(EMOJI_GROUPS.length).toBeGreaterThanOrEqual(4)
    for (const group of EMOJI_GROUPS) {
      expect(group.name.length).toBeGreaterThan(0)
      expect(group.items.length).toBeGreaterThan(0)
    }
  })

  it('emoji 总数不少于 120', () => {
    const total = EMOJI_GROUPS.reduce((sum, group) => sum + group.items.length, 0)
    expect(total).toBeGreaterThanOrEqual(120)
  })

  it('每个 emoji 都有字符与关键词', () => {
    for (const group of EMOJI_GROUPS) {
      for (const item of group.items) {
        expect(item.char.length).toBeGreaterThan(0)
        expect(item.keywords.length).toBeGreaterThan(0)
      }
    }
  })

  it('字符不重复', () => {
    const chars = EMOJI_GROUPS.flatMap((group) => group.items.map((item) => item.char))
    expect(new Set(chars).size).toBe(chars.length)
  })
})

describe('searchEmoji', () => {
  it('关键词检索不区分大小写', () => {
    const result = searchEmoji('SMILE')
    expect(result.some((item) => item.char === '😄')).toBe(true)
  })

  it('空查询返回空数组', () => {
    expect(searchEmoji('   ')).toEqual([])
  })
})

describe('最近使用', () => {
  it('新选的排在最前并去重', () => {
    pushRecentEmoji('😄')
    pushRecentEmoji('🎉')
    pushRecentEmoji('😄')

    expect(loadRecentEmoji()).toEqual(['😄', '🎉'])
  })

  it('最多保留 24 个', () => {
    for (let index = 0; index < 30; index += 1) {
      pushRecentEmoji(String.fromCodePoint(0x1f600 + index))
    }

    expect(loadRecentEmoji()).toHaveLength(24)
  })

  it('损坏数据按空数组处理', () => {
    window.localStorage.setItem(RECENT_EMOJI_KEY, 'not-json')
    expect(loadRecentEmoji()).toEqual([])
  })
})
```

`tests/unit/chat-prompt.test.ts`：

```ts
import { describe, expect, it } from 'vitest'
import { buildStickerInstruction } from '../../src/main/chat/prompt'
import type { Sticker } from '../../src/shared/types'

function sticker(index: number): Sticker {
  return {
    id: `s${index}`,
    name: `表情${index}`,
    source: 'builtin',
    file: `${index}.png`
  }
}

describe('buildStickerInstruction', () => {
  it('没有表情包时返回空字符串', () => {
    expect(buildStickerInstruction([])).toBe('')
  })

  it('说明标记格式并列出名称', () => {
    const result = buildStickerInstruction([sticker(1), sticker(2)])

    expect(result).toContain('[sticker:名称]')
    expect(result).toContain('表情1')
    expect(result).toContain('表情2')
  })

  it('名称最多 40 个且去重', () => {
    const many: Sticker[] = []
    for (let index = 0; index < 45; index += 1) many.push(sticker(index))
    many.push(sticker(1))

    const result = buildStickerInstruction(many)

    expect(result).toContain('表情39')
    expect(result).not.toContain('表情40')
    expect(result.match(/表情1、/g)).toHaveLength(1)
  })
})
```

`tests/component/emoji-picker.test.tsx`：

```tsx
// @vitest-environment jsdom
import { fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import EmojiPicker from '@renderer/components/EmojiPicker'
import { RECENT_EMOJI_KEY } from '@renderer/lib/emoji'
import type { Sticker } from '@shared/types'

const stickers: Sticker[] = [
  { id: 'b1', name: '微笑', source: 'builtin', file: 'smile.png' },
  { id: 'u1', name: '猫猫', source: 'user', file: 'cat.png' }
]

function setup(overrides: Partial<Parameters<typeof EmojiPicker>[0]> = {}): {
  onPickEmoji: ReturnType<typeof vi.fn>
  onSendSticker: ReturnType<typeof vi.fn>
  onClose: ReturnType<typeof vi.fn>
} {
  const onPickEmoji = vi.fn()
  const onSendSticker = vi.fn()
  const onClose = vi.fn()

  render(
    <EmojiPicker
      stickers={stickers}
      onPickEmoji={onPickEmoji}
      onSendSticker={onSendSticker}
      onClose={onClose}
      {...overrides}
    />
  )

  return { onPickEmoji, onSendSticker, onClose }
}

beforeEach(() => {
  window.localStorage.clear()
})

describe('EmojiPicker', () => {
  it('默认展示 Emoji 标签', () => {
    setup()

    expect(screen.getByRole('tab', { name: 'Emoji' }).getAttribute('aria-selected')).toBe('true')
    expect(screen.getByRole('grid', { name: '常用 Emoji' })).not.toBeNull()
  })

  it('点击 emoji 回调并写入最近使用', () => {
    const { onPickEmoji } = setup()

    fireEvent.click(screen.getAllByRole('gridcell', { name: '😄' })[0])

    expect(onPickEmoji).toHaveBeenCalledWith('😄')
    expect(JSON.parse(window.localStorage.getItem(RECENT_EMOJI_KEY) ?? '[]')).toContain('😄')
  })

  it('展示最近使用分组', () => {
    window.localStorage.setItem(RECENT_EMOJI_KEY, JSON.stringify(['🎉']))
    setup()

    const grid = screen.getByRole('grid', { name: '最近 Emoji' })
    expect(within(grid).getByRole('gridcell', { name: '🎉' })).not.toBeNull()
  })

  it('方向键在 emoji 之间移动焦点', () => {
    setup()

    const cells = within(screen.getByRole('grid', { name: '常用 Emoji' })).getAllByRole(
      'gridcell'
    )
    fireEvent.keyDown(cells[0], { key: 'ArrowRight' })

    expect(document.activeElement).toBe(cells[1])
  })

  it('切换到表情包并点击发送', () => {
    const { onSendSticker } = setup()

    fireEvent.click(screen.getByRole('tab', { name: '表情包' }))
    fireEvent.click(screen.getByRole('button', { name: '发送表情包 微笑' }))

    expect(onSendSticker).toHaveBeenCalledWith(stickers[0])
  })

  it('表情包按内置与我的分组', () => {
    setup()

    fireEvent.click(screen.getByRole('tab', { name: '表情包' }))

    expect(screen.getByRole('region', { name: '内置表情包' })).not.toBeNull()
    expect(screen.getByRole('region', { name: '我的表情包' })).not.toBeNull()
  })

  it('Esc 关闭浮层', () => {
    const { onClose } = setup()

    fireEvent.keyDown(screen.getByRole('dialog', { name: '表情与表情包' }), { key: 'Escape' })

    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
```

`tests/component/composer.test.tsx`（整体替换）：

```tsx
// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { describe, expect, it, vi } from 'vitest'
import Composer from '@renderer/components/Composer'
import type { Sticker } from '@shared/types'

const stickers: Sticker[] = [
  { id: 'b1', name: '微笑', source: 'builtin', file: 'smile.png' }
]

function setup(overrides: Partial<ComponentProps<typeof Composer>> = {}): {
  onSend: ReturnType<typeof vi.fn>
  onStop: ReturnType<typeof vi.fn>
  onChange: ReturnType<typeof vi.fn>
  onSendSticker: ReturnType<typeof vi.fn>
} {
  const onSend = vi.fn()
  const onStop = vi.fn()
  const onChange = vi.fn()
  const onSendSticker = vi.fn()

  render(
    <Composer
      value=""
      disabled={false}
      streaming={false}
      stickers={stickers}
      onChange={onChange}
      onSend={onSend}
      onStop={onStop}
      onSendSticker={onSendSticker}
      {...overrides}
    />
  )

  return { onSend, onStop, onChange, onSendSticker }
}

describe('Composer', () => {
  it('Enter 发送', () => {
    const { onSend } = setup({ value: '你好' })

    fireEvent.keyDown(screen.getByRole('textbox', { name: '消息输入' }), { key: 'Enter' })

    expect(onSend).toHaveBeenCalledTimes(1)
  })

  it('Shift+Enter 不发送', () => {
    const { onSend } = setup({ value: '你好' })

    fireEvent.keyDown(screen.getByRole('textbox', { name: '消息输入' }), {
      key: 'Enter',
      shiftKey: true
    })

    expect(onSend).not.toHaveBeenCalled()
  })

  it('输入法组词期间 Enter 不发送', () => {
    const { onSend } = setup({ value: '你好' })

    fireEvent.keyDown(screen.getByRole('textbox', { name: '消息输入' }), {
      key: 'Enter',
      isComposing: true
    })

    expect(onSend).not.toHaveBeenCalled()
  })

  it('输入时回调新值', () => {
    const { onChange } = setup()

    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '在吗' }
    })

    expect(onChange).toHaveBeenCalledWith('在吗')
  })

  it('流式中显示停止按钮', () => {
    const { onStop } = setup({ streaming: true, value: '生成中' })

    fireEvent.click(screen.getByRole('button', { name: '停止生成' }))

    expect(onStop).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('button', { name: '发送' })).toBeNull()
  })

  it('无配置时禁用并提示', () => {
    setup({ disabled: true })

    const textbox = screen.getByRole('textbox', { name: '消息输入' }) as HTMLTextAreaElement

    expect(textbox.disabled).toBe(true)
    expect(textbox.getAttribute('placeholder')).toContain('先添加模型配置')
  })

  it('空白内容不触发发送', () => {
    const { onSend } = setup({ value: '   ' })

    fireEvent.click(screen.getByRole('button', { name: '发送' }))

    expect(onSend).not.toHaveBeenCalled()
  })

  it('点击 emoji 插入到光标处', () => {
    const { onChange } = setup({ value: '你好' })
    const textbox = screen.getByRole('textbox', { name: '消息输入' }) as HTMLTextAreaElement

    textbox.focus()
    textbox.setSelectionRange(1, 1)
    fireEvent.click(screen.getByRole('button', { name: '表情与表情包' }))
    fireEvent.click(screen.getAllByRole('gridcell', { name: '😄' })[0])

    expect(onChange).toHaveBeenCalledWith('你😄好')
  })

  it('点击表情包立即发送并关闭浮层', () => {
    const { onSendSticker } = setup()

    fireEvent.click(screen.getByRole('button', { name: '表情与表情包' }))
    fireEvent.click(screen.getByRole('tab', { name: '表情包' }))
    fireEvent.click(screen.getByRole('button', { name: '发送表情包 微笑' }))

    expect(onSendSticker).toHaveBeenCalledWith(stickers[0])
    expect(screen.queryByRole('dialog', { name: '表情与表情包' })).toBeNull()
  })

  it('Esc 关闭表情浮层', () => {
    setup()

    fireEvent.click(screen.getByRole('button', { name: '表情与表情包' }))
    fireEvent.keyDown(screen.getByRole('dialog', { name: '表情与表情包' }), { key: 'Escape' })

    expect(screen.queryByRole('dialog', { name: '表情与表情包' })).toBeNull()
  })
})
```

- [ ] **Step 2: 运行确认失败**

Run: `npx vitest run tests/unit/emoji.test.ts tests/unit/chat-prompt.test.ts tests/component/emoji-picker.test.tsx tests/component/composer.test.tsx`

Expected: FAIL，提示找不到 `src/renderer/src/lib/emoji.ts`、`src/renderer/src/components/EmojiPicker.tsx`、`src/main/chat/prompt.ts`，且 `Composer` 不接受 `stickers` 与 `onSendSticker`。

- [ ] **Step 3: 实现**

**3.1** `src/renderer/src/lib/emoji.ts`：

```ts
export interface EmojiItem {
  char: string
  keywords: string[]
}

export interface EmojiGroup {
  name: string
  items: EmojiItem[]
}

export const RECENT_EMOJI_KEY = 'ai-chat.recent-emoji'
export const RECENT_EMOJI_LIMIT = 24

export const EMOJI_GROUPS: EmojiGroup[] = [
  {
    name: '常用',
    items: [
      { char: '😀', keywords: ['grin', '笑'] },
      { char: '😄', keywords: ['smile', '开心'] },
      { char: '😁', keywords: ['beaming', '咧嘴'] },
      { char: '😆', keywords: ['laugh', '大笑'] },
      { char: '😅', keywords: ['sweat', '汗'] },
      { char: '🤣', keywords: ['rofl', '笑哭'] },
      { char: '😂', keywords: ['joy', '破涕为笑'] },
      { char: '🙂', keywords: ['slight_smile', '微笑'] },
      { char: '🙃', keywords: ['upside_down', '倒脸'] },
      { char: '😉', keywords: ['wink', '眨眼'] },
      { char: '😊', keywords: ['blush', '害羞'] },
      { char: '😍', keywords: ['heart_eyes', '喜欢'] },
      { char: '🥰', keywords: ['hearts', '爱心'] },
      { char: '😘', keywords: ['kiss', '飞吻'] },
      { char: '😎', keywords: ['sunglasses', '酷'] },
      { char: '🤔', keywords: ['thinking', '思考'] },
      { char: '😴', keywords: ['sleeping', '困'] },
      { char: '😭', keywords: ['sob', '大哭'] },
      { char: '😢', keywords: ['cry', '哭'] },
      { char: '😤', keywords: ['triumph', '哼'] },
      { char: '😡', keywords: ['rage', '生气'] },
      { char: '🥺', keywords: ['pleading', '委屈'] },
      { char: '😱', keywords: ['scream', '惊恐'] },
      { char: '🤯', keywords: ['exploding_head', '震惊'] },
      { char: '🥳', keywords: ['partying', '庆祝'] },
      { char: '🤗', keywords: ['hug', '抱抱'] },
      { char: '🤭', keywords: ['hand_over_mouth', '偷笑'] },
      { char: '😏', keywords: ['smirk', '得意'] },
      { char: '😬', keywords: ['grimacing', '尴尬'] },
      { char: '🫠', keywords: ['melting', '融化'] },
      { char: '🤒', keywords: ['thermometer', '生病'] },
      { char: '🤝', keywords: ['handshake', '握手'] }
    ]
  },
  {
    name: '表情',
    items: [
      { char: '😇', keywords: ['innocent', '天使'] },
      { char: '🤠', keywords: ['cowboy', '牛仔'] },
      { char: '🥲', keywords: ['smiling_tear', '含泪笑'] },
      { char: '😋', keywords: ['yum', '好吃'] },
      { char: '😛', keywords: ['tongue', '吐舌'] },
      { char: '😜', keywords: ['wink_tongue', '调皮'] },
      { char: '🤪', keywords: ['zany', '疯狂'] },
      { char: '🤑', keywords: ['money_mouth', '发财'] },
      { char: '🤓', keywords: ['nerd', '书呆'] },
      { char: '🧐', keywords: ['monocle', '考察'] },
      { char: '😕', keywords: ['confused', '困惑'] },
      { char: '😟', keywords: ['worried', '担心'] },
      { char: '🙁', keywords: ['frown', '难过'] },
      { char: '😮', keywords: ['open_mouth', '惊讶'] },
      { char: '😯', keywords: ['hushed', '安静'] },
      { char: '😲', keywords: ['astonished', '震惊'] },
      { char: '😳', keywords: ['flushed', '脸红'] },
      { char: '🥵', keywords: ['hot', '热'] },
      { char: '🥶', keywords: ['cold', '冷'] },
      { char: '😵', keywords: ['dizzy', '晕'] },
      { char: '🤐', keywords: ['zipper_mouth', '闭嘴'] },
      { char: '🤨', keywords: ['raised_eyebrow', '怀疑'] },
      { char: '😐', keywords: ['neutral', '平静'] },
      { char: '😑', keywords: ['expressionless', '无语'] },
      { char: '😶', keywords: ['no_mouth', '沉默'] },
      { char: '🫡', keywords: ['salute', '敬礼'] },
      { char: '🤫', keywords: ['shushing', '嘘'] },
      { char: '🤥', keywords: ['lying', '撒谎'] },
      { char: '😔', keywords: ['pensive', '失落'] },
      { char: '😞', keywords: ['disappointed', '失望'] },
      { char: '😣', keywords: ['persevere', '忍耐'] },
      { char: '😫', keywords: ['tired', '疲惫'] }
    ]
  },
  {
    name: '手势',
    items: [
      { char: '👍', keywords: ['thumbs_up', '赞'] },
      { char: '👎', keywords: ['thumbs_down', '踩'] },
      { char: '👌', keywords: ['ok', '好的'] },
      { char: '🤌', keywords: ['pinched', '捏'] },
      { char: '✌️', keywords: ['victory', '胜利'] },
      { char: '🤞', keywords: ['crossed_fingers', '祈祷'] },
      { char: '🫰', keywords: ['finger_heart', '比心'] },
      { char: '🤟', keywords: ['love_you', '爱你'] },
      { char: '🤘', keywords: ['metal', '摇滚'] },
      { char: '🤙', keywords: ['call_me', '打电话'] },
      { char: '👈', keywords: ['point_left', '左'] },
      { char: '👉', keywords: ['point_right', '右'] },
      { char: '👆', keywords: ['point_up', '上'] },
      { char: '👇', keywords: ['point_down', '下'] },
      { char: '☝️', keywords: ['index_up', '一'] },
      { char: '✋', keywords: ['raised_hand', '举手'] },
      { char: '🤚', keywords: ['back_hand', '手背'] },
      { char: '🖐️', keywords: ['hand_splayed', '五指'] },
      { char: '🖖', keywords: ['vulcan', '瓦肯'] },
      { char: '👋', keywords: ['wave', '挥手'] },
      { char: '👏', keywords: ['clap', '鼓掌'] },
      { char: '🙌', keywords: ['raised_hands', '欢呼'] },
      { char: '🫶', keywords: ['heart_hands', '爱心手'] },
      { char: '👐', keywords: ['open_hands', '张开手'] },
      { char: '🤲', keywords: ['palms_up', '捧'] },
      { char: '🙏', keywords: ['pray', '感谢'] },
      { char: '✊', keywords: ['fist', '拳头'] },
      { char: '👊', keywords: ['punch', '出拳'] },
      { char: '🫵', keywords: ['point_you', '指你'] },
      { char: '💪', keywords: ['muscle', '加油'] },
      { char: '🦾', keywords: ['mechanical_arm', '机械臂'] },
      { char: '🤳', keywords: ['selfie', '自拍'] }
    ]
  },
  {
    name: '物件',
    items: [
      { char: '❤️', keywords: ['heart', '红心'] },
      { char: '🧡', keywords: ['orange_heart', '橙心'] },
      { char: '💛', keywords: ['yellow_heart', '黄心'] },
      { char: '💚', keywords: ['green_heart', '绿心'] },
      { char: '💙', keywords: ['blue_heart', '蓝心'] },
      { char: '💜', keywords: ['purple_heart', '紫心'] },
      { char: '🖤', keywords: ['black_heart', '黑心'] },
      { char: '🤍', keywords: ['white_heart', '白心'] },
      { char: '💔', keywords: ['broken_heart', '心碎'] },
      { char: '💕', keywords: ['two_hearts', '两颗心'] },
      { char: '💖', keywords: ['sparkling_heart', '闪亮'] },
      { char: '💯', keywords: ['hundred', '满分'] },
      { char: '🔥', keywords: ['fire', '火'] },
      { char: '✨', keywords: ['sparkles', '闪光'] },
      { char: '🎉', keywords: ['tada', '庆祝'] },
      { char: '🎊', keywords: ['confetti', '彩带'] },
      { char: '🌟', keywords: ['star', '星'] },
      { char: '⭐', keywords: ['star2', '星星'] },
      { char: '🌙', keywords: ['moon', '月亮'] },
      { char: '☀️', keywords: ['sun', '太阳'] },
      { char: '🌈', keywords: ['rainbow', '彩虹'] },
      { char: '☕', keywords: ['coffee', '咖啡'] },
      { char: '🍵', keywords: ['tea', '茶'] },
      { char: '🍰', keywords: ['cake', '蛋糕'] },
      { char: '🍜', keywords: ['noodles', '面'] },
      { char: '🍺', keywords: ['beer', '啤酒'] },
      { char: '🎁', keywords: ['gift', '礼物'] },
      { char: '🎵', keywords: ['music', '音乐'] },
      { char: '📌', keywords: ['pin', '图钉'] },
      { char: '💡', keywords: ['bulb', '灯泡'] },
      { char: '✅', keywords: ['check', '完成'] },
      { char: '❌', keywords: ['cross', '失败'] }
    ]
  }
]

export function searchEmoji(query: string): EmojiItem[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return []

  return EMOJI_GROUPS.flatMap((group) => group.items).filter(
    (item) =>
      item.char.includes(needle) ||
      item.keywords.some((keyword) => keyword.toLowerCase().includes(needle))
  )
}

export function loadRecentEmoji(): string[] {
  try {
    const raw = window.localStorage.getItem(RECENT_EMOJI_KEY)
    if (!raw) return []

    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []

    return parsed
      .filter((item): item is string => typeof item === 'string' && item.length > 0)
      .slice(0, RECENT_EMOJI_LIMIT)
  } catch {
    return []
  }
}

export function pushRecentEmoji(char: string): string[] {
  const next = [char, ...loadRecentEmoji().filter((item) => item !== char)].slice(
    0,
    RECENT_EMOJI_LIMIT
  )

  try {
    window.localStorage.setItem(RECENT_EMOJI_KEY, JSON.stringify(next))
  } catch {
    // 存储不可用时只影响「最近」分组，不影响插入
  }

  return next
}
```

**3.2** `src/renderer/src/components/StickerPanel.tsx`：

```tsx
import type { Sticker } from '@shared/types'
import { stickerUrl } from '../lib/stickerUrl'

export interface StickerPanelProps {
  stickers: Sticker[]
  onSend: (sticker: Sticker) => void
}

export default function StickerPanel({
  stickers,
  onSend
}: StickerPanelProps): JSX.Element {
  const groups = [
    {
      key: 'builtin',
      title: '内置',
      items: stickers.filter((sticker) => sticker.source === 'builtin')
    },
    {
      key: 'user',
      title: '我的',
      items: stickers.filter((sticker) => sticker.source === 'user')
    }
  ].filter((group) => group.items.length > 0)

  if (groups.length === 0) {
    return (
      <p className="px-2 py-8 text-center text-xs text-ink-tertiary">
        还没有可用的表情包
      </p>
    )
  }

  return (
    <div className="max-h-[260px] space-y-3 overflow-y-auto p-2">
      {groups.map((group) => (
        <section key={group.key} aria-label={`${group.title}表情包`}>
          <h3 className="mb-1 px-1 text-xs text-ink-tertiary">{group.title}</h3>
          <div className="grid grid-cols-5 gap-2">
            {group.items.map((sticker) => (
              <button
                key={sticker.id}
                type="button"
                onClick={() => onSend(sticker)}
                aria-label={`发送表情包 ${sticker.name}`}
                title={sticker.name}
                className="flex flex-col items-center gap-1 rounded-lg border border-transparent p-1 hover:border-line-strong hover:bg-accent-soft/40"
              >
                <img
                  src={stickerUrl(sticker)}
                  alt={sticker.name}
                  className="h-14 w-14 object-contain"
                />
              </button>
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}
```

**3.3** `src/renderer/src/components/EmojiPicker.tsx`：

```tsx
import { useMemo, useRef, useState, type KeyboardEvent } from 'react'
import type { Sticker } from '@shared/types'
import {
  EMOJI_GROUPS,
  loadRecentEmoji,
  pushRecentEmoji,
  type EmojiItem
} from '../lib/emoji'
import StickerPanel from './StickerPanel'

export interface EmojiPickerProps {
  stickers: Sticker[]
  onPickEmoji: (char: string) => void
  onSendSticker: (sticker: Sticker) => void
  onClose: () => void
}

const COLUMNS = 8

interface Section {
  name: string
  items: EmojiItem[]
}

export default function EmojiPicker({
  stickers,
  onPickEmoji,
  onSendSticker,
  onClose
}: EmojiPickerProps): JSX.Element {
  const [tab, setTab] = useState<'emoji' | 'sticker'>('emoji')
  const [recent, setRecent] = useState<string[]>(() => loadRecentEmoji())
  const cellRefs = useRef<(HTMLButtonElement | null)[]>([])

  const sections = useMemo<Section[]>(() => {
    const recentItems: EmojiItem[] = recent.map((char) => ({ char, keywords: [] }))
    return recentItems.length > 0
      ? [{ name: '最近', items: recentItems }, ...EMOJI_GROUPS]
      : [...EMOJI_GROUPS]
  }, [recent])

  const flatItems = useMemo(
    () => sections.flatMap((section) => section.items),
    [sections]
  )

  const offsets: number[] = []
  let running = 0
  for (const section of sections) {
    offsets.push(running)
    running += section.items.length
  }

  function pickEmoji(char: string): void {
    setRecent(pushRecentEmoji(char))
    onPickEmoji(char)
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key === 'Escape') {
      event.stopPropagation()
      onClose()
      return
    }

    if (tab !== 'emoji') return

    const target = (event.target as HTMLElement).closest('button')
    const index = cellRefs.current.findIndex((node) => node === target)
    if (index === -1) return

    let next = -1
    if (event.key === 'ArrowRight') next = index + 1
    else if (event.key === 'ArrowLeft') next = index - 1
    else if (event.key === 'ArrowDown') next = index + COLUMNS
    else if (event.key === 'ArrowUp') next = index - COLUMNS
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = flatItems.length - 1

    if (next < 0 || next >= flatItems.length) return
    event.preventDefault()
    cellRefs.current[next]?.focus()
  }

  return (
    <div
      role="dialog"
      aria-label="表情与表情包"
      onKeyDown={handleKeyDown}
      className="w-[336px] rounded-xl border border-line-strong bg-elevated p-2 shadow-lg"
    >
      <div role="tablist" aria-label="表情面板" className="mb-2 flex gap-1">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'emoji'}
          onClick={() => setTab('emoji')}
          className={`rounded-md px-2 py-1 text-xs ${
            tab === 'emoji' ? 'bg-accent-soft text-ink' : 'text-ink-secondary'
          }`}
        >
          Emoji
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'sticker'}
          onClick={() => setTab('sticker')}
          className={`rounded-md px-2 py-1 text-xs ${
            tab === 'sticker' ? 'bg-accent-soft text-ink' : 'text-ink-secondary'
          }`}
        >
          表情包
        </button>
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭表情面板"
          className="ml-auto rounded px-1 text-xs text-ink-tertiary hover:text-ink"
        >
          ×
        </button>
      </div>

      {tab === 'emoji' ? (
        <div role="tabpanel" aria-label="Emoji" className="max-h-[280px] overflow-y-auto p-1">
          {sections.map((section, sectionIndex) => (
            <section key={section.name} className="mb-2">
              <h3 className="mb-1 px-1 text-xs text-ink-tertiary">{section.name}</h3>
              <div
                role="grid"
                aria-label={`${section.name} Emoji`}
                className="grid grid-cols-8 gap-1"
              >
                {section.items.map((item, itemIndex) => (
                  <button
                    key={`${section.name}-${item.char}`}
                    ref={(node) => {
                      cellRefs.current[offsets[sectionIndex] + itemIndex] = node
                    }}
                    type="button"
                    role="gridcell"
                    aria-label={item.char}
                    onClick={() => pickEmoji(item.char)}
                    className="rounded-md py-1 text-lg leading-6 hover:bg-accent-soft/60 focus:bg-accent-soft/60 focus:outline-none"
                  >
                    {item.char}
                  </button>
                ))}
              </div>
            </section>
          ))}
        </div>
      ) : (
        <div role="tabpanel" aria-label="表情包">
          <StickerPanel stickers={stickers} onSend={onSendSticker} />
        </div>
      )}
    </div>
  )
}
```

**3.4** `src/main/chat/prompt.ts`：

```ts
import type { Sticker } from '../../shared/types'
import { STICKER_PROMPT_LIMIT } from '../../shared/types'

export function buildStickerInstruction(stickers: Sticker[]): string {
  const names = Array.from(
    new Set(stickers.map((sticker) => sticker.name.trim()).filter(Boolean))
  ).slice(0, STICKER_PROMPT_LIMIT)

  if (names.length === 0) return ''

  return [
    '你可以用表情包表达情绪。',
    `可用表情包：${names.join('、')}。`,
    '需要时在回复中插入一个 [sticker:名称] 标记，名称必须来自上面的列表，每轮最多一个。'
  ].join('\n')
}
```

**3.5** `src/renderer/src/components/Composer.tsx`（整体替换）：

```tsx
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { Sticker } from '@shared/types'
import EmojiPicker from './EmojiPicker'

export interface ComposerProps {
  value: string
  disabled: boolean
  streaming: boolean
  stickers: Sticker[]
  onChange: (value: string) => void
  onSend: () => void
  onStop: () => void
  onSendSticker: (sticker: Sticker) => void
}

const LINE_HEIGHT = 28
const MAX_ROWS = 6
const MAX_HEIGHT = LINE_HEIGHT * MAX_ROWS

export default function Composer({
  value,
  disabled,
  streaming,
  stickers,
  onChange,
  onSend,
  onStop,
  onSendSticker
}: ComposerProps): JSX.Element {
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const emojiButtonRef = useRef<HTMLButtonElement>(null)
  const [pickerOpen, setPickerOpen] = useState(false)

  useEffect(() => {
    const element = textareaRef.current
    if (!element) return

    element.style.height = 'auto'
    const height = Math.min(element.scrollHeight || LINE_HEIGHT, MAX_HEIGHT)
    element.style.height = `${height}px`
    element.style.overflowY = element.scrollHeight > MAX_HEIGHT ? 'auto' : 'hidden'
  }, [value])

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>): void {
    if (event.key !== 'Enter' || event.shiftKey) return
    // 输入法组词期间的 Enter 只用于确认候选词
    if (event.nativeEvent.isComposing || event.keyCode === 229) return

    event.preventDefault()
    if (disabled || streaming || !value.trim()) return
    onSend()
  }

  function insertEmoji(char: string): void {
    const element = textareaRef.current
    const start = element?.selectionStart ?? value.length
    const end = element?.selectionEnd ?? value.length

    onChange(`${value.slice(0, start)}${char}${value.slice(end)}`)

    window.requestAnimationFrame(() => {
      element?.focus()
      const caret = start + char.length
      element?.setSelectionRange(caret, caret)
    })
  }

  function closePicker(): void {
    setPickerOpen(false)
    window.requestAnimationFrame(() => emojiButtonRef.current?.focus())
  }

  function sendSticker(sticker: Sticker): void {
    setPickerOpen(false)
    onSendSticker(sticker)
  }

  return (
    <div className="border-t border-line px-6 py-3">
      <div className="relative mx-auto max-w-[760px]">
        {pickerOpen && (
          <div className="absolute bottom-full left-0 mb-2 z-20">
            <EmojiPicker
              stickers={stickers}
              onPickEmoji={insertEmoji}
              onSendSticker={sendSticker}
              onClose={closePicker}
            />
          </div>
        )}

        <div className="flex items-end gap-2 rounded-lg border border-line-strong bg-elevated px-3 py-2">
          <button
            ref={emojiButtonRef}
            type="button"
            aria-label="表情与表情包"
            aria-expanded={pickerOpen}
            onClick={() => setPickerOpen((open) => !open)}
            className="shrink-0 self-end rounded px-1 pb-1 text-lg leading-6 text-ink-secondary hover:text-ink"
          >
            <span aria-hidden="true">☺</span>
          </button>

          <textarea
            ref={textareaRef}
            aria-label="消息输入"
            rows={1}
            value={value}
            disabled={disabled}
            onChange={(event) => onChange(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={
              disabled ? '先添加模型配置' : '输入消息，Enter 发送，Shift+Enter 换行'
            }
            className="max-h-[168px] flex-1 resize-none bg-transparent text-sm leading-7 outline-none placeholder:text-ink-tertiary disabled:cursor-not-allowed"
          />

          {streaming ? (
            <button
              type="button"
              onClick={onStop}
              aria-label="停止生成"
              className="shrink-0 rounded-md border border-line-strong px-3 py-1 text-xs text-ink-secondary hover:text-ink"
            >
              停止
            </button>
          ) : (
            <button
              type="button"
              onClick={onSend}
              disabled={disabled || !value.trim()}
              aria-label="发送"
              className="shrink-0 rounded-md bg-accent px-3 py-1 text-xs text-white disabled:cursor-not-allowed disabled:opacity-40"
            >
              发送
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
```

**3.6** `src/renderer/src/stores/chatStore.ts`

`ChatState` 在 `sendMessage` 之后新增：

```ts
  sendSticker: (sticker: Sticker) => Promise<void>
```

在 `sendMessage` 实现之后新增：

```ts
  sendSticker: async (sticker) => {
    const state = get()
    if (!state.activeProfile) {
      set({ settingsOpen: true })
      return
    }

    let current = state.current
    if (!current) {
      await get().createConversation()
      current = get().current
    }
    if (!current || get().streams[current.id]) return

    await runTurn({
      conversation: current,
      userMessage: {
        id: newId(),
        role: 'user',
        kind: 'sticker',
        content: sticker.name,
        sticker,
        personaId: current.personaId,
        status: 'done',
        createdAt: Date.now()
      },
      content: sticker.name,
      stickerId: sticker.id,
      truncateAt: current.messages.length
    })
  },
```

`TurnInput` 增加字段：

```ts
interface TurnInput {
  conversation: Conversation
  userMessage: ChatMessage
  content: string
  stickerId?: string
  truncateAt: number
}
```

`runTurn` 解构与请求体同步修改：

```ts
async function runTurn({
  conversation,
  userMessage,
  content,
  stickerId,
  truncateAt
}: TurnInput): Promise<void> {
```

```ts
    await window.api.sendChat({
      conversationId: conversation.id,
      userMessageId: userMessage.id,
      assistantMessageId,
      content,
      stickerId
    })
```

**3.7** `src/main/ipc.ts`

顶部补充：

```ts
import { buildStickerInstruction } from './chat/prompt'
import type { Sticker } from '../shared/types'
```

`ChatSendInput` 增加：

```ts
  stickerId?: string
```

`chat:send` 在 `const conversation = await repo.get(...)` 之后新增：

```ts
    const sticker = input.stickerId ? stickerService.resolve(input.stickerId) : null
    if (input.stickerId && !sticker) {
      throw new AppError('not_found', '表情包不存在')
    }
```

`repo.mutate` 内改成：

```ts
      applyUserMessage(draft, input, sticker)
```

标题推导改成：

```ts
      if (draft.title === DEFAULT_CONVERSATION_TITLE) {
        draft.title = deriveTitle({
          kind: sticker ? 'sticker' : 'text',
          content: input.content,
          stickerName: sticker?.name
        })
      }
```

上下文组装改成：

```ts
    const persona = configStore.getPersona(updated.personaId)
    const messages = buildContextMessages({
      messages: updated.messages,
      personaPrompt: persona?.systemPrompt,
      stickerInstruction: buildStickerInstruction(stickerService.list())
    })
```

`applyUserMessage` 整体替换为：

```ts
function applyUserMessage(
  conversation: Conversation,
  input: ChatSendInput,
  sticker: Sticker | null
): void {
  const index = conversation.messages.findIndex(
    (message) => message.id === input.userMessageId
  )

  if (index !== -1) {
    conversation.messages = conversation.messages.slice(0, index + 1)
    conversation.messages[index].content = input.content
    return
  }

  conversation.messages.push({
    id: input.userMessageId,
    role: 'user',
    kind: sticker ? 'sticker' : 'text',
    content: input.content,
    ...(sticker ? { sticker } : {}),
    personaId: conversation.personaId,
    status: 'done',
    createdAt: Date.now()
  })
}
```

注意：`stickerService` 已在 Task 9 的 `IpcDeps` 中注入，本任务直接使用，不要重复声明。

**3.8** `src/renderer/src/App.tsx` 的 `Composer` 增加两个 props：

```tsx
          stickers={store.stickers}
          onSendSticker={(sticker) => void store.sendSticker(sticker)}
```

最终形如：

```tsx
        <Composer
          value={store.draft}
          disabled={!store.activeProfile}
          streaming={Boolean(current && store.streams[current.id])}
          stickers={store.stickers}
          onChange={store.setDraft}
          onSend={() => void store.sendMessage(store.draft)}
          onStop={() => void store.stopGenerating()}
          onSendSticker={(sticker) => void store.sendSticker(sticker)}
        />
```

- [ ] **Step 4: 运行确认通过**

Run: `npx vitest run tests/unit/emoji.test.ts tests/unit/chat-prompt.test.ts tests/component/emoji-picker.test.tsx tests/component/composer.test.tsx`

Expected: PASS，emoji 9 例、prompt 3 例、picker 7 例、composer 10 例。

Run: `npm run typecheck`

Expected: 无类型错误。

- [ ] **Step 5: 提交**

```powershell
git add src/renderer/src/lib/emoji.ts src/renderer/src/components/EmojiPicker.tsx src/renderer/src/components/StickerPanel.tsx src/main/chat/prompt.ts src/renderer/src/components/Composer.tsx src/renderer/src/stores/chatStore.ts src/main/ipc.ts src/renderer/src/App.tsx tests/unit/emoji.test.ts tests/unit/chat-prompt.test.ts tests/component/emoji-picker.test.tsx tests/component/composer.test.tsx
git commit -m "feat: add emoji and sticker composer"
```

---

### Task 11: `[sticker:名称]` 解析与消息渲染

**Files:**
- Create: `src/shared/sticker.ts`
- Create: `src/renderer/src/lib/imageUrl.ts`
- Create: `src/renderer/src/components/ImageLightbox.tsx`
- Modify: `src/renderer/src/components/MessageItem.tsx`（整体替换）
- Test: `tests/unit/sticker-parse.test.ts`
- Test: `tests/component/message-sticker.test.tsx`
- Test: `tests/component/image-lightbox.test.tsx`

**说明：** 本任务把主进程注入的 `[sticker:名称]` 约定在渲染层落地：助手回复里的标记解析为表情包图片，用户表情包消息渲染为无气泡贴纸，`kind: 'image'` 消息渲染缩略图并可打开灯箱。

解析器放在 `src/shared/sticker.ts`，主进程与渲染层都能复用；渲染层通过 `@shared/sticker` 导入。`MessageItem` 直接从 `chatStore` 读取当前会话 id 与表情包列表，避免把这两个参数从 `App` → `MessageList` → `MessageItem` 逐层透传；组件测试通过 `useChatStore.setState()` 注入数据。

- [ ] **Step 1: 写失败测试**

新建 `tests/unit/sticker-parse.test.ts`：

```ts
import { describe, expect, it } from 'vitest'
import { parseStickerTokens } from '../../src/shared/sticker'
import type { Sticker } from '../../src/shared/types'

const sticker = (name: string): Sticker => ({
  id: `id:${name}`,
  name,
  source: 'builtin',
  file: `${name}.png`
})

const stickers = [sticker('微笑'), sticker('Smile')]

describe('parseStickerTokens', () => {
  it('没有标记时返回单个文本片段', () => {
    expect(parseStickerTokens('你好', { stickers })).toEqual([
      { type: 'text', text: '你好' }
    ])
  })

  it('把已知名称解析为表情包片段', () => {
    const result = parseStickerTokens('好的[sticker:微笑]收到', { stickers })

    expect(result).toHaveLength(3)
    expect(result[0]).toEqual({ type: 'text', text: '好的' })
    expect(result[1]).toMatchObject({ type: 'sticker', sticker: { name: '微笑' } })
    expect(result[2]).toEqual({ type: 'text', text: '收到' })
  })

  it('名称大小写不敏感并保留配置中的写法', () => {
    const result = parseStickerTokens('[sticker:smile]', { stickers })

    expect(result).toHaveLength(1)
    expect(result[0]).toMatchObject({ type: 'sticker', sticker: { name: 'Smile' } })
  })

  it('未知名称保持原样', () => {
    expect(parseStickerTokens('[sticker:未知]', { stickers })).toEqual([
      { type: 'text', text: '[sticker:未知]' }
    ])
  })

  it('跳过行内代码', () => {
    const text = '用 `[sticker:微笑]` 表示'
    expect(parseStickerTokens(text, { stickers })).toEqual([{ type: 'text', text }])
  })

  it('跳过围栏代码块', () => {
    const text = '```\n[sticker:微笑]\n```'
    expect(parseStickerTokens(text, { stickers })).toEqual([{ type: 'text', text }])
  })

  it('流式时缓冲未闭合的标记', () => {
    expect(parseStickerTokens('好的[sticker:微', { stickers, streaming: true })).toEqual([
      { type: 'text', text: '好的' }
    ])
  })

  it('流式缓冲超过 30 个字符时不再缓冲', () => {
    const text = `好的[sticker:${'微'.repeat(31)}`

    expect(parseStickerTokens(text, { stickers, streaming: true })).toEqual([
      { type: 'text', text }
    ])
  })

  it('流式缓冲遇到换行时不再缓冲', () => {
    const text = '好的[sticker:微\n下一行'

    expect(parseStickerTokens(text, { stickers, streaming: true })).toEqual([
      { type: 'text', text }
    ])
  })

  it('空字符串返回空数组', () => {
    expect(parseStickerTokens('', { stickers })).toEqual([])
  })
})
```

新建 `tests/component/message-sticker.test.tsx`：

```tsx
// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import MessageItem from '@renderer/components/MessageItem'
import { useChatStore } from '@renderer/stores/chatStore'
import type { ChatMessage, Sticker } from '@shared/types'

const sticker: Sticker = {
  id: 'builtin:smile',
  name: '微笑',
  source: 'builtin',
  file: 'smile.png'
}

const noop = (): void => {}

function message(overrides: Partial<ChatMessage> = {}): ChatMessage {
  return {
    id: 'm1',
    role: 'assistant',
    kind: 'text',
    content: '你好',
    status: 'done',
    createdAt: 1,
    ...overrides
  }
}

function renderMessage(overrides: Partial<ChatMessage> = {}): ReturnType<typeof render> {
  return render(
    <MessageItem
      message={message(overrides)}
      streaming={false}
      onRegenerate={noop}
      onEditAndResend={noop}
    />
  )
}

beforeEach(() => {
  useChatStore.setState({
    stickers: [sticker],
    current: {
      id: 'c1',
      title: '测试会话',
      createdAt: 1,
      updatedAt: 1,
      profileId: 'p1',
      personaId: null,
      messages: []
    }
  })
})

describe('MessageItem 表情包与图片', () => {
  it('用户表情包消息不渲染气泡', () => {
    const { container } = renderMessage({
      role: 'user',
      kind: 'sticker',
      content: sticker.name,
      sticker
    })

    expect(container.querySelector('.bg-accent-soft')).toBeNull()

    const image = screen.getByRole('img', { name: '微笑' })
    expect(image.getAttribute('src')).toBe('media://stickers/builtin/smile.png')
    expect(image.className).toContain('max-h-[160px]')
    expect(image.className).toContain('max-w-[160px]')
  })

  it('表情包消息不显示复制与编辑', () => {
    renderMessage({
      role: 'user',
      kind: 'sticker',
      content: sticker.name,
      sticker
    })

    expect(screen.queryByRole('button', { name: '复制消息' })).toBeNull()
    expect(screen.queryByRole('button', { name: '编辑并重发' })).toBeNull()
  })

  it('助手消息把已知标记渲染为表情包', () => {
    renderMessage({ content: '好的[sticker:微笑]' })

    expect(screen.getByText('好的')).not.toBeNull()

    const image = screen.getByRole('img', { name: '表情包 微笑' })
    expect(image.getAttribute('src')).toBe('media://stickers/builtin/smile.png')
    expect(image.className).toContain('max-h-[120px]')
    expect(image.className).toContain('max-w-[120px]')
  })

  it('助手消息保留未知标记的原文', () => {
    renderMessage({ content: '看这个[sticker:未知]' })

    expect(screen.getByText('看这个[sticker:未知]')).not.toBeNull()
    expect(screen.queryByRole('img')).toBeNull()
  })

  it('助手图片消息渲染缩略图', () => {
    renderMessage({
      kind: 'image',
      content: '',
      images: [
        {
          id: 'img1',
          file: 'img1.png',
          width: 512,
          height: 512,
          prompt: '一只猫',
          provider: 'openai'
        }
      ]
    })

    const image = screen.getByRole('img', { name: '一只猫' })
    expect(image.getAttribute('src')).toBe('media://images/c1/img1.png')
    expect(image.className).toContain('max-h-[512px]')
    expect(image.className).toContain('max-w-[512px]')
  })

  it('点击图片打开灯箱', () => {
    renderMessage({
      kind: 'image',
      content: '',
      images: [
        {
          id: 'img1',
          file: 'img1.png',
          width: 512,
          height: 512,
          prompt: '一只猫',
          provider: 'openai'
        }
      ]
    })

    fireEvent.click(screen.getByRole('button', { name: '查看图片 一只猫' }))

    expect(screen.getByRole('dialog', { name: '查看图片' })).not.toBeNull()
  })

  it('Esc 关闭灯箱并把焦点还给图片', () => {
    renderMessage({
      kind: 'image',
      content: '',
      images: [
        {
          id: 'img1',
          file: 'img1.png',
          width: 512,
          height: 512,
          prompt: '一只猫',
          provider: 'openai'
        }
      ]
    })

    const trigger = screen.getByRole('button', { name: '查看图片 一只猫' })
    fireEvent.click(trigger)
    fireEvent.keyDown(screen.getByRole('button', { name: '关闭图片' }), { key: 'Escape' })

    expect(screen.queryByRole('dialog', { name: '查看图片' })).toBeNull()
    expect(document.activeElement).toBe(trigger)
  })
})
```

新建 `tests/component/image-lightbox.test.tsx`：

```tsx
// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import ImageLightbox from '@renderer/components/ImageLightbox'

describe('ImageLightbox', () => {
  it('打开后焦点落在关闭按钮', () => {
    render(
      <ImageLightbox src="media://images/c1/a.png" alt="生成的图片" onClose={() => {}} />
    )

    expect(document.activeElement).toBe(screen.getByRole('button', { name: '关闭图片' }))
  })

  it('点击关闭按钮触发 onClose', () => {
    const onClose = vi.fn()
    render(<ImageLightbox src="media://images/c1/a.png" alt="生成的图片" onClose={onClose} />)

    fireEvent.click(screen.getByRole('button', { name: '关闭图片' }))

    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('按 Esc 触发 onClose', () => {
    const onClose = vi.fn()
    render(<ImageLightbox src="media://images/c1/a.png" alt="生成的图片" onClose={onClose} />)

    fireEvent.keyDown(screen.getByRole('dialog', { name: '查看图片' }), { key: 'Escape' })

    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
```

- [ ] **Step 2: 运行确认失败**

Run: `npx vitest run tests/unit/sticker-parse.test.ts tests/component/message-sticker.test.tsx tests/component/image-lightbox.test.tsx`

Expected: FAIL，提示找不到 `src/shared/sticker` 与 `@renderer/components/ImageLightbox`。

- [ ] **Step 3: 实现**

**3.1** 新建 `src/shared/sticker.ts`：

```ts
import type { Sticker } from './types'

export type StickerSegment =
  | { type: 'text'; text: string }
  | { type: 'sticker'; sticker: Sticker }

export interface ParseStickerOptions {
  stickers: Sticker[]
  streaming?: boolean
}

const STICKER_OPEN = '[sticker:'
const STICKER_PENDING_MAX = 30
const STICKER_PATTERN = /(```[\s\S]*?```|`[^`\n]*`)|\[sticker:([^\]\n]{1,32})\]/gi

/**
 * 流式输出时，末尾可能只收到 `[sticker:微`。
 * 未闭合且不超过 30 个字符、且没有换行时先隐藏，避免半截标记闪烁。
 */
function stripPendingMarker(text: string): string {
  const index = text.toLowerCase().lastIndexOf(STICKER_OPEN)
  if (index === -1) return text

  const rest = text.slice(index + STICKER_OPEN.length)
  if (rest.includes(']') || rest.includes('\n') || rest.length > STICKER_PENDING_MAX) {
    return text
  }

  return text.slice(0, index)
}

export function parseStickerTokens(
  text: string,
  { stickers, streaming = false }: ParseStickerOptions
): StickerSegment[] {
  if (!text) return []

  const source = streaming ? stripPendingMarker(text) : text
  const byName = new Map(
    stickers.map((sticker) => [sticker.name.trim().toLowerCase(), sticker])
  )

  const segments: StickerSegment[] = []
  let cursor = 0
  let match: RegExpExecArray | null

  STICKER_PATTERN.lastIndex = 0
  while ((match = STICKER_PATTERN.exec(source)) !== null) {
    const name = match[2]?.trim()
    const sticker = name ? byName.get(name.toLowerCase()) : undefined

    // 围栏代码块、行内代码与未知名称都按普通文本处理
    if (!sticker) continue

    if (match.index > cursor) {
      segments.push({ type: 'text', text: source.slice(cursor, match.index) })
    }
    segments.push({ type: 'sticker', sticker })
    cursor = match.index + match[0].length
  }

  if (cursor < source.length) {
    segments.push({ type: 'text', text: source.slice(cursor) })
  }

  return segments
}
```

**3.2** 新建 `src/renderer/src/lib/imageUrl.ts`：

```ts
import type { ImageAttachment } from '@shared/types'

export function imageUrl(conversationId: string, image: ImageAttachment): string {
  return `media://images/${encodeURIComponent(conversationId)}/${encodeURIComponent(image.file)}`
}
```

**3.3** 新建 `src/renderer/src/components/ImageLightbox.tsx`：

```tsx
import { useEffect, useRef } from 'react'

export interface ImageLightboxProps {
  src: string
  alt: string
  onClose: () => void
}

export default function ImageLightbox({
  src,
  alt,
  onClose
}: ImageLightboxProps): JSX.Element {
  const closeRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    closeRef.current?.focus()
  }, [])

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-6">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="查看图片"
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.stopPropagation()
            onClose()
          }
        }}
        className="relative max-h-full max-w-full"
      >
        <img
          src={src}
          alt={alt}
          className="max-h-[85vh] max-w-[85vw] rounded-lg object-contain"
        />
        <button
          ref={closeRef}
          type="button"
          aria-label="关闭图片"
          onClick={onClose}
          className="absolute right-2 top-2 rounded-md bg-black/60 px-2 py-1 text-xs text-white"
        >
          关闭
        </button>
      </div>
    </div>
  )
}
```

**3.4** 整体替换 `src/renderer/src/components/MessageItem.tsx`：

```tsx
import { useRef, useState, type MouseEvent } from 'react'
import type { ChatMessage, ImageAttachment } from '@shared/types'
import { parseStickerTokens } from '@shared/sticker'
import { useChatStore } from '@renderer/stores/chatStore'
import Markdown from './Markdown'
import ImageLightbox from './ImageLightbox'
import { imageUrl } from '../lib/imageUrl'
import { stickerUrl } from '../lib/stickerUrl'

export interface MessageItemProps {
  message: ChatMessage
  streaming: boolean
  onRegenerate: (messageId: string) => void
  onEditAndResend: (messageId: string, content: string) => void
}

const ACTION_CLASS = 'rounded px-1.5 py-0.5 hover:bg-accent-soft/60 hover:text-ink'

export default function MessageItem({
  message,
  streaming,
  onRegenerate,
  onEditAndResend
}: MessageItemProps): JSX.Element {
  const [copied, setCopied] = useState(false)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(message.content)
  const [preview, setPreview] = useState<{ src: string; alt: string } | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const stickers = useChatStore((state) => state.stickers)
  const conversationId = useChatStore((state) => state.current?.id ?? '')

  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(message.content)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      setCopied(false)
    }
  }

  function startEditing(): void {
    setDraft(message.content)
    setEditing(true)
  }

  function submitEdit(): void {
    const text = draft.trim()
    if (!text) return

    setEditing(false)
    onEditAndResend(message.id, text)
  }

  function openPreview(event: MouseEvent<HTMLButtonElement>, image: ImageAttachment): void {
    triggerRef.current = event.currentTarget
    setPreview({
      src: imageUrl(conversationId, image),
      alt: image.prompt || '生成的图片'
    })
  }

  function closePreview(): void {
    setPreview(null)
    triggerRef.current?.focus()
  }

  if (message.role === 'user') {
    if (message.kind === 'sticker' && message.sticker) {
      return (
        <article data-role="user" aria-label="我的消息" className="flex justify-end">
          <img
            src={stickerUrl(message.sticker)}
            alt={message.sticker.name}
            className="max-h-[160px] max-w-[160px] rounded-lg"
          />
        </article>
      )
    }

    return (
      <article data-role="user" aria-label="我的消息" className="group flex justify-end">
        <div className="flex max-w-[80%] flex-col items-end gap-1">
          {editing ? (
            <div className="w-[420px] max-w-full rounded-lg border border-line-strong bg-elevated p-2">
              <textarea
                aria-label="编辑消息"
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                rows={3}
                className="w-full resize-none bg-transparent px-1 text-sm leading-7 outline-none"
              />
              <div className="mt-1 flex justify-end gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => setEditing(false)}
                  className="rounded-md border border-line-strong px-2 py-1 text-ink-secondary"
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={submitEdit}
                  disabled={!draft.trim()}
                  className="rounded-md bg-accent px-2 py-1 text-white disabled:opacity-40"
                >
                  重发
                </button>
              </div>
            </div>
          ) : (
            <div className="whitespace-pre-wrap break-words rounded-lg bg-accent-soft px-3.5 py-2 text-sm leading-7">
              {message.content}
            </div>
          )}

          {!editing && message.status !== 'streaming' && (
            <div className="flex gap-1 text-xs text-ink-tertiary opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
              <button
                type="button"
                onClick={() => void copy()}
                aria-label="复制消息"
                className={ACTION_CLASS}
              >
                {copied ? '已复制' : '复制'}
              </button>
              <button
                type="button"
                onClick={startEditing}
                aria-label="编辑并重发"
                className={ACTION_CLASS}
              >
                编辑并重发
              </button>
            </div>
          )}
        </div>
      </article>
    )
  }

  const segments = parseStickerTokens(message.content, { stickers, streaming })

  return (
    <article data-role="assistant" aria-label="助手消息" className="group serif text-sm leading-7">
      {message.images?.map((image) => (
        <button
          key={image.id}
          type="button"
          aria-label={`查看图片 ${image.prompt || image.file}`}
          onClick={(event) => openPreview(event, image)}
          className="mb-2 block max-w-full"
        >
          <img
            src={imageUrl(conversationId, image)}
            alt={image.prompt || '生成的图片'}
            className="max-h-[512px] max-w-[512px] rounded-lg border border-line"
          />
        </button>
      ))}

      {segments.map((segment, index) =>
        segment.type === 'text' ? (
          <Markdown key={`text-${index}`} content={segment.text} />
        ) : (
          <img
            key={`sticker-${index}`}
            src={stickerUrl(segment.sticker)}
            alt={`表情包 ${segment.sticker.name}`}
            className="inline-block max-h-[120px] max-w-[120px] align-middle"
          />
        )
      )}

      {streaming && (
        <span data-testid="stream-cursor" aria-hidden="true" className="stream-cursor" />
      )}

      {message.status === 'aborted' && (
        <p className="mt-1 text-xs text-ink-tertiary">已停止</p>
      )}

      {message.status === 'error' && message.error && (
        <p role="alert" className="mt-1 text-xs text-danger">
          {message.error.message}
        </p>
      )}

      {!streaming && (
        <div className="mt-1 flex gap-1 text-xs text-ink-tertiary opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
          {message.content && (
            <button
              type="button"
              onClick={() => void copy()}
              aria-label="复制消息"
              className={ACTION_CLASS}
            >
              {copied ? '已复制' : '复制'}
            </button>
          )}
          <button
            type="button"
            onClick={() => onRegenerate(message.id)}
            aria-label="重新生成"
            className={ACTION_CLASS}
          >
            重新生成
          </button>
        </div>
      )}

      {preview && (
        <ImageLightbox src={preview.src} alt={preview.alt} onClose={closePreview} />
      )}
    </article>
  )
}
```

**说明：**
- `MessageList` 与 `App.tsx` 无需改动；`MessageItem` 自行从 `chatStore` 取 `current.id` 与 `stickers`。
- 用户表情包消息没有复制与编辑操作，符合设计文档 8.2。
- 助手消息按 `parseStickerTokens` 结果拆分渲染：文本片段仍走 `Markdown`，表情包片段渲染为最大 120×120 的内联图片。
- 流式输出时未闭合的 `[sticker:` 会被解析器隐藏，光标逻辑保持原样。

- [ ] **Step 4: 运行确认通过**

Run: `npx vitest run tests/unit/sticker-parse.test.ts tests/component/message-sticker.test.tsx tests/component/image-lightbox.test.tsx`

Expected: PASS，解析 10 例、消息渲染 7 例、灯箱 3 例。

Run: `npx vitest run tests/component/message-item.test.tsx tests/component/message-list.test.tsx`

Expected: PASS，原有消息用例无回归。

Run: `npm run typecheck`

Expected: 无类型错误。

- [ ] **Step 5: 提交**

```powershell
git add src/shared/sticker.ts src/renderer/src/lib/imageUrl.ts src/renderer/src/components/ImageLightbox.tsx src/renderer/src/components/MessageItem.tsx tests/unit/sticker-parse.test.ts tests/component/message-sticker.test.tsx tests/component/image-lightbox.test.tsx
git commit -m "feat: render sticker tokens and image attachments"
```

---

### Task 12: 生图编排 IPC

**Files:**
- Create: `src/main/image/service.ts`
- Modify: `src/main/ipc.ts`
- Modify: `src/main/index.ts`
- Modify: `src/preload/index.ts`
- Test: `tests/unit/image-service.test.ts`

**说明：**

- 设计文档 7.7 要求主进程先落盘用户与助手两条 `kind: 'image'` 消息，再读取生图配置。本任务只在主进程补上这条链路；渲染层的乐观插入与事件订阅在 Task 13 接入。
- 事件载荷沿用 Task 1 的 `ImageDonePayload`（单张 `image`）。第一版固定 `n: 1`，与设计文档的 `images: ImageAttachment[]` 只含一个元素等价；`image:progress` 额外带 `phase` 文案，渲染层可直接展示；`image:error` 不带 `content`，因为图片回合的助手消息没有流式文本。
- 生成超时在 `ImageService` 内统一兜底：即使适配器忽略 `AbortSignal`，也不会让任务永远悬挂。SD WebUI / ComfyUI 的 `interrupt` 由停止动作触发。
- 文本与生图共用全局单任务锁：`chat:send` 检查 `imageService.isBusy()`，`image:generate` 检查 `activeTask`。

- [ ] **Step 1: 写失败测试**

`tests/unit/image-service.test.ts`：

```ts
import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ImageService } from '../../src/main/image/service'
import type { ImageAdapter } from '../../src/main/image/types'
import { AppError } from '../../src/main/errors'
import { ConversationRepo } from '../../src/main/storage/conversations'
import type {
  ImageDonePayload,
  ImageErrorPayload,
  ImageGenerateInput,
  ImageProfileSecret,
  ImageProgressPayload
} from '../../src/shared/types'

interface CapturedEvent {
  channel: string
  payload: unknown
}

const profileSecret: ImageProfileSecret = {
  provider: 'openai',
  baseUrl: 'https://api.example.com/v1',
  model: 'gpt-image-1',
  apiKey: 'sk-test',
  width: 512,
  height: 512,
  steps: 20
}

const configReader = {
  getActiveImageProfileView: () => ({ id: 'img-1' }),
  getImageProfileSecret: () => profileSecret
}

function pngStub(width = 512, height = 512): Buffer {
  const buffer = Buffer.alloc(33)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buffer, 0)
  buffer.writeUInt32BE(13, 8)
  buffer.write('IHDR', 12, 'ascii')
  buffer.writeUInt32BE(width, 16)
  buffer.writeUInt32BE(height, 20)
  return buffer
}

function createAdapterMock(overrides: Partial<ImageAdapter> = {}): ImageAdapter {
  return {
    generate: async ({ onProgress }) => {
      onProgress?.(20, '生成中')
      onProgress?.(100, '完成')
      return { png: pngStub(), width: 512, height: 512 }
    },
    testConnection: async () => ({ ok: true, message: '连接成功' }),
    interrupt: async () => undefined,
    ...overrides
  }
}

function pendingAdapter(interrupt = vi.fn(async () => undefined)): ImageAdapter {
  return createAdapterMock({
    interrupt,
    generate: ({ signal }) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => {
          const error = new Error('Aborted')
          error.name = 'AbortError'
          reject(error)
        })
      })
  })
}

let dir: string
let repo: ConversationRepo
let events: CapturedEvent[]

function createService(options: {
  adapter: ImageAdapter
  config?: {
    getActiveImageProfileView: () => { id: string } | null
    getImageProfileSecret: (id: string) => ImageProfileSecret | null
  }
  isChatBusy?: () => boolean
  timeoutMs?: number
}): ImageService {
  return new ImageService({
    config: options.config ?? configReader,
    repo,
    imagesRoot: join(dir, 'images'),
    emit: (channel, payload) => events.push({ channel, payload }),
    createAdapter: () => options.adapter,
    isChatBusy: options.isChatBusy,
    timeoutMs: options.timeoutMs ?? 2_000
  })
}

function inputOf(
  conversationId: string,
  userMessageId = 'u1',
  assistantMessageId = 'a1'
): ImageGenerateInput {
  return {
    conversationId,
    userMessageId,
    assistantMessageId,
    prompt: '一只橘猫趴在窗台上'
  }
}

function progressEvents(): ImageProgressPayload[] {
  return events
    .filter((event) => event.channel === 'image:progress')
    .map((event) => event.payload as ImageProgressPayload)
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'aichat-image-service-'))
  repo = new ConversationRepo(dir)
  await repo.init()
  events = []
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('ImageService', () => {
  it('生成成功后落盘 PNG 并更新助手消息', async () => {
    const service = createService({ adapter: createAdapterMock() })
    const conversation = await repo.create('profile-1', null)

    await service.generate(inputOf(conversation.id))
    await service.whenIdle()

    const stored = await repo.get(conversation.id)
    expect(stored.messages.map((message) => message.id)).toEqual(['u1', 'a1'])
    expect(stored.messages[0]).toMatchObject({
      role: 'user',
      kind: 'image',
      content: '一只橘猫趴在窗台上',
      status: 'done'
    })
    expect(stored.messages[1].status).toBe('done')
    expect(stored.messages[1].images).toHaveLength(1)

    const image = stored.messages[1].images![0]
    expect(image).toMatchObject({
      width: 512,
      height: 512,
      prompt: '一只橘猫趴在窗台上',
      provider: 'openai',
      model: 'gpt-image-1'
    })
    expect(image.file).toBe(`${image.id}.png`)

    const bytes = await readFile(join(dir, 'images', conversation.id, image.file))
    expect(bytes.equals(pngStub())).toBe(true)

    const done = events.find((event) => event.channel === 'image:done')
      ?.payload as ImageDonePayload
    expect(done).toEqual({
      conversationId: conversation.id,
      messageId: 'a1',
      image
    })
  })

  it('把适配器进度映射为 image:progress 事件', async () => {
    const service = createService({ adapter: createAdapterMock() })
    const conversation = await repo.create('profile-1', null)

    await service.generate(inputOf(conversation.id))
    await service.whenIdle()

    const progress = progressEvents()
    expect(progress[0]).toMatchObject({ progress: 0, phase: '准备中' })
    expect(progress).toContainEqual({
      conversationId: conversation.id,
      messageId: 'a1',
      progress: 20,
      phase: '生成中'
    })
    expect(progress).toContainEqual({
      conversationId: conversation.id,
      messageId: 'a1',
      progress: 100,
      phase: '完成'
    })
  })

  it('首条生图提示词会写入会话标题', async () => {
    const service = createService({ adapter: createAdapterMock() })
    const conversation = await repo.create('profile-1', null)

    await service.generate(inputOf(conversation.id))
    await service.whenIdle()

    const stored = await repo.get(conversation.id)
    expect(stored.title).toBe('一只橘猫趴在窗台上')
  })

  it('适配器错误写入消息并发 image:error', async () => {
    const adapter = createAdapterMock({
      generate: async () => {
        throw new AppError('rate_limit', '请求过于频繁，请稍后再试')
      }
    })
    const service = createService({ adapter })
    const conversation = await repo.create('profile-1', null)

    await service.generate(inputOf(conversation.id))
    await service.whenIdle()

    const stored = await repo.get(conversation.id)
    expect(stored.messages[1].status).toBe('error')
    expect(stored.messages[1].error).toEqual({
      code: 'rate_limit',
      message: '请求过于频繁，请稍后再试'
    })

    const error = events.find((event) => event.channel === 'image:error')
      ?.payload as ImageErrorPayload
    expect(error).toEqual({
      conversationId: conversation.id,
      messageId: 'a1',
      code: 'rate_limit',
      message: '请求过于频繁，请稍后再试'
    })
  })

  it('返回非 PNG 数据时标记失败且不落盘', async () => {
    const adapter = createAdapterMock({
      generate: async () => ({
        png: Buffer.from('not a png'),
        width: 512,
        height: 512
      })
    })
    const service = createService({ adapter })
    const conversation = await repo.create('profile-1', null)

    await service.generate(inputOf(conversation.id))
    await service.whenIdle()

    const stored = await repo.get(conversation.id)
    expect(stored.messages[1].status).toBe('error')
    expect(stored.messages[1].error?.message).toBe('生图服务返回的不是有效 PNG')
    await expect(readdir(join(dir, 'images', conversation.id))).rejects.toThrow()
  })

  it('停止时中断适配器并把消息标记为 aborted', async () => {
    const interrupt = vi.fn(async () => undefined)
    const service = createService({ adapter: pendingAdapter(interrupt) })
    const conversation = await repo.create('profile-1', null)

    await service.generate(inputOf(conversation.id))
    await service.abort(conversation.id)
    await service.whenIdle()

    expect(interrupt).toHaveBeenCalledWith(profileSecret)

    const stored = await repo.get(conversation.id)
    expect(stored.messages[1].status).toBe('aborted')
    expect(stored.messages[1].images).toEqual([])

    const error = events.find((event) => event.channel === 'image:error')
      ?.payload as ImageErrorPayload
    expect(error).toMatchObject({ code: 'aborted' })
    expect(service.isBusy()).toBe(false)
  })

  it('生成期间再次提交被拒绝，完成后释放锁', async () => {
    const service = createService({ adapter: pendingAdapter() })
    const conversation = await repo.create('profile-1', null)

    await service.generate(inputOf(conversation.id))
    await expect(
      service.generate(inputOf(conversation.id, 'u2', 'a2'))
    ).rejects.toMatchObject({
      code: 'server',
      message: '请先停止当前生成'
    })

    await service.abort(conversation.id)
    await service.whenIdle()
    expect(service.isBusy()).toBe(false)
  })

  it('文本生成进行中时拒绝生图', async () => {
    const service = createService({
      adapter: createAdapterMock(),
      isChatBusy: () => true
    })
    const conversation = await repo.create('profile-1', null)

    await expect(service.generate(inputOf(conversation.id))).rejects.toMatchObject({
      code: 'server',
      message: '请先停止当前生成'
    })
  })

  it('没有激活的生图配置时提示先添加', async () => {
    const service = createService({
      adapter: createAdapterMock(),
      config: {
        getActiveImageProfileView: () => null,
        getImageProfileSecret: () => null
      }
    })
    const conversation = await repo.create('profile-1', null)

    await expect(service.generate(inputOf(conversation.id))).rejects.toMatchObject({
      code: 'not_found',
      message: '请先添加生图配置'
    })
  })

  it('适配器忽略中止信号时由服务超时兜底', async () => {
    const service = createService({
      adapter: createAdapterMock({
        generate: () => new Promise(() => undefined)
      }),
      timeoutMs: 30
    })
    const conversation = await repo.create('profile-1', null)

    await service.generate(inputOf(conversation.id))
    await service.whenIdle()

    const stored = await repo.get(conversation.id)
    expect(stored.messages[1].status).toBe('error')
    expect(stored.messages[1].error).toEqual({
      code: 'server',
      message: '生图超时，请稍后重试'
    })

    const error = events.find((event) => event.channel === 'image:error')
      ?.payload as ImageErrorPayload
    expect(error).toMatchObject({
      code: 'server',
      message: '生图超时，请稍后重试'
    })
  })

  it('PNG 写入失败时返回磁盘错误', async () => {
    const service = createService({ adapter: createAdapterMock() })
    const conversation = await repo.create('profile-1', null)
    const imagesRoot = join(dir, 'images')
    await rm(imagesRoot, { recursive: true, force: true })
    await (await import('node:fs/promises')).writeFile(imagesRoot, 'blocked')

    await service.generate(inputOf(conversation.id))
    await service.whenIdle()

    const stored = await repo.get(conversation.id)
    expect(stored.messages[1].status).toBe('error')
    expect(stored.messages[1].error?.message).toBe('图片保存失败，请检查磁盘空间')
    await stat(imagesRoot)
  })
})
```

- [ ] **Step 2: 运行确认失败**

Run: `npx vitest run tests/unit/image-service.test.ts`

Expected: FAIL，提示找不到 `src/main/image/service`。

- [ ] **Step 3: 实现**

**3.1** `src/main/image/service.ts`：

```ts
import { randomUUID } from 'node:crypto'
import { rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  DEFAULT_CONVERSATION_TITLE,
  IMAGE_TIMEOUT_MS,
  type ChatMessage,
  type Conversation,
  type ImageAttachment,
  type ImageDonePayload,
  type ImageErrorPayload,
  type ImageGenerateInput,
  type ImageProfileSecret,
  type ImageProgressPayload,
  type ImageProvider
} from '../../shared/types'
import { AppError, mapFetchError } from '../errors'
import { deriveTitle } from '../chat/title'
import { ensureDir, removeIfExists } from '../storage/fs'
import type { ConversationRepo } from '../storage/conversations'
import { assertPng } from './png'
import { createAdapter } from './index'
import type { ImageAdapter } from './types'

export interface ImageConfigReader {
  getActiveImageProfileView(): { id: string } | null
  getImageProfileSecret(id: string): ImageProfileSecret | null
}

export interface ImageServiceDeps {
  config: ImageConfigReader
  repo: Pick<ConversationRepo, 'mutate'>
  imagesRoot: string
  emit: (channel: string, payload: unknown) => void
  createAdapter?: (provider: ImageProvider) => ImageAdapter
  isChatBusy?: () => boolean
  timeoutMs?: number
}

interface ActiveImageTask {
  conversationId: string
  messageId: string
  controller: AbortController
  profile: ImageProfileSecret
  adapter: ImageAdapter
}

function applyImageTurn(
  conversation: Conversation,
  input: ImageGenerateInput
): void {
  const now = Date.now()
  const index = conversation.messages.findIndex(
    (message) => message.id === input.userMessageId
  )

  const userMessage: ChatMessage = {
    id: input.userMessageId,
    role: 'user',
    kind: 'image',
    content: input.prompt,
    personaId: conversation.personaId,
    status: 'done',
    createdAt: index === -1 ? now : conversation.messages[index].createdAt
  }
  const assistantMessage: ChatMessage = {
    id: input.assistantMessageId,
    role: 'assistant',
    kind: 'image',
    content: '',
    images: [],
    personaId: conversation.personaId,
    status: 'streaming',
    createdAt: now
  }

  if (index === -1) {
    conversation.messages.push(userMessage, assistantMessage)
  } else {
    conversation.messages = [
      ...conversation.messages.slice(0, index),
      userMessage,
      assistantMessage
    ]
  }

  if (conversation.title === DEFAULT_CONVERSATION_TITLE) {
    conversation.title = deriveTitle({ kind: 'text', content: input.prompt })
  }
}

export class ImageService {
  private active: ActiveImageTask | null = null
  private task: Promise<void> | null = null

  constructor(private readonly deps: ImageServiceDeps) {}

  isBusy(): boolean {
    return this.active !== null
  }

  busyConversationId(): string | null {
    return this.active?.conversationId ?? null
  }

  async whenIdle(): Promise<void> {
    const task = this.task
    if (task) await task
  }

  async generate(input: ImageGenerateInput): Promise<{ ok: true }> {
    if (this.active || this.deps.isChatBusy?.()) {
      throw new AppError('server', '请先停止当前生成')
    }

    const view = this.deps.config.getActiveImageProfileView()
    const profile = view
      ? this.deps.config.getImageProfileSecret(view.id)
      : null
    if (!profile) throw new AppError('not_found', '请先添加生图配置')

    const prompt = input.prompt.trim()
    if (!prompt) throw new AppError('server', '请输入生图提示词')

    const adapter =
      this.deps.createAdapter?.(profile.provider) ??
      createAdapter(profile.provider)
    const controller = new AbortController()

    this.active = {
      conversationId: input.conversationId,
      messageId: input.assistantMessageId,
      controller,
      profile,
      adapter
    }

    try {
      await this.deps.repo.mutate(input.conversationId, (draft) => {
        applyImageTurn(draft, { ...input, prompt })
      })
    } catch (error) {
      this.active = null
      throw error
    }

    this.task = this.run(
      { ...input, prompt },
      profile,
      adapter,
      controller
    ).finally(() => {
      this.active = null
      this.task = null
    })

    return { ok: true }
  }

  async abort(conversationId: string): Promise<{ ok: true }> {
    const active = this.active
    if (!active || active.conversationId !== conversationId) return { ok: true }

    active.controller.abort()
    try {
      await active.adapter.interrupt(active.profile)
    } catch {
      // 停止接口失败不阻断本地中止
    }
    return { ok: true }
  }

  private progress(
    conversationId: string,
    messageId: string,
    progress: number,
    phase: string
  ): void {
    this.deps.emit('image:progress', {
      conversationId,
      messageId,
      progress: Math.max(0, Math.min(100, Math.round(progress))),
      phase
    } satisfies ImageProgressPayload)
  }

  private async run(
    input: ImageGenerateInput,
    profile: ImageProfileSecret,
    adapter: ImageAdapter,
    controller: AbortController
  ): Promise<void> {
    const { conversationId, messageId } = input
    const negativePrompt =
      input.negativePrompt?.trim() || profile.negativePrompt
    const timeoutMs = this.deps.timeoutMs ?? IMAGE_TIMEOUT_MS
    let timedOut = false
    let timer: NodeJS.Timeout | undefined

    this.progress(conversationId, messageId, 0, '准备中')

    try {
      const generation = adapter.generate({
        profile,
        prompt: input.prompt,
        negativePrompt,
        signal: controller.signal,
        onProgress: (progress, phase) => {
          this.progress(conversationId, messageId, progress, phase)
        }
      })
      generation.catch(() => undefined)

      const timeout = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          timedOut = true
          controller.abort()
          reject(new AppError('server', '生图超时，请稍后重试'))
        }, timeoutMs)
      })

      const result = await Promise.race([generation, timeout])
      const size = assertPng(result.png)
      const image = await this.saveImage(
        conversationId,
        input.prompt,
        negativePrompt,
        profile,
        result.png,
        size
      )

      await this.persist(conversationId, (draft) => {
        const message = draft.messages.find((item) => item.id === messageId)
        if (!message) return
        message.images = [image]
        message.status = 'done'
        message.error = undefined
      })

      this.deps.emit('image:done', {
        conversationId,
        messageId,
        image
      } satisfies ImageDonePayload)
    } catch (error) {
      const appError = timedOut
        ? new AppError('server', '生图超时，请稍后重试')
        : mapFetchError(error)
      const status = appError.code === 'aborted' ? 'aborted' : 'error'

      await this.persist(conversationId, (draft) => {
        const message = draft.messages.find((item) => item.id === messageId)
        if (!message) return
        message.status = status
        message.error =
          status === 'error'
            ? { code: appError.code, message: appError.message }
            : undefined
      })

      this.deps.emit('image:error', {
        conversationId,
        messageId,
        code: appError.code,
        message: appError.message
      } satisfies ImageErrorPayload)
    } finally {
      if (timer) clearTimeout(timer)
    }
  }

  private async saveImage(
    conversationId: string,
    prompt: string,
    negativePrompt: string | undefined,
    profile: ImageProfileSecret,
    png: Buffer,
    size: { width: number; height: number }
  ): Promise<ImageAttachment> {
    const imageId = randomUUID()
    const file = `${imageId}.png`
    const dir = join(this.deps.imagesRoot, conversationId)
    const target = join(dir, file)
    const tmp = `${target}.tmp`

    try {
      await ensureDir(dir)
      await writeFile(tmp, png)
      await rename(tmp, target)
    } catch {
      await removeIfExists(tmp)
      throw new AppError('server', '图片保存失败，请检查磁盘空间')
    }

    return {
      id: imageId,
      file,
      width: size.width,
      height: size.height,
      prompt,
      negativePrompt,
      provider: profile.provider,
      model: profile.model
    }
  }

  private async persist(
    conversationId: string,
    fn: (draft: Conversation) => void
  ): Promise<void> {
    try {
      await this.deps.repo.mutate(conversationId, fn)
    } catch {
      // 会话可能已被删除，落盘失败不影响事件收尾
    }
  }
}
```

**3.2** `src/main/ipc.ts`

顶部补充：

```ts
import { ImageService } from './image/service'
```

类型导入中加入 `ImageGenerateInput`。

`IpcDeps` 增加 `imagesRoot`：

```ts
export interface IpcDeps {
  configStore: ConfigStore
  repo: ConversationRepo
  chatService: ChatService
  stickerService: StickerService
  imagesRoot: string
  getWindow: () => BrowserWindow | null
  onTurnComplete?: (conversationId: string) => void
}
```

在 `const send = ...` 之后创建服务：

```ts
  const imageService = new ImageService({
    config: configStore,
    repo,
    imagesRoot: deps.imagesRoot,
    emit: send,
    isChatBusy: () => activeTask !== null
  })
```

把 `chat:send` 的忙锁判断改为：

```ts
    if (activeTask || imageService.isBusy()) {
      throw new AppError('server', '请先停止当前生成')
    }
```

`conversation:delete` 开头改为：

```ts
    if (activeTask?.conversationId === id) activeTask.controller.abort()
    if (imageService.busyConversationId() === id) await imageService.abort(id)
```

在 `chat:send` 之后新增：

```ts
  ipcMain.handle(
    'image:generate',
    (_event, input: ImageGenerateInput) => imageService.generate(input)
  )

  ipcMain.handle(
    'image:abort',
    (_event, { conversationId }: { conversationId: string }) =>
      imageService.abort(conversationId)
  )
```

**3.3** `src/main/index.ts`

`registerIpc` 调用增加 `imagesRoot`（保留 Task 9 创建的 `stickerService`）：

```ts
  registerIpc({
    configStore,
    repo,
    chatService: new ChatService(),
    stickerService: new StickerService(stickersDir, builtinStickersDir, configStore),
    imagesRoot: imagesDir,
    getWindow: () => mainWindow
  })
```

**3.4** `src/preload/index.ts`

在 `onChatError` 之后新增：

```ts
  generateImage: (input) => ipcRenderer.invoke('image:generate', input),
  abortImage: (conversationId) =>
    ipcRenderer.invoke('image:abort', { conversationId }),
  onImageProgress: (callback) => subscribe('image:progress', callback),
  onImageDone: (callback) => subscribe('image:done', callback),
  onImageError: (callback) => subscribe('image:error', callback)
```

**说明：**

- `ImageService.generate` 在第一个 `await` 之前占住 `active`，避免连续两次 IPC 调用同时通过忙锁检查。
- 超时用 `Promise.race` 兜底，并对适配器 Promise 挂一个空 `catch`，避免超时后产生未处理的拒绝。
- 写入失败时 `removeIfExists(tmp)` 清理半成品；`persist` 吞掉「会话已删除」错误，保证 `image:error` 仍能发到渲染层。
- `image:generate` 立即返回 `{ ok: true }`，真正的结果通过 `image:progress` / `image:done` / `image:error` 回传，与 `chat:send` 的模式一致。

- [ ] **Step 4: 运行确认通过**

Run: `npx vitest run tests/unit/image-service.test.ts`

Expected: PASS，11 个用例通过。

Run: `npx vitest run tests/unit/image-config.test.ts tests/unit/image-adapters.test.ts`

Expected: PASS，生图配置与适配器用例无回归。

Run: `npm run typecheck`

Expected: 无类型错误。

- [ ] **Step 5: 提交**

```powershell
git add src/main/image/service.ts src/main/ipc.ts src/main/index.ts src/preload/index.ts tests/unit/image-service.test.ts
git commit -m "feat: orchestrate image generation in main process"
```

---

### Task 13: 渲染层生图流程

**Files:**
- Modify: `src/shared/types.ts`
- Modify: `src/preload/index.ts`
- Modify: `src/main/ipc.ts`
- Modify: `src/renderer/src/stores/chatStore.ts`
- Modify: `src/renderer/src/components/EmojiPicker.tsx`
- Modify: `src/renderer/src/components/Composer.tsx`
- Modify: `src/renderer/src/components/MessageItem.tsx`
- Modify: `src/renderer/src/App.tsx`
- Test: `tests/unit/chat-store-image.test.ts`
- Test: `tests/component/image-turn.test.tsx`

**说明：**

- 设计文档 8.2 / 8.3：输入区「对话 / 生图」分段切换、`/image ` 前缀、生图骨架与进度、停止、完成后的元信息与三个操作、失败与停止的重试。
- 主进程已在 Task 12 落下两条 `kind: 'image'` 消息；渲染层保留乐观插入，主进程的 `applyImageTurn` 用相同的 `userMessageId` 覆盖，不会重复。
- 生图不进入文本上下文；`MessageItem` 的图片分支不渲染 Markdown、不显示流式光标。
- `ImageProgressPayload.progress` 是 0–100 的数字（没有 null）：`0` 展示不确定动画，`> 0` 展示百分比与 `role="progressbar"`。
- 文本与生图共用全局单任务锁：`isBusy` 同时检查 `streams` 与 `imageProgress`，任意会话忙碌时禁用发送与重新生成。
- `Composer` 新增 props 全部可选；不传 `onModeChange` 时保持 Task 10 的原有渲染，不出现模式切换 UI，保证 `composer.test.tsx` 不回归。
- 生图助手消息的「生成中」用 `message.status === 'streaming'` 判断，不能依赖 `MessageList` 的 `streamingMessageId`（它只来自文本 `streams`）。

- [ ] **Step 1: 写失败测试**

`tests/unit/chat-store-image.test.ts`：

```ts
// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  AppApi,
  ChatMessage,
  Conversation,
  ImageDonePayload,
  ImageErrorPayload,
  ImageGenerateInput,
  ImageProgressPayload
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

const imageProfile = {
  id: 'i1',
  name: '本地 SD',
  provider: 'sdwebui' as const,
  baseUrl: 'http://127.0.0.1:7860',
  width: 1024,
  height: 1024,
  steps: 20,
  apiKeyMasked: ''
}

const configView = {
  version: 1 as const,
  profiles: [profile],
  activeProfileId: 'm1',
  imageProfiles: [imageProfile],
  activeImageProfileId: 'i1',
  personas: [],
  stickers: [],
  sidebarCollapsed: false
}

function conversation(): Conversation {
  return {
    id: 'c1',
    title: '新对话',
    createdAt: 1,
    updatedAt: 1,
    profileId: 'm1',
    personaId: null,
    messages: []
  }
}

interface Handlers {
  progress?: (payload: ImageProgressPayload) => void
  done?: (payload: ImageDonePayload) => void
  error?: (payload: ImageErrorPayload) => void
}

const handlers: Handlers = {}

function createApi() {
  return {
    getConfig: vi.fn(async () => ({
      config: configView,
      activeProfile: profile,
      activeImageProfile: imageProfile,
      builtinPersonas: []
    })),
    listConversations: vi.fn(async () => [conversation()]),
    getConversation: vi.fn(async () => conversation()),
    createConversation: vi.fn(async () => conversation()),
    listStickers: vi.fn(async () => []),
    sendChat: vi.fn(async (_input: unknown) => ({ ok: true as const })),
    generateImage: vi.fn(async (_input: ImageGenerateInput) => ({ ok: true as const })),
    abortChat: vi.fn(async (_conversationId: string) => ({ ok: true as const })),
    abortImage: vi.fn(async (_conversationId: string) => ({ ok: true as const })),
    onChatDelta: vi.fn((_callback: (payload: unknown) => void) => () => {}),
    onChatDone: vi.fn((_callback: (payload: unknown) => void) => () => {}),
    onChatError: vi.fn((_callback: (payload: unknown) => void) => () => {}),
    onImageProgress: vi.fn((callback: (payload: ImageProgressPayload) => void) => {
      handlers.progress = callback
      return () => {}
    }),
    onImageDone: vi.fn((callback: (payload: ImageDonePayload) => void) => {
      handlers.done = callback
      return () => {}
    }),
    onImageError: vi.fn((callback: (payload: ImageErrorPayload) => void) => {
      handlers.error = callback
      return () => {}
    })
  }
}

let api: ReturnType<typeof createApi>

function state() {
  return useChatStore.getState()
}

function imageAttachment(): ChatMessage['images'] extends (infer T)[] | undefined ? T : never {
  return {
    id: 'img1',
    file: 'img1.png',
    width: 1024,
    height: 1024,
    prompt: '一只白猫',
    provider: 'sdwebui'
  }
}

beforeEach(async () => {
  vi.clearAllMocks()
  delete handlers.progress
  delete handlers.done
  delete handlers.error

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
    imageMode: 'chat',
    sidebarCollapsed: false,
    settingsOpen: false,
    draft: '',
    error: null
  })

  await state().init()
})

describe('chatStore 生图', () => {
  it('生图模式发送时插入两条 image 消息并调用主进程', async () => {
    state().setImageMode('image')
    await state().sendMessage('一只白猫')

    const current = state().current
    expect(current?.messages).toHaveLength(2)
    expect(current?.messages[0]).toMatchObject({
      role: 'user',
      kind: 'image',
      content: '一只白猫',
      status: 'done'
    })
    expect(current?.messages[1]).toMatchObject({
      role: 'assistant',
      kind: 'image',
      content: '',
      images: [],
      status: 'streaming'
    })

    expect(api.sendChat).not.toHaveBeenCalled()
    expect(api.generateImage).toHaveBeenCalledTimes(1)
    expect(api.generateImage.mock.calls[0][0]).toEqual({
      conversationId: 'c1',
      userMessageId: current?.messages[0].id,
      assistantMessageId: current?.messages[1].id,
      prompt: '一只白猫'
    })
    expect(state().imageProgress.c1).toEqual({
      messageId: current?.messages[1].id,
      progress: 0,
      phase: '准备中'
    })
    expect(state().draft).toBe('')
  })

  it('/image 前缀触发生图且前缀不进入正文', async () => {
    await state().sendMessage('/image 一只黑猫')

    expect(api.generateImage).toHaveBeenCalledTimes(1)
    expect(api.generateImage.mock.calls[0][0].prompt).toBe('一只黑猫')
    expect(api.sendChat).not.toHaveBeenCalled()
    expect(state().current?.messages[0].content).toBe('一只黑猫')
  })

  it('没有生图配置时打开设置且不发送', async () => {
    useChatStore.setState({ activeImageProfile: null })
    state().setImageMode('image')
    await state().sendMessage('一只猫')

    expect(state().settingsOpen).toBe(true)
    expect(api.generateImage).not.toHaveBeenCalled()
    expect(state().current?.messages).toHaveLength(0)
  })

  it('进度与完成事件更新消息', async () => {
    state().setImageMode('image')
    await state().sendMessage('一只白猫')
    const assistant = state().current!.messages[1]

    handlers.progress?.({
      conversationId: 'c1',
      messageId: assistant.id,
      progress: 42,
      phase: '采样中'
    })
    expect(state().imageProgress.c1).toEqual({
      messageId: assistant.id,
      progress: 42,
      phase: '采样中'
    })

    const image = imageAttachment()
    handlers.done?.({ conversationId: 'c1', messageId: assistant.id, image })

    expect(state().imageProgress.c1).toBeUndefined()
    expect(state().current?.messages[1]).toMatchObject({
      images: [image],
      status: 'done'
    })
  })

  it('生图失败标记消息错误且不写全局错误', async () => {
    state().setImageMode('image')
    await state().sendMessage('一只白猫')
    const assistant = state().current!.messages[1]

    handlers.error?.({
      conversationId: 'c1',
      messageId: assistant.id,
      code: 'server',
      message: '生图服务不可用'
    })

    expect(state().imageProgress.c1).toBeUndefined()
    expect(state().current?.messages[1].status).toBe('error')
    expect(state().current?.messages[1].error).toEqual({
      code: 'server',
      message: '生图服务不可用'
    })
    expect(state().error).toBeNull()
  })

  it('生图停止标记 aborted 且不写错误', async () => {
    state().setImageMode('image')
    await state().sendMessage('一只白猫')
    const assistant = state().current!.messages[1]

    handlers.error?.({
      conversationId: 'c1',
      messageId: assistant.id,
      code: 'aborted',
      message: '已停止'
    })

    expect(state().current?.messages[1].status).toBe('aborted')
    expect(state().current?.messages[1].error).toBeUndefined()
    expect(state().error).toBeNull()
  })

  it('生图进行中停止调用 abortImage', async () => {
    state().setImageMode('image')
    await state().sendMessage('一只白猫')
    await state().stopGenerating()

    expect(api.abortImage).toHaveBeenCalledWith('c1')
    expect(api.abortChat).not.toHaveBeenCalled()
  })

  it('重新生成图片复用用户消息 id 与截断位置', async () => {
    state().setImageMode('image')
    await state().sendMessage('一只白猫')
    const user = state().current!.messages[0]
    const assistant = state().current!.messages[1]
    handlers.done?.({
      conversationId: 'c1',
      messageId: assistant.id,
      image: imageAttachment()
    })

    await state().regenerate(assistant.id)

    const input = api.generateImage.mock.calls[1][0]
    expect(input.userMessageId).toBe(user.id)
    expect(input.prompt).toBe('一只白猫')
    expect(state().current?.messages).toHaveLength(2)
    expect(state().current?.messages[0].id).toBe(user.id)
    expect(state().current?.messages[1].id).not.toBe(assistant.id)
  })

  it('编辑生图提示词后重新生成', async () => {
    state().setImageMode('image')
    await state().sendMessage('一只白猫')
    const user = state().current!.messages[0]
    const assistant = state().current!.messages[1]
    handlers.done?.({
      conversationId: 'c1',
      messageId: assistant.id,
      image: imageAttachment()
    })

    await state().editAndResend(user.id, '一只橘猫')

    const input = api.generateImage.mock.calls[1][0]
    expect(input.userMessageId).toBe(user.id)
    expect(input.prompt).toBe('一只橘猫')
    expect(state().current?.messages).toHaveLength(2)
    expect(state().current?.messages[0].content).toBe('一只橘猫')
  })
})
```

`tests/component/image-turn.test.tsx`：

```tsx
// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppApi, ChatMessage, Conversation, ImageAttachment, Sticker } from '@shared/types'
import Composer from '@renderer/components/Composer'
import MessageItem from '@renderer/components/MessageItem'
import { useChatStore } from '@renderer/stores/chatStore'

const stickers: Sticker[] = [{ id: 'b1', name: '微笑', source: 'builtin', file: 'smile.png' }]

const imageProfile = {
  id: 'i1',
  name: '本地 SD',
  provider: 'sdwebui' as const,
  baseUrl: 'http://127.0.0.1:7860',
  width: 1024,
  height: 1024,
  steps: 20,
  apiKeyMasked: ''
}

const image: ImageAttachment = {
  id: 'img1',
  file: 'img1.png',
  width: 1024,
  height: 1024,
  prompt: '一只白猫',
  provider: 'sdwebui',
  model: 'sdxl'
}

function conversation(): Conversation {
  return {
    id: 'c1',
    title: '新对话',
    createdAt: 1,
    updatedAt: 1,
    profileId: 'm1',
    personaId: null,
    messages: []
  }
}

function renderComposer(overrides: Partial<ComponentProps<typeof Composer>> = {}) {
  const props = {
    value: '',
    disabled: false,
    streaming: false,
    stickers,
    onChange: vi.fn(),
    onSend: vi.fn(),
    onStop: vi.fn(),
    onSendSticker: vi.fn(),
    onModeChange: vi.fn(),
    onOpenSettings: vi.fn(),
    ...overrides
  }

  render(<Composer {...props} />)
  return props
}

function renderItem(
  message: ChatMessage,
  overrides: Partial<ComponentProps<typeof MessageItem>> = {}
) {
  const props = {
    message,
    streaming: false,
    onRegenerate: vi.fn(),
    onEditAndResend: vi.fn(),
    ...overrides
  }

  render(<MessageItem {...props} />)
  return props
}

let api: {
  revealImage: ReturnType<typeof vi.fn>
  abortImage: ReturnType<typeof vi.fn>
}

beforeEach(() => {
  api = {
    revealImage: vi.fn(async () => ({ ok: true as const })),
    abortImage: vi.fn(async () => ({ ok: true as const }))
  }

  Object.defineProperty(window, 'api', {
    value: api as unknown as AppApi,
    configurable: true
  })

  useChatStore.setState({
    current: conversation(),
    streams: {},
    imageProgress: {},
    activeImageProfile: imageProfile,
    stickers: []
  })
})

afterEach(() => {
  cleanup()
})

describe('生图输入区', () => {
  it('生图模式显示当前生图服务并可切回对话', () => {
    const props = renderComposer({ mode: 'image', imageProfileName: '本地 SD' })

    expect(screen.getByText('生图服务：本地 SD')).not.toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '生图配置' }))
    expect(props.onOpenSettings).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: '对话' }))
    expect(props.onModeChange).toHaveBeenCalledWith('chat')
  })

  it('生图模式的表情面板只显示 Emoji', () => {
    renderComposer({ mode: 'image' })

    fireEvent.click(screen.getByRole('button', { name: '表情与表情包' }))

    expect(screen.getByRole('tab', { name: 'Emoji' })).not.toBeNull()
    expect(screen.queryByRole('tab', { name: '表情包' })).toBeNull()
  })

  it('没有生图配置时禁用输入并可打开设置', () => {
    const props = renderComposer({ mode: 'image', disabled: true, imageProfileName: null })

    const textbox = screen.getByRole('textbox', { name: '消息输入' })
    expect(textbox).toBeDisabled()
    expect(textbox.getAttribute('placeholder')).toContain('先添加生图配置')

    fireEvent.click(screen.getByRole('button', { name: '生图配置' }))
    expect(props.onOpenSettings).toHaveBeenCalledTimes(1)
  })
})

describe('生图消息', () => {
  it('生成中显示骨架、进度与停止按钮', () => {
    const message: ChatMessage = {
      id: 'a1',
      role: 'assistant',
      kind: 'image',
      content: '',
      images: [],
      status: 'streaming',
      createdAt: 2
    }

    useChatStore.setState({
      imageProgress: { c1: { messageId: 'a1', progress: 42, phase: '采样中' } }
    })

    renderItem(message)

    expect(screen.getByTestId('image-skeleton')).not.toBeNull()
    expect(screen.getByText('生成中… 42%')).not.toBeNull()

    const bar = screen.getByRole('progressbar', { name: '生图进度' })
    expect(bar.getAttribute('aria-valuenow')).toBe('42')

    fireEvent.click(screen.getByRole('button', { name: '停止生成' }))
    expect(api.abortImage).toHaveBeenCalledWith('c1')
  })

  it('完成后显示元信息与三个操作', async () => {
    const message: ChatMessage = {
      id: 'a1',
      role: 'assistant',
      kind: 'image',
      content: '',
      images: [image],
      status: 'done',
      createdAt: 2
    }

    renderItem(message)

    expect(screen.getByText('sdwebui · sdxl · 1024×1024')).not.toBeNull()
    expect(screen.getByRole('button', { name: '重新生成' })).not.toBeNull()
    expect(screen.getByRole('button', { name: '复制提示词' })).not.toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '打开所在文件夹' }))
    await waitFor(() => expect(api.revealImage).toHaveBeenCalledWith('c1', 'img1.png'))
  })

  it('失败时显示错误与重试', () => {
    const message: ChatMessage = {
      id: 'a1',
      role: 'assistant',
      kind: 'image',
      content: '',
      images: [],
      status: 'error',
      error: { code: 'server', message: '生图服务不可用' },
      createdAt: 2
    }

    const props = renderItem(message)

    expect(screen.getByRole('alert').textContent).toBe('生图服务不可用')

    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(props.onRegenerate).toHaveBeenCalledWith('a1')
  })

  it('停止后显示已停止与重试', () => {
    const message: ChatMessage = {
      id: 'a1',
      role: 'assistant',
      kind: 'image',
      content: '',
      images: [],
      status: 'aborted',
      createdAt: 2
    }

    const props = renderItem(message)

    expect(screen.getByText('已停止')).not.toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(props.onRegenerate).toHaveBeenCalledWith('a1')
  })

  it('用户生图消息显示标签并可编辑重发', () => {
    const message: ChatMessage = {
      id: 'u1',
      role: 'user',
      kind: 'image',
      content: '一只黑猫',
      status: 'done',
      createdAt: 1
    }

    const props = renderItem(message)

    expect(screen.getByText('生图')).not.toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '编辑并重发' }))
    const textbox = screen.getByRole('textbox', { name: '编辑消息' })
    fireEvent.change(textbox, { target: { value: '一只黑猫' } })
    fireEvent.click(screen.getByRole('button', { name: '重发' }))

    expect(props.onEditAndResend).toHaveBeenCalledWith('u1', '一只黑猫')
  })
})
```

- [ ] **Step 2: 补 `image:reveal` IPC**

`src/shared/types.ts` 的 `AppApi`，在 `onImageError` 之后新增：

```ts
  revealImage(conversationId: string, file: string): Promise<{ ok: true }>
```

`src/preload/index.ts`，在 `onImageError` 之后新增：

```ts
  revealImage: (conversationId: string, file: string) =>
    ipcRenderer.invoke('image:reveal', { conversationId, file }),
```

`src/main/ipc.ts`：

顶部改为：

```ts
import { dialog, ipcMain, shell, type BrowserWindow } from 'electron'
import { resolve, sep } from 'node:path'
```

在 `image:abort` 的 handler 之后新增：

```ts
  ipcMain.handle(
    'image:reveal',
    async (_event, { conversationId, file }: { conversationId: string; file: string }) => {
      const root = resolve(deps.imagesRoot)
      const target = resolve(root, conversationId, file)

      if (!target.startsWith(`${root}${sep}`)) {
        throw new AppError('not_found', '图片不存在')
      }

      shell.showItemInFolder(target)
      return { ok: true }
    }
  )
```

**说明：** 先 `resolve` 再比较前缀，避免 Windows 的盘符大小写与尾部反斜杠差异导致误判；`shell.showItemInFolder` 在文件不存在时也不会抛错，渲染层的 `catch` 只是兜底。

- [ ] **Step 3: 改 `chatStore`**

在 `StreamState` 接口之后新增：

```ts
export type ComposerMode = 'chat' | 'image'

export interface ImageProgressState {
  messageId: string
  progress: number
  phase: string
}

export interface GenerateImageOptions {
  userMessageId?: string
  truncateAt?: number
}
```

`ChatState` 的三处扩展：

```ts
  // 在 streams: Record<string, StreamState> 之后
  imageProgress: Record<string, ImageProgressState>

  // 在 draft: string 之后
  imageMode: ComposerMode

  // 在 stopGenerating: () => Promise<void> 之后
  setImageMode: (mode: ComposerMode) => void
  generateImage: (prompt: string, options?: GenerateImageOptions) => Promise<void>
  abortImage: () => Promise<void>
```

初始状态：

```ts
  // streams: {}, 之后
  imageProgress: {},
  // draft: '', 之后
  imageMode: 'chat',
```

在 `patchMessage` 之后新增：

```ts
function isBusy(state: ChatState): boolean {
  return (
    Object.keys(state.streams).length > 0 ||
    Object.keys(state.imageProgress).length > 0
  )
}
```

在 `init()` 的 `window.api.onChatError(...)` 订阅之后新增：

```ts
    window.api.onImageProgress(({ conversationId, messageId, progress, phase }) => {
      set((state) => ({
        imageProgress: {
          ...state.imageProgress,
          [conversationId]: { messageId, progress, phase }
        }
      }))
    })

    window.api.onImageDone(({ conversationId, messageId, image }) => {
      set((state) => {
        const imageProgress = { ...state.imageProgress }
        delete imageProgress[conversationId]

        return {
          imageProgress,
          current:
            state.current?.id === conversationId
              ? patchMessage(state.current, messageId, (message) => ({
                  ...message,
                  images: [image],
                  status: 'done',
                  error: undefined
                }))
              : state.current
        }
      })
      void get().reloadConversations()
    })

    window.api.onImageError(({ conversationId, messageId, code, message }) => {
      const aborted = code === 'aborted'

      set((state) => {
        const imageProgress = { ...state.imageProgress }
        delete imageProgress[conversationId]

        return {
          imageProgress,
          current:
            state.current?.id === conversationId
              ? patchMessage(state.current, messageId, (item) => ({
                  ...item,
                  status: aborted ? 'aborted' : 'error',
                  error: aborted ? undefined : { code, message }
                }))
              : state.current
        }
      })
    })
```

`deleteConversation` 整体替换为：

```ts
  deleteConversation: async (id) => {
    await window.api.deleteConversation(id)

    set((state) => {
      const streams = { ...state.streams }
      const imageProgress = { ...state.imageProgress }
      delete streams[id]
      delete imageProgress[id]

      return {
        conversations: state.conversations.filter((item) => item.id !== id),
        streams,
        imageProgress,
        current: state.current?.id === id ? null : state.current
      }
    })

    const next = get().conversations[0]
    if (!get().current && next) await get().selectConversation(next.id)
  },
```

`sendMessage` 整体替换为：

```ts
  sendMessage: async (content) => {
    const text = content.trim()
    if (!text) return

    if (text.startsWith('/image ')) {
      await get().generateImage(text.slice('/image '.length))
      return
    }

    if (get().imageMode === 'image') {
      await get().generateImage(text)
      return
    }

    const state = get()
    if (!state.activeProfile) {
      set({ settingsOpen: true })
      return
    }

    let current = state.current
    if (!current) {
      await get().createConversation()
      current = get().current
    }
    if (!current || isBusy(get())) return

    set({ draft: '' })

    await runTurn({
      conversation: current,
      userMessage: {
        id: newId(),
        role: 'user',
        kind: 'text',
        content: text,
        personaId: current.personaId,
        status: 'done',
        createdAt: Date.now()
      },
      content: text,
      truncateAt: current.messages.length
    })
  },
```

`regenerate` 整体替换为：

```ts
  regenerate: async (assistantMessageId) => {
    const { current } = get()
    if (!current) return

    const assistantIndex = current.messages.findIndex(
      (message) => message.id === assistantMessageId
    )
    if (assistantIndex === -1) return

    const assistantMessage = current.messages[assistantIndex]
    let userIndex = -1
    for (let index = assistantIndex - 1; index >= 0; index -= 1) {
      if (current.messages[index].role === 'user') {
        userIndex = index
        break
      }
    }
    if (userIndex === -1) return

    const userMessage = current.messages[userIndex]

    if (assistantMessage.kind === 'image' || userMessage.kind === 'image') {
      await get().generateImage(userMessage.content, {
        userMessageId: userMessage.id,
        truncateAt: userIndex
      })
      return
    }

    if (!get().activeProfile || isBusy(get())) return

    await runTurn({
      conversation: current,
      userMessage,
      content: userMessage.content,
      truncateAt: userIndex
    })
  },
```

`editAndResend` 整体替换为：

```ts
  editAndResend: async (userMessageId, content) => {
    const text = content.trim()
    const { current } = get()
    if (!text || !current) return

    const userIndex = current.messages.findIndex(
      (message) => message.id === userMessageId
    )
    if (userIndex === -1) return

    const userMessage = current.messages[userIndex]

    if (userMessage.kind === 'image') {
      await get().generateImage(text, { userMessageId, truncateAt: userIndex })
      return
    }

    if (!get().activeProfile) {
      set({ settingsOpen: true })
      return
    }
    if (isBusy(get())) return

    await runTurn({
      conversation: current,
      userMessage,
      content: text,
      truncateAt: userIndex
    })
  },
```

`sendSticker` 整体替换为：

```ts
  sendSticker: async (sticker) => {
    const state = get()
    if (!state.activeProfile) {
      set({ settingsOpen: true })
      return
    }

    let current = state.current
    if (!current) {
      await get().createConversation()
      current = get().current
    }
    if (!current || isBusy(get())) return

    await runTurn({
      conversation: current,
      userMessage: {
        id: newId(),
        role: 'user',
        kind: 'sticker',
        content: sticker.name,
        sticker,
        personaId: current.personaId,
        status: 'done',
        createdAt: Date.now()
      },
      content: sticker.name,
      stickerId: sticker.id,
      truncateAt: current.messages.length
    })
  },
```

`stopGenerating` 整体替换为：

```ts
  stopGenerating: async () => {
    const current = get().current
    if (!current) return

    if (get().imageProgress[current.id]) {
      await get().abortImage()
      return
    }

    if (!get().streams[current.id]) return
    await window.api.abortChat(current.id)
  },
```

在 `stopGenerating` 之后新增：

```ts
  setImageMode: (imageMode) => set({ imageMode }),

  generateImage: async (prompt, options) => {
    const text = prompt.trim()
    if (!text) return

    if (!get().activeImageProfile) {
      set({ settingsOpen: true })
      return
    }
    if (isBusy(get())) return

    let current = get().current
    if (!current) {
      await get().createConversation()
      current = get().current
    }
    if (!current || isBusy(get())) return

    const conversationId = current.id
    const userMessageId = options?.userMessageId ?? newId()
    const assistantMessageId = newId()
    const truncateAt = options?.truncateAt ?? current.messages.length
    const existing = current.messages.find((message) => message.id === userMessageId)
    const createdAt = existing?.createdAt ?? Date.now()

    set((state) => {
      if (state.current?.id !== conversationId) return {}

      return {
        draft: '',
        error: null,
        imageProgress: {
          ...state.imageProgress,
          [conversationId]: {
            messageId: assistantMessageId,
            progress: 0,
            phase: '准备中'
          }
        },
        current: {
          ...state.current,
          title:
            state.current.title === '新对话' ? text.slice(0, 30) : state.current.title,
          messages: [
            ...state.current.messages.slice(0, truncateAt),
            {
              id: userMessageId,
              role: 'user',
              kind: 'image',
              content: text,
              personaId: state.current.personaId,
              status: 'done',
              createdAt
            },
            {
              id: assistantMessageId,
              role: 'assistant',
              kind: 'image',
              content: '',
              images: [],
              personaId: state.current.personaId,
              status: 'streaming',
              createdAt: Date.now()
            }
          ]
        }
      }
    })

    try {
      await window.api.generateImage({
        conversationId,
        userMessageId,
        assistantMessageId,
        prompt: text
      })
      await get().reloadConversations()
    } catch (error) {
      const message = errorText(error)

      set((state) => {
        const imageProgress = { ...state.imageProgress }
        delete imageProgress[conversationId]

        return {
          imageProgress,
          error: message,
          current:
            state.current?.id === conversationId
              ? patchMessage(state.current, assistantMessageId, (item) => ({
                  ...item,
                  status: 'error',
                  error: { code: 'server', message }
                }))
              : state.current
        }
      })
    }
  },

  abortImage: async () => {
    const current = get().current
    if (!current || !get().imageProgress[current.id]) return

    await window.api.abortImage(current.id)
  },
```

**说明：**

- `generateImage` 动作名与 `window.api.generateImage` 同名，实现里必须显式写 `window.api.generateImage(...)`，不要写成裸调用。
- 乐观插入后主进程再落盘同 id 消息，`applyImageTurn` 用 `findIndex + slice` 覆盖，不会出现重复消息。
- 停止后主进程发 `image:error`（`code: 'aborted'`），渲染层只把消息标成 `aborted`，不写全局 `error`，与文本停止一致。

- [ ] **Step 4: `EmojiPicker` 支持隐藏表情包**

`EmojiPickerProps` 增加：

```ts
  hideStickers?: boolean
```

解构参数增加 `hideStickers = false`，并把 `useEffect` 加入导入：

```tsx
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
```

在 `const [tab, setTab] = ...` 之后新增：

```tsx
  const activeTab = hideStickers ? 'emoji' : tab

  useEffect(() => {
    if (hideStickers) setTab('emoji')
  }, [hideStickers])
```

`handleKeyDown` 里的 `if (tab !== 'emoji') return` 改为：

```ts
    if (activeTab !== 'emoji') return
```

`aria-selected`、样式判断与面板条件都改用 `activeTab`；表情包 tab 只在 `!hideStickers` 时渲染：

```tsx
        {!hideStickers && (
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'sticker'}
            onClick={() => setTab('sticker')}
            className={`rounded-md px-2 py-1 text-xs ${
              activeTab === 'sticker' ? 'bg-accent-soft text-ink' : 'text-ink-secondary'
            }`}
          >
            表情包
          </button>
        )}
```

- [ ] **Step 5: `Composer` 整体替换**

```tsx
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { Sticker } from '@shared/types'
import type { ComposerMode } from '@renderer/stores/chatStore'
import EmojiPicker from './EmojiPicker'

export interface ComposerProps {
  value: string
  disabled: boolean
  streaming: boolean
  stickers: Sticker[]
  busy?: boolean
  mode?: ComposerMode
  imageProfileName?: string | null
  onChange: (value: string) => void
  onSend: () => void
  onStop: () => void
  onSendSticker: (sticker: Sticker) => void
  onModeChange?: (mode: ComposerMode) => void
  onOpenSettings?: () => void
}

const LINE_HEIGHT = 28
const MAX_ROWS = 6
const MAX_HEIGHT = LINE_HEIGHT * MAX_ROWS

export default function Composer({
  value,
  disabled,
  streaming,
  stickers,
  busy = false,
  mode = 'chat',
  imageProfileName = null,
  onChange,
  onSend,
  onStop,
  onSendSticker,
  onModeChange,
  onOpenSettings
}: ComposerProps): JSX.Element {
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const emojiButtonRef = useRef<HTMLButtonElement>(null)
  const [pickerOpen, setPickerOpen] = useState(false)

  useEffect(() => {
    const element = textareaRef.current
    if (!element) return

    element.style.height = 'auto'
    const height = Math.min(element.scrollHeight || LINE_HEIGHT, MAX_HEIGHT)
    element.style.height = `${height}px`
    element.style.overflowY = element.scrollHeight > MAX_HEIGHT ? 'auto' : 'hidden'
  }, [value])

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>): void {
    if (event.key !== 'Enter' || event.shiftKey) return
    // 输入法组词期间的 Enter 只用于确认候选词
    if (event.nativeEvent.isComposing || event.keyCode === 229) return

    event.preventDefault()
    if (disabled || busy || streaming || !value.trim()) return
    onSend()
  }

  function insertEmoji(char: string): void {
    const element = textareaRef.current
    const start = element?.selectionStart ?? value.length
    const end = element?.selectionEnd ?? value.length

    onChange(`${value.slice(0, start)}${char}${value.slice(end)}`)

    window.requestAnimationFrame(() => {
      element?.focus()
      const caret = start + char.length
      element?.setSelectionRange(caret, caret)
    })
  }

  function closePicker(): void {
    setPickerOpen(false)
    window.requestAnimationFrame(() => emojiButtonRef.current?.focus())
  }

  function sendSticker(sticker: Sticker): void {
    setPickerOpen(false)
    onSendSticker(sticker)
  }

  const placeholder =
    mode === 'image'
      ? disabled
        ? '先添加生图配置'
        : '描述画面，Enter 生成，Shift+Enter 换行'
      : disabled
        ? '先添加模型配置'
        : '输入消息，Enter 发送，Shift+Enter 换行'

  return (
    <div className="border-t border-line px-6 py-3">
      <div className="relative mx-auto max-w-[760px]">
        {onModeChange && (
          <div role="group" aria-label="输入模式" className="mb-2 flex items-center gap-2">
            <button
              type="button"
              aria-pressed={mode === 'chat'}
              onClick={() => onModeChange('chat')}
              className={`rounded-md px-2 py-1 text-xs ${
                mode === 'chat' ? 'bg-accent-soft text-ink' : 'text-ink-secondary'
              }`}
            >
              对话
            </button>
            <button
              type="button"
              aria-pressed={mode === 'image'}
              onClick={() => onModeChange('image')}
              className={`rounded-md px-2 py-1 text-xs ${
                mode === 'image' ? 'bg-accent-soft text-ink' : 'text-ink-secondary'
              }`}
            >
              生图
            </button>
            {mode === 'image' && (
              <button
                type="button"
                aria-label="生图配置"
                onClick={() => onOpenSettings?.()}
                className="ml-auto rounded-md border border-line px-2 py-0.5 text-xs text-ink-secondary hover:text-ink"
              >
                生图服务：{imageProfileName ?? '未配置'}
              </button>
            )}
          </div>
        )}

        {pickerOpen && (
          <div className="absolute bottom-full left-0 mb-2 z-20">
            <EmojiPicker
              stickers={stickers}
              hideStickers={mode === 'image'}
              onPickEmoji={insertEmoji}
              onSendSticker={sendSticker}
              onClose={closePicker}
            />
          </div>
        )}

        <div className="flex items-end gap-2 rounded-lg border border-line-strong bg-elevated px-3 py-2">
          <button
            ref={emojiButtonRef}
            type="button"
            aria-label="表情与表情包"
            aria-expanded={pickerOpen}
            onClick={() => setPickerOpen((open) => !open)}
            className="shrink-0 self-end rounded px-1 pb-1 text-lg leading-6 text-ink-secondary hover:text-ink"
          >
            <span aria-hidden="true">☺</span>
          </button>

          <textarea
            ref={textareaRef}
            aria-label="消息输入"
            rows={1}
            value={value}
            disabled={disabled}
            onChange={(event) => onChange(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={placeholder}
            className="max-h-[168px] flex-1 resize-none bg-transparent text-sm leading-7 outline-none placeholder:text-ink-tertiary disabled:cursor-not-allowed"
          />

          {streaming ? (
            <button
              type="button"
              onClick={onStop}
              aria-label="停止生成"
              className="shrink-0 rounded-md border border-line-strong px-3 py-1 text-xs text-ink-secondary hover:text-ink"
            >
              停止
            </button>
          ) : (
            <button
              type="button"
              onClick={onSend}
              disabled={disabled || busy || !value.trim()}
              title={busy ? '请先停止当前生成' : undefined}
              aria-label="发送"
              className="shrink-0 rounded-md bg-accent px-3 py-1 text-xs text-white disabled:cursor-not-allowed disabled:opacity-40"
            >
              发送
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
```

**说明：** 模式切换行与 `EmojiPicker` 都在 `div.relative` 内，`bottom-full` 仍然贴在输入框上方；生图配置按钮不加 `disabled`，否则无配置时无法打开设置。

- [ ] **Step 6: `MessageItem` 整体替换**

```tsx
import { useRef, useState, type MouseEvent } from 'react'
import type { ChatMessage, ImageAttachment } from '@shared/types'
import { parseStickerTokens } from '@shared/sticker'
import { useChatStore } from '@renderer/stores/chatStore'
import Markdown from './Markdown'
import ImageLightbox from './ImageLightbox'
import { imageUrl } from '../lib/imageUrl'
import { stickerUrl } from '../lib/stickerUrl'

export interface MessageItemProps {
  message: ChatMessage
  streaming: boolean
  onRegenerate: (messageId: string) => void
  onEditAndResend: (messageId: string, content: string) => void
}

const ACTION_CLASS = 'rounded px-1.5 py-0.5 hover:bg-accent-soft/60 hover:text-ink'

export default function MessageItem({
  message,
  streaming,
  onRegenerate,
  onEditAndResend
}: MessageItemProps): JSX.Element {
  const [copied, setCopied] = useState<'message' | 'prompt' | null>(null)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(message.content)
  const [preview, setPreview] = useState<{ src: string; alt: string } | null>(null)
  const [revealError, setRevealError] = useState<string | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const stickers = useChatStore((state) => state.stickers)
  const conversationId = useChatStore((state) => state.current?.id ?? '')
  const activeImageProfile = useChatStore((state) => state.activeImageProfile)
  const imageProgress = useChatStore((state) =>
    state.current ? state.imageProgress[state.current.id] : undefined
  )
  const abortImage = useChatStore((state) => state.abortImage)

  const progress = imageProgress?.messageId === message.id ? imageProgress : null

  async function copyText(value: string, kind: 'message' | 'prompt'): Promise<void> {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(kind)
      window.setTimeout(() => setCopied(null), 1500)
    } catch {
      setCopied(null)
    }
  }

  async function revealImageFile(file: string): Promise<void> {
    try {
      setRevealError(null)
      await window.api.revealImage(conversationId, file)
    } catch {
      setRevealError('打开文件夹失败')
    }
  }

  function startEditing(): void {
    setDraft(message.content)
    setEditing(true)
  }

  function submitEdit(): void {
    const text = draft.trim()
    if (!text) return

    setEditing(false)
    onEditAndResend(message.id, text)
  }

  function openPreview(event: MouseEvent<HTMLButtonElement>, image: ImageAttachment): void {
    triggerRef.current = event.currentTarget
    setPreview({
      src: imageUrl(conversationId, image),
      alt: image.prompt || '生成的图片'
    })
  }

  function closePreview(): void {
    setPreview(null)
    triggerRef.current?.focus()
  }

  if (message.role === 'user') {
    if (message.kind === 'sticker' && message.sticker) {
      return (
        <article data-role="user" aria-label="我的消息" className="flex justify-end">
          <img
            src={stickerUrl(message.sticker)}
            alt={message.sticker.name}
            className="max-h-[160px] max-w-[160px] rounded-lg"
          />
        </article>
      )
    }

    return (
      <article data-role="user" aria-label="我的消息" className="group flex justify-end">
        <div className="flex max-w-[80%] flex-col items-end gap-1">
          {message.kind === 'image' && (
            <span className="rounded bg-accent-soft px-1.5 py-0.5 text-[11px] text-ink-secondary">
              生图
            </span>
          )}

          {editing ? (
            <div className="w-[420px] max-w-full rounded-lg border border-line-strong bg-elevated p-2">
              <textarea
                aria-label="编辑消息"
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                rows={3}
                className="w-full resize-none bg-transparent px-1 text-sm leading-7 outline-none"
              />
              <div className="mt-1 flex justify-end gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => setEditing(false)}
                  className="rounded-md border border-line-strong px-2 py-1 text-ink-secondary"
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={submitEdit}
                  disabled={!draft.trim()}
                  className="rounded-md bg-accent px-2 py-1 text-white disabled:opacity-40"
                >
                  重发
                </button>
              </div>
            </div>
          ) : (
            <div className="whitespace-pre-wrap break-words rounded-lg bg-accent-soft px-3.5 py-2 text-sm leading-7">
              {message.content}
            </div>
          )}

          {!editing && message.status !== 'streaming' && (
            <div className="flex gap-1 text-xs text-ink-tertiary opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
              <button
                type="button"
                onClick={() => void copyText(message.content, 'message')}
                aria-label="复制消息"
                className={ACTION_CLASS}
              >
                {copied === 'message' ? '已复制' : '复制'}
              </button>
              <button
                type="button"
                onClick={startEditing}
                aria-label="编辑并重发"
                className={ACTION_CLASS}
              >
                编辑并重发
              </button>
            </div>
          )}
        </div>
      </article>
    )
  }

  if (message.kind === 'image') {
    const image = message.images?.[0]

    if (message.status === 'streaming') {
      const width = image?.width ?? activeImageProfile?.width
      const height = image?.height ?? activeImageProfile?.height
      const aspectRatio = width && height ? `${width} / ${height}` : '1 / 1'
      const percent = progress && progress.progress > 0 ? Math.round(progress.progress) : 0

      return (
        <article data-role="assistant" aria-label="助手消息" className="group serif text-sm leading-7">
          <div
            data-testid="image-skeleton"
            role="status"
            aria-label="图片生成中"
            style={{ aspectRatio }}
            className="flex w-full max-w-[512px] animate-pulse flex-col justify-end rounded-lg border border-line bg-accent-soft/50 p-3"
          >
            <span className="text-xs text-ink-secondary">
              生成中…{percent > 0 ? ` ${percent}%` : ''}
            </span>

            {percent > 0 ? (
              <div
                role="progressbar"
                aria-label="生图进度"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={percent}
                className="mt-2 h-1 w-full overflow-hidden rounded-full bg-line"
              >
                <div className="h-full rounded-full bg-accent" style={{ width: `${percent}%` }} />
              </div>
            ) : (
              <div
                data-testid="image-progress-indeterminate"
                className="mt-2 h-1 w-1/3 rounded-full bg-accent/60"
              />
            )}

            <button
              type="button"
              onClick={() => void abortImage()}
              aria-label="停止生成"
              className="mt-3 self-start rounded-md border border-line-strong px-3 py-1 text-xs text-ink-secondary hover:text-ink"
            >
              停止
            </button>
          </div>
        </article>
      )
    }

    if (message.status === 'done' && image) {
      return (
        <article data-role="assistant" aria-label="助手消息" className="group serif text-sm leading-7">
          <button
            type="button"
            aria-label={`查看图片 ${image.prompt || image.file}`}
            onClick={(event) => openPreview(event, image)}
            className="mb-2 block max-w-full"
          >
            <img
              src={imageUrl(conversationId, image)}
              alt={image.prompt || '生成的图片'}
              className="max-h-[512px] max-w-[512px] rounded-lg border border-line"
            />
          </button>

          <p className="text-xs text-ink-tertiary">
            {[image.provider, image.model, `${image.width}×${image.height}`]
              .filter(Boolean)
              .join(' · ')}
          </p>

          {revealError && (
            <p role="alert" className="mt-1 text-xs text-danger">
              {revealError}
            </p>
          )}

          <div className="mt-1 flex gap-1 text-xs text-ink-tertiary opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
            <button
              type="button"
              onClick={() => onRegenerate(message.id)}
              aria-label="重新生成"
              className={ACTION_CLASS}
            >
              重新生成
            </button>
            <button
              type="button"
              onClick={() => void copyText(image.prompt, 'prompt')}
              aria-label="复制提示词"
              className={ACTION_CLASS}
            >
              {copied === 'prompt' ? '已复制' : '复制提示词'}
            </button>
            <button
              type="button"
              onClick={() => void revealImageFile(image.file)}
              aria-label="打开所在文件夹"
              className={ACTION_CLASS}
            >
              打开所在文件夹
            </button>
          </div>

          {preview && (
            <ImageLightbox src={preview.src} alt={preview.alt} onClose={closePreview} />
          )}
        </article>
      )
    }

    if (message.status === 'aborted') {
      return (
        <article data-role="assistant" aria-label="助手消息" className="serif text-sm leading-7">
          <p className="text-xs text-ink-tertiary">已停止</p>
          <button
            type="button"
            onClick={() => onRegenerate(message.id)}
            aria-label="重试"
            className={ACTION_CLASS}
          >
            重试
          </button>
        </article>
      )
    }

    return (
      <article data-role="assistant" aria-label="助手消息" className="serif text-sm leading-7">
        <p role="alert" className="text-xs text-danger">
          {message.error?.message ?? '生图失败'}
        </p>
        <button
          type="button"
          onClick={() => onRegenerate(message.id)}
          aria-label="重试"
          className={ACTION_CLASS}
        >
          重试
        </button>
      </article>
    )
  }

  const segments = parseStickerTokens(message.content, { stickers, streaming })

  return (
    <article data-role="assistant" aria-label="助手消息" className="group serif text-sm leading-7">
      {message.images?.map((image) => (
        <button
          key={image.id}
          type="button"
          aria-label={`查看图片 ${image.prompt || image.file}`}
          onClick={(event) => openPreview(event, image)}
          className="mb-2 block max-w-full"
        >
          <img
            src={imageUrl(conversationId, image)}
            alt={image.prompt || '生成的图片'}
            className="max-h-[512px] max-w-[512px] rounded-lg border border-line"
          />
        </button>
      ))}

      {segments.map((segment, index) =>
        segment.type === 'text' ? (
          <Markdown key={`text-${index}`} content={segment.text} />
        ) : (
          <img
            key={`sticker-${index}`}
            src={stickerUrl(segment.sticker)}
            alt={`表情包 ${segment.sticker.name}`}
            className="inline-block max-h-[120px] max-w-[120px] align-middle"
          />
        )
      )}

      {streaming && (
        <span data-testid="stream-cursor" aria-hidden="true" className="stream-cursor" />
      )}

      {message.status === 'aborted' && (
        <p className="mt-1 text-xs text-ink-tertiary">已停止</p>
      )}

      {message.status === 'error' && message.error && (
        <p role="alert" className="mt-1 text-xs text-danger">
          {message.error.message}
        </p>
      )}

      {!streaming && (
        <div className="mt-1 flex gap-1 text-xs text-ink-tertiary opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
          {message.content && (
            <button
              type="button"
              onClick={() => void copyText(message.content, 'message')}
              aria-label="复制消息"
              className={ACTION_CLASS}
            >
              {copied === 'message' ? '已复制' : '复制'}
            </button>
          )}
          <button
            type="button"
            onClick={() => onRegenerate(message.id)}
            aria-label="重新生成"
            className={ACTION_CLASS}
          >
            重新生成
          </button>
        </div>
      )}

      {preview && (
        <ImageLightbox src={preview.src} alt={preview.alt} onClose={closePreview} />
      )}
    </article>
  )
}
```

**说明：**

- 图片分支必须在 `parseStickerTokens` 之前返回，图片内容不进入 Markdown 解析。
- 骨架容器用 `role="status"` 而不是 `role="img"`：后者会让内部的「停止」按钮从无障碍树中消失。
- 图片助手消息用 `message.status` 判断生成中；`message-item.test.tsx` 直接渲染组件、不设置 store，`imageProgress` 为 `undefined` 时按不确定进度渲染，不会报错。
- `onRegenerate` / `onEditAndResend` 只在点击时调用；测试里不传这两个 props 时渲染阶段不会崩溃。

- [ ] **Step 7: 改 `App.tsx`**

在 `const profiles = store.config?.profiles ?? []` 之后新增：

```tsx
  const busy =
    Object.keys(store.streams).length > 0 ||
    Object.keys(store.imageProgress).length > 0
  const streaming = Boolean(
    current && (store.streams[current.id] || store.imageProgress[current.id])
  )
  const canSend =
    store.imageMode === 'image'
      ? Boolean(store.activeImageProfile)
      : Boolean(store.activeProfile)
```

`Composer` 整体替换为：

```tsx
        <Composer
          value={store.draft}
          disabled={!canSend}
          busy={busy}
          streaming={streaming}
          mode={store.imageMode}
          imageProfileName={store.activeImageProfile?.name ?? null}
          stickers={store.stickers}
          onChange={store.setDraft}
          onSend={() => void store.sendMessage(store.draft)}
          onStop={() => void store.stopGenerating()}
          onSendSticker={(sticker) => void store.sendSticker(sticker)}
          onModeChange={store.setImageMode}
          onOpenSettings={store.openSettings}
        />
```

`MessageList` 的 `streamingMessageId` 保持 `store.streams[current.id]?.messageId ?? null` 不变：生图的生成中状态由消息自身 `status` 驱动。

- [ ] **Step 8: 运行确认通过**

Run: `npx vitest run tests/unit/chat-store-image.test.ts tests/component/image-turn.test.tsx`

Expected: PASS，store 9 例、组件 8 例。

Run: `npx vitest run tests/component/message-item.test.tsx tests/component/message-sticker.test.tsx tests/component/composer.test.tsx tests/component/emoji-picker.test.tsx`

Expected: PASS，既有文本、表情包、输入区与表情面板用例无回归。

Run: `npm run typecheck`

Expected: 无类型错误。

- [ ] **Step 9: 提交**

```powershell
git add src/shared/types.ts src/preload/index.ts src/main/ipc.ts src/renderer/src/stores/chatStore.ts src/renderer/src/components/EmojiPicker.tsx src/renderer/src/components/Composer.tsx src/renderer/src/components/MessageItem.tsx src/renderer/src/App.tsx tests/unit/chat-store-image.test.ts tests/component/image-turn.test.tsx
git commit -m "feat: wire image generation into renderer"
```

---

## Task 14: 端到端测试与交付验收

**Files:**

- Modify: `tests/e2e/app.spec.ts`
- Modify: `tests/e2e/fake-model.ts`
- Modify: `tests/e2e/helpers.ts`
- Create: `tests/e2e/fake-image.ts`

**说明：** 本任务在 Plan A 的 5 个 E2E 用例基础上补充 6 个，覆盖生图完整流程、停止生图、`/image ` 前缀、人格注入、表情包导入与发送、AI 发表情。生图使用本地假 SD WebUI 服务，返回真实可解码的 PNG，因此可以断言浏览器侧的 `naturalWidth` 与落盘文件。

Playwright strict mode 下同名 `aria-label` 会冲突：骨架内的「停止生成」必须限定在 `image-skeleton` 内；用户消息里的「生图」标签必须限定在 `getByLabel('我的消息')` 内。

- [ ] **Step 1: 扩展端到端测试**

把 `tests/e2e/app.spec.ts` 顶部的导入替换为：

```ts
import { expect, test } from '@playwright/test'
import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { makePng, startFakeImage, type FakeImage } from './fake-image'
import { startFakeModel, type FakeModel } from './fake-model'
import {
  closeApp,
  configureImageProfile,
  configureModel,
  launchApp,
  readConversations,
  waitForConversation,
  type LaunchedApp
} from './helpers'
```

把 `let fake` 至 `test.afterEach` 整段替换为：

```ts
let fake: FakeModel | null = null
let image: FakeImage | null = null
let launched: LaunchedApp | null = null
let stickerDir: string | null = null

test.afterEach(async () => {
  if (launched) await closeApp(launched.app, launched.dataDir)
  if (fake) await fake.close()
  if (image) await image.close()
  if (stickerDir) await rm(stickerDir, { recursive: true, force: true })
  launched = null
  fake = null
  image = null
  stickerDir = null
})
```

在文件末尾追加：

```ts
test('生图完整流程并落盘', async () => {
  const fakeModel = await startFakeModel({ chunks: ['收到。'], delayMs: 10 })
  fake = fakeModel
  const fakeImage = await startFakeImage({ delayMs: 3000 })
  image = fakeImage

  launched = await launchApp()
  const { page, dataDir } = launched
  await configureModel(page, fakeModel.baseUrl)
  await configureImageProfile(page, fakeImage.baseUrl)

  await page.getByLabel('新建对话').click()
  const imageModeButton = page.getByRole('button', { name: '生图', exact: true })
  await imageModeButton.click()
  await expect(imageModeButton).toHaveAttribute('aria-pressed', 'true')

  await page.getByLabel('消息输入').fill('一只白猫')
  await page.getByLabel('消息输入').press('Enter')

  await expect(page.getByTestId('image-skeleton')).toBeVisible()
  await expect(page.getByRole('progressbar', { name: '生图进度' })).toBeVisible()

  const trigger = page.getByRole('button', { name: '查看图片 一只白猫' })
  await expect(trigger).toBeVisible({ timeout: 20_000 })
  await expect(page.getByText('sdwebui · 512×512')).toBeVisible()

  const picture = page.getByRole('img', { name: '一只白猫' })
  expect(
    await picture.evaluate((node) => (node as HTMLImageElement).naturalWidth)
  ).toBe(512)

  const conversation = await waitForConversation(
    dataDir,
    (item) =>
      item.messages.some(
        (message) =>
          message.role === 'assistant' &&
          message.kind === 'image' &&
          message.status === 'done'
      )
  )

  const assistant = conversation.messages.find((message) => message.role === 'assistant')
  expect(assistant?.kind).toBe('image')

  const attachment = assistant?.images?.[0]
  expect(attachment).toMatchObject({ provider: 'sdwebui', width: 512, height: 512 })
  expect(attachment?.file).toBeTruthy()
  expect(
    (await stat(join(dataDir, 'images', conversation.id, attachment!.file))).isFile()
  ).toBe(true)
})

test('停止生图保留停止状态', async () => {
  const fakeModel = await startFakeModel({ chunks: ['收到。'], delayMs: 10 })
  fake = fakeModel
  const fakeImage = await startFakeImage({ delayMs: 8000 })
  image = fakeImage

  launched = await launchApp()
  const { page, dataDir } = launched
  await configureModel(page, fakeModel.baseUrl)
  await configureImageProfile(page, fakeImage.baseUrl)

  await page.getByLabel('新建对话').click()
  await page.getByRole('button', { name: '生图', exact: true }).click()
  await page.getByLabel('消息输入').fill('一只白猫')
  await page.getByLabel('消息输入').press('Enter')

  const skeleton = page.getByTestId('image-skeleton')
  await expect(skeleton).toBeVisible()
  await skeleton.getByRole('button', { name: '停止生成' }).click()

  await expect(page.getByText('已停止')).toBeVisible({ timeout: 15_000 })
  await expect(page.getByRole('button', { name: '重试' })).toBeVisible()
  await expect(page.getByRole('button', { name: /查看图片/ })).toHaveCount(0)
  await expect.poll(() => fakeImage.interrupted(), { timeout: 10_000 }).toBe(true)

  const conversation = await waitForConversation(
    dataDir,
    (item) =>
      item.messages.some(
        (message) =>
          message.role === 'assistant' &&
          message.kind === 'image' &&
          message.status === 'aborted'
      )
  )

  const assistant = conversation.messages.find((message) => message.role === 'assistant')
  expect(assistant?.images).toEqual([])
})

test('/image 前缀按生图处理', async () => {
  const fakeModel = await startFakeModel({ chunks: ['收到。'], delayMs: 10 })
  fake = fakeModel
  const fakeImage = await startFakeImage({ delayMs: 2000 })
  image = fakeImage

  launched = await launchApp()
  const { page, dataDir } = launched
  await configureModel(page, fakeModel.baseUrl)
  await configureImageProfile(page, fakeImage.baseUrl)

  await page.getByLabel('新建对话').click()
  const chatModeButton = page.getByRole('button', { name: '对话', exact: true })
  await expect(chatModeButton).toHaveAttribute('aria-pressed', 'true')

  await page.getByLabel('消息输入').fill('/image 小雨中的街道')
  await page.getByLabel('消息输入').press('Enter')

  await expect(page.getByLabel('我的消息')).toContainText('小雨中的街道')
  await expect(page.getByLabel('我的消息')).not.toContainText('/image')
  await expect(
    page.getByLabel('我的消息').getByText('生图', { exact: true })
  ).toBeVisible()
  await expect.poll(() => fakeImage.requests[0]?.prompt).toBe('小雨中的街道')

  await expect(
    page.getByRole('button', { name: '查看图片 小雨中的街道' })
  ).toBeVisible({ timeout: 20_000 })

  const conversation = await waitForConversation(
    dataDir,
    (item) =>
      item.messages.some(
        (message) =>
          message.role === 'assistant' &&
          message.kind === 'image' &&
          message.status === 'done'
      )
  )

  const userMessage = conversation.messages.find((message) => message.role === 'user')
  expect(userMessage).toMatchObject({ kind: 'image', content: '小雨中的街道' })
})

test('切换人格后注入系统提示', async () => {
  const fakeModel = await startFakeModel({ chunks: ['你好。'], delayMs: 10 })
  fake = fakeModel
  launched = await launchApp()
  const { page, dataDir } = launched
  await configureModel(page, fakeModel.baseUrl)
  await page.getByLabel('新建对话').click()

  const personaSelect = page.getByLabel('选择人格')
  await personaSelect.selectOption({ label: '编程搭子' })
  await expect(personaSelect).toHaveValue('builtin:coder')

  await page.getByLabel('消息输入').fill('你好')
  await page.getByLabel('消息输入').press('Enter')
  await expect(page.getByLabel('助手消息')).toContainText('你好。')

  const conversation = await waitForConversation(
    dataDir,
    (item) =>
      item.personaId === 'builtin:coder' &&
      item.messages.some(
        (message) => message.role === 'assistant' && message.status === 'done'
      )
  )

  expect(conversation.messages.map((message) => message.role)).not.toContain('system')

  await expect.poll(() => fakeModel.requests[0]?.messages[0]?.role).toBe('system')
  expect(fakeModel.requests[0].messages[0].content).toContain('软件工程师')
})

test('导入并发送表情包', async () => {
  const fakeModel = await startFakeModel({ chunks: ['收到。'], delayMs: 10 })
  fake = fakeModel

  const dir = await mkdtemp(join(tmpdir(), 'ai-chat-sticker-'))
  stickerDir = dir
  const stickerPath = join(dir, '开心.png')
  await writeFile(stickerPath, makePng(64, 64))

  launched = await launchApp()
  const { page, dataDir, app } = launched
  await configureModel(page, fakeModel.baseUrl)

  await app.evaluate(
    ({ dialog }, filePath) => {
      ;(dialog as unknown as { showOpenDialog: () => Promise<unknown> }).showOpenDialog =
        async () => ({ canceled: false, filePaths: [filePath] })
    },
    stickerPath
  )

  await page.getByLabel('打开设置').click()
  const dialog = page.getByRole('dialog', { name: '设置' })
  await dialog.getByRole('tab', { name: '表情包' }).click()
  await dialog.getByRole('button', { name: '导入表情包' }).click()

  await expect(dialog.getByText('已导入 1 个表情包')).toBeVisible()
  await expect(dialog.getByRole('button', { name: '删除 开心' })).toBeVisible()
  await dialog.getByRole('button', { name: '关闭设置' }).click()

  await page.getByLabel('新建对话').click()
  await page.getByRole('button', { name: '表情与表情包' }).click()
  await page.getByRole('tab', { name: '表情包' }).click()
  await page.getByRole('button', { name: '发送表情包 开心' }).click()

  await expect(page.getByLabel('我的消息').getByRole('img', { name: '开心' })).toBeVisible()

  const conversation = await waitForConversation(
    dataDir,
    (item) =>
      item.messages.some((message) => message.role === 'user' && message.kind === 'sticker')
  )

  const userMessage = conversation.messages.find((message) => message.kind === 'sticker')
  expect(userMessage).toMatchObject({ content: '开心' })
  expect(userMessage?.sticker).toMatchObject({ name: '开心', source: 'user' })
})

test('助手回复中的表情标记渲染为图片', async () => {
  const fakeModel = await startFakeModel({
    chunks: ['收到 ', '[sticker:微笑]'],
    delayMs: 20
  })
  fake = fakeModel
  launched = await launchApp()
  const { page } = launched
  await configureModel(page, fakeModel.baseUrl)

  await page.getByLabel('新建对话').click()
  await page.getByLabel('消息输入').fill('发个表情')
  await page.getByLabel('消息输入').press('Enter')

  const assistant = page.getByLabel('助手消息')
  await expect(assistant).toContainText('收到')
  await expect(assistant.getByRole('img', { name: '表情包 微笑' })).toHaveCount(1)
  await expect(assistant).not.toContainText('[sticker:')
})
```

- [ ] **Step 2: 运行确认失败**

Run: `npx playwright test`

Expected: FAIL，提示无法解析 `./fake-image`，或 `configureImageProfile` 不是 `./helpers` 的导出。

- [ ] **Step 3: 实现假生图服务与辅助函数**

`tests/e2e/fake-image.ts`：

```ts
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { deflateSync } from 'node:zlib'

export interface FakeImageRequest {
  prompt: string
  negative_prompt?: string
  width: number
  height: number
  steps: number
  sampler_name?: string
}

export interface FakeImageOptions {
  delayMs?: number
  width?: number
  height?: number
}

export interface FakeImage {
  baseUrl: string
  requests: FakeImageRequest[]
  interrupted: () => boolean
  close: () => Promise<void>
}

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

function crc32(buffer: Buffer): number {
  let crc = 0xffffffff

  for (const byte of buffer) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  }

  return (crc ^ 0xffffffff) >>> 0
}

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length, 0)

  const typeBuffer = Buffer.from(type, 'ascii')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0)

  return Buffer.concat([length, typeBuffer, data, crc])
}

export function makePng(width: number, height: number): Buffer {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr.writeUInt8(8, 8)
  ihdr.writeUInt8(6, 9)
  ihdr.writeUInt8(0, 10)
  ihdr.writeUInt8(0, 11)
  ihdr.writeUInt8(0, 12)

  const row = Buffer.alloc(width * 4 + 1)
  for (let x = 0; x < width; x += 1) {
    const offset = 1 + x * 4
    row[offset] = 220
    row[offset + 1] = 200
    row[offset + 2] = 180
    row[offset + 3] = 255
  }

  const raw = Buffer.concat(Array.from({ length: height }, () => row))

  return Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0))
  ])
}

export async function startFakeImage(options: FakeImageOptions = {}): Promise<FakeImage> {
  const delayMs = options.delayMs ?? 200
  const width = options.width ?? 512
  const height = options.height ?? 512
  const requests: FakeImageRequest[] = []

  let interruptedFlag = false
  let startedAt = Date.now()

  const server = createServer((request, response) => {
    if (request.method === 'POST' && request.url?.endsWith('/sdapi/v1/txt2img')) {
      let raw = ''
      request.on('data', (part) => {
        raw += part
      })
      request.on('end', () => {
        let body: FakeImageRequest
        try {
          body = JSON.parse(raw) as FakeImageRequest
        } catch {
          body = { prompt: '', width, height, steps: 20 }
        }
        requests.push(body)
        startedAt = Date.now()

        const timer = setTimeout(() => {
          response.writeHead(200, { 'Content-Type': 'application/json' })
          response.end(
            JSON.stringify({ images: [makePng(width, height).toString('base64')] })
          )
        }, delayMs)

        response.on('close', () => clearTimeout(timer))
      })
      return
    }

    if (request.method === 'GET' && request.url?.endsWith('/sdapi/v1/progress')) {
      const ratio = Math.min(0.99, (Date.now() - startedAt) / delayMs)
      response.writeHead(200, { 'Content-Type': 'application/json' })
      response.end(
        JSON.stringify({
          progress: ratio,
          state: {
            sampling_step: Math.max(1, Math.round(ratio * 20)),
            sampling_steps: 20
          }
        })
      )
      return
    }

    if (request.method === 'POST' && request.url?.endsWith('/sdapi/v1/interrupt')) {
      interruptedFlag = true
      response.writeHead(200, { 'Content-Type': 'application/json' })
      response.end(JSON.stringify({}))
      return
    }

    if (request.method === 'GET' && request.url?.endsWith('/sdapi/v1/options')) {
      response.writeHead(200, { 'Content-Type': 'application/json' })
      response.end(JSON.stringify({ sd_model_checkpoint: 'fake' }))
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
    baseUrl: `http://127.0.0.1:${port}`,
    requests,
    interrupted: () => interruptedFlag,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      })
  }
}
```

把 `tests/e2e/fake-model.ts` 整体替换为：

```ts
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

export interface FakeModelOptions {
  chunks?: string[]
  delayMs?: number
}

export interface FakeChatRequest {
  messages: { role: string; content: string }[]
}

export interface FakeModel {
  baseUrl: string
  requests: FakeChatRequest[]
  close: () => Promise<void>
}

const DEFAULT_CHUNKS = ['你好', '，我是', '假模型。']

export async function startFakeModel(options: FakeModelOptions = {}): Promise<FakeModel> {
  const chunks = options.chunks ?? DEFAULT_CHUNKS
  const delayMs = options.delayMs ?? 20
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
        try {
          requests.push(JSON.parse(raw) as FakeChatRequest)
        } catch {
          requests.push({ messages: [] })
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

在 `tests/e2e/helpers.ts` 末尾追加：

```ts
export async function configureImageProfile(
  page: Page,
  baseUrl: string,
  options: { width?: number; height?: number } = {}
): Promise<void> {
  const dialog = page.getByRole('dialog', { name: '设置' })

  if (!(await dialog.isVisible())) {
    await page.getByLabel('打开设置').click()
  }

  await expect(dialog).toBeVisible()
  await dialog.getByRole('tab', { name: '生图服务' }).click()

  const form = dialog.getByRole('form', { name: '生图配置表单' })
  const width = options.width ?? 512
  const height = options.height ?? 512

  await form.getByLabel('生图配置名称').fill('本地假生图')
  await form.getByLabel('服务类型').selectOption({ label: 'SD WebUI' })
  await form.getByLabel('Base URL').fill(baseUrl)
  await form.getByLabel('宽度').fill(String(width))
  await form.getByLabel('高度').fill(String(height))
  await form.getByRole('button', { name: '保存生图配置' }).click()
  await expect(form.getByRole('status')).toHaveText('已保存')

  await dialog.getByRole('button', { name: '关闭设置' }).click()
  await expect(dialog).toBeHidden()
}
```

**说明：**

- 假生图服务必须返回真正可解码的 PNG：`assertPng` 只读签名与 IHDR，但浏览器要读出 `naturalWidth`，因此 `IDAT` 必须是合法 zlib 数据。
- 定时器在 `response.on('close')` 中清理，不能监听 `request.on('close')`——请求体读完就会触发，会误清尚未返回的响应。
- 生图配置保存时 `model` 留空，元信息只有 `sdwebui · 512×512`；`EMPTY_FORM` 默认高度是 768，所以辅助函数必须显式填高度 512。
- 测试内用局部 `const fakeModel` / `const fakeImage`，再赋值给外层变量供 `afterEach` 清理，避免 TypeScript 在 `expect.poll` 闭包中丢失窄化。

- [ ] **Step 4: 运行确认通过**

Run: `npm run test:e2e`

Expected: 先执行 `electron-vite build`，再运行 Playwright，11 个用例全部通过（Plan A 的 5 个 + 本任务的 6 个）。

Run: `npm run typecheck`

Expected: 无类型错误。

- [ ] **Step 5: 交付验收**

按顺序执行：

```powershell
npm run typecheck
npx vitest run
npm run build
npm run test:e2e
```

Expected:

- `typecheck` 无错误。
- `vitest` 全部通过（单元测试 + 组件测试）。
- `build` 生成 `out/main/index.js`、`out/preload/index.js`、`out/renderer/index.html`。
- `test:e2e` 11 个用例全部通过。

用 `npm run dev` 启动开发模式，逐项确认：

1. 生图服务配置：OpenAI 兼容 / SD WebUI / ComfyUI 三种服务均可保存，列表出现该项并标记「默认」；API Key 显示掩码，留空保存不覆盖原密钥。
2. 尺寸校验：宽度或高度不是 64 的倍数、或超出 256–2048 时保存被拒绝并给出提示；采样步数限制在 1–150。
3. 生图模式：切换到「生图」后输入区占位变为「描述画面，Enter 生成，Shift+Enter 换行」；无生图配置时发送禁用，点击「生图服务：未配置」直接打开设置。
4. `/image ` 前缀：对话模式下发送 `/image 提示词`，用户气泡带「生图」标签、正文不含前缀；会话标题取提示词前 30 字。
5. 生成中：骨架按目标尺寸等比显示，有进度与「停止生成」；点击后显示「已停止」与「重试」，不展示图片。
6. 完成后：单图最大 512×512、圆角 8px；点击打开灯箱，Esc 关闭后焦点回到图片按钮；元信息为 `provider · model · 宽×高`。
7. 失败：把 Base URL 改为不可达地址后生图，错误落在助手消息内，「重试」可用，应用不崩溃。
8. 「重新生成」「复制提示词」「打开所在文件夹」均可用，打开目录定位到该会话的图片文件夹。
9. 人格：内置 5 个人格可切换；新建会话继承当前选择；自定义人格可新增、编辑、复制、删除。
10. 人格注入：切换为人格后发送消息，模型收到第一条 `system`；会话 JSON 中不出现 `system` 消息。
11. 表情包：多选导入成功，重名自动加后缀；超过 5MB 或不支持格式给出行级错误；改名、删除（二次确认）后立即生效，重启后仍在。
12. 发送表情包：点击即发送，用户气泡只显示图片；助手正常回复文本。
13. Emoji 面板：最近使用生效，方向键 / Home / End 可导航，Esc 关闭；生图模式只显示 Emoji 标签页。
14. 单任务锁：生图进行中无法发送文本，文本流式中无法生图，均提示「请先停止当前生成」。
15. 重启：会话中的人格、图片消息、表情包列表均保留，图片通过 `media://` 正常显示。

逐条核对设计文档，全部满足才进入 Plan C：

| 设计文档条目 | 本计划落点 | 结论 |
| --- | --- | --- |
| 3 数据模型（Persona / Sticker / ImageProfile / ImageAttachment） | Task 1、Task 2、Task 10 | 覆盖 |
| 5 人格注入为第一条 system 且不写入 messages | Task 3 | 覆盖 |
| 5 上下文预算与记忆段预留 | Task 3（人格与表情指令） | 覆盖（记忆段在 Plan C） |
| 6.2 预设人格 CRUD 与内置只读 | Task 1、Task 2、Task 6、Task 7 | 覆盖 |
| 6.3 表情包导入、改名、删除与内置资源 | Task 8、Task 9、Task 10 | 覆盖 |
| 6.4 生图配置（OpenAI / SD WebUI / ComfyUI） | Task 4、Task 5、Task 6 | 覆盖 |
| 7 生图流程、进度、停止与落盘 | Task 12、Task 13 | 覆盖 |
| 8.1 布局（头部人格与模型下拉） | Task 3 | 覆盖 |
| 8.2 消息区（骨架、灯箱、元信息、表情包渲染） | Task 11、Task 13 | 覆盖 |
| 8.3 输入区（模式切换、`/image ` 前缀、生图配置入口） | Task 13 | 覆盖 |
| 8.4 设置弹窗（四个分类页） | Task 6、Task 7、Task 9 | 覆盖 |
| 8.7 无障碍（图片按钮 aria-label、灯箱焦点、进度条） | Task 11、Task 13 | 覆盖 |
| 9 测试策略（适配器单测、组件测试、E2E） | Task 2–14 | 覆盖 |
| 12 验收标准中生图、人格、表情包部分 | Task 14、本任务 Step 5 | 覆盖 |

同时确认以下一致性约束仍然成立：

- 主进程是唯一写盘方；图片只写入 `imagesRoot/<conversationId>/`。
- 渲染层只拿 `apiKeyMasked`；生图密钥同样只存主进程 `safeStorage`。
- 全局单任务锁：文本与生图共用，`chat:send` 与 `image:generate` 互斥。
- 事件通道为 `image:progress` / `image:done` / `image:error`，与 Plan C 保持一致。
- `media://` 只映射 `images` / `stickers/user` / `stickers/builtin` 三个根目录，不接受任意路径。
- 图片消息不进入文本上下文，也不经过 Markdown 渲染。

- [ ] **Step 6: 提交**

```powershell
git add tests/e2e/app.spec.ts tests/e2e/fake-model.ts tests/e2e/fake-image.ts tests/e2e/helpers.ts
git commit -m "test: cover persona, stickers and image generation"
```

Plan B 到此结束。下一步执行 `2026-10-18-ai-chat-memory-and-release.md`。
