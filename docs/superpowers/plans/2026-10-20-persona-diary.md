# 人格日记功能实现计划

> 依据：`docs/superpowers/specs/2026-10-20-diary-design.md`。按用户要求，所有任务完成后统一提交一次，不在中途 commit。

**目标：** 为人格增加每日自动日记：跨会话聚合当天对话、按人格第一人称生成、启动补写、注入后续对话，并提供侧边栏入口与浏览/编辑界面。

**架构：** 主进程新增独立 `DiaryService`，日记按人格存于 `diaries/<personaKey>.json`；生成走 `ChatService.complete`，注入复用 `buildContextMessages` 的 system 段落；渲染进程新增 `DiaryView` 与 zustand 状态。

**技术栈：** Electron 33、TypeScript、React 18、Zustand、Tailwind、Vitest、Playwright

---

## 文件结构

| 文件 | 职责 |
| --- | --- |
| `src/shared/types.ts` | 新增 `DiaryEntry` 等类型与 `AppApi` 方法 |
| `src/main/diary/store.ts` | 按人格读写日记文件、归一化、upsert/update/remove/list |
| `src/main/diary/digest.ts` | 本地日期分组、有效消息过滤、摘要截断与采样 |
| `src/main/diary/prompt.ts` | 生成提示词、JSON/纯文本解析 |
| `src/main/diary/inject.ts` | 最近日记注入块 |
| `src/main/diary/service.ts` | 生成、补写、编辑、删除、列表 |
| `src/main/diary/index.ts` | 统一导出 |
| `src/main/ipc.ts` | 注册 diary IPC、注入日记块 |
| `src/main/index.ts` | 实例化服务、启动补写 |
| `src/preload/index.ts` | 暴露 4 个方法 + `onDiaryUpdated` |
| `src/renderer/src/components/DiaryView.tsx` | 日记主区域 |
| `src/renderer/src/stores/chatStore.ts` | 日记状态与动作 |
| `src/renderer/src/App.tsx` | 视图切换 |
| `src/renderer/src/components/Sidebar.tsx` | 日记入口 |
| `tests/unit/diary-*.test.ts` | 单元测试 |
| `tests/component/diary-view.test.tsx` | 组件测试 |

---

## Task 1: 共享类型与 IPC 契约

**文件：** 修改 `src/shared/types.ts`

- [ ] 新增 `DiaryEntry`、`DiaryListResult`、`DiaryGenerateResult`、`DiaryUpdateInput`、`DiaryUpdatedPayload`
- [ ] `AppApi` 增加 `listDiaries` / `generateDiary` / `updateDiary` / `deleteDiary` / `onDiaryUpdated`
- [ ] 新增常量 `DIARY_LIMITS = { title: 40, content: 5000, mood: 12, keywords: 6, keyword: 12 }`

验证：`npm run typecheck` 在补全实现前会报 preload 未实现，属于预期。

---

## Task 2: 日记存储

**文件：** 新建 `src/main/diary/store.ts`

接口：

```ts
export class DiaryStore {
  constructor(dataDir: string, options?: { now?: () => number; createId?: () => string })
  async list(personaId: string | null): Promise<DiaryEntry[]>
  async upsert(entry: DiaryEntry): Promise<DiaryEntry>
  async update(personaId: string | null, date: string, patch: { title?: string; content?: string; mood?: string; edited?: boolean }): Promise<DiaryEntry>
  async remove(personaId: string | null, date: string): Promise<void>
}
```

- 文件：`join(dataDir, 'diaries', `${personaKeyOf(personaId)}.json`)`
- 结构：`{ version: 1, personaId, entries }`
- `KeyedQueue` 按文件串行；`atomicWriteJson`
- 归一化：丢弃缺 `id`/`date`/`title`/`content`、日期非法条目；同日保留 `updatedAt` 最新；按日期降序返回
- `upsert` 按 `date` 覆盖，other 字段沿用新值
- `update` 仅改存在的条目；`edited` 置 true；不存在时抛 `AppError('not_found', '日记不存在')`
- 文件损坏返回空列表并吞掉异常

测试 `tests/unit/diary-store.test.ts`：
1. 写入后按日期倒序读取
2. 同日期 upsert 只保留一条
3. 非法条目被丢弃
4. update 置 edited 并改 updatedAt
5. remove 只删目标日期

---

## Task 3: 日期分组与摘要

**文件：** 新建 `src/main/diary/digest.ts`

```ts
export interface DiaryMessage {
  role: 'user' | 'assistant'
  content: string
  createdAt: number
  conversationId: string
}

export function localDateKey(timestamp: number): string
export function collectDayMessages(
  conversations: Array<{ id: string; personaId: string | null; messages: ChatMessage[] }>,
  personaId: string | null,
  date: string
): DiaryMessage[]
export function buildDiaryDigest(messages: DiaryMessage[]): string
export function meetsDiaryThreshold(messages: DiaryMessage[]): boolean
```

- `localDateKey` 用 `getFullYear/getMonth/getDate` 补零
- `collectDayMessages` 只保留 `kind === 'text'`、`status === 'done'`、角色为 user/assistant、内容非空
- 门槛：总数 ≥ 2 且至少 1 条用户消息
- `buildDiaryDigest`：`HH:mm 用户：内容`，单条截 300 字；超过 4000 字时按索引均匀采样（首尾必留）

测试 `tests/unit/diary-digest.test.ts`：
1. 跨会话同日消息按时间排序
2. 过滤图片/表情/失败/流式消息
3. 门槛：仅一条用户消息不通过
4. 单条与整体截断
5. 时区边界（用本地时间构造）

---

## Task 4: 提示词与解析

**文件：** 新建 `src/main/diary/prompt.ts`

```ts
export function buildDiaryMessages(input: {
  persona: Persona | null
  date: string
  digest: string
}): ChatRequestMessage[]

export function parseDiaryOutput(raw: string): {
  title: string
  content: string
  mood?: string
  keywords?: string[]
}
```

- system：`persona?.systemPrompt` + 日记写作要求（第一人称、只依据摘要、300–600 字、JSON 输出）
- user：`日期：${date}\n\n${digest}`
- 解析：先剥 ```json 围栏，再 `JSON.parse`；失败时首行标题、其余正文
- 标题/正文为空时抛 `AppError('server', '日记生成失败')`
- 裁剪按 `DIARY_LIMITS`

测试 `tests/unit/diary-prompt.test.ts`：合法 JSON、带围栏 JSON、纯文本兜底、空输出报错、超长截断、keywords 去重截断。

---

## Task 5: 注入块

**文件：** 新建 `src/main/diary/inject.ts`

```ts
export function buildDiaryBlock(entries: DiaryEntry[], now?: number): string | null
```

- 过滤 7 天内、按日期倒序取 2 篇
- 每篇 `YYYY年M月D日 标题` + 正文截 300 字
- 总长 ≤ 600 字；放不下时保留较新一篇
- 头部说明「仅供保持叙事连续，不要主动复述或提及日记本身」

测试 `tests/unit/diary-inject.test.ts`：空数组、7 天过滤、最多 2 篇、截断、总长上限。

---

## Task 6: 日记服务

**文件：** 新建 `src/main/diary/service.ts`

```ts
export interface DiaryServiceDeps {
  store: DiaryStore
  repo: Pick<ConversationRepo, 'list' | 'get'>
  configStore: Pick<ConfigStore, 'getPersona' | 'getProfileSecret' | 'getConfig'>
  chatService: Pick<ChatService, 'complete'>
  onUpdated?: (personaId: string | null) => void
  onError?: (error: unknown) => void
  now?: () => number
}

export class DiaryService {
  async list(personaId: string | null): Promise<DiaryListResult>
  async generate(personaId: string | null, date: string): Promise<DiaryGenerateResult | null>
  async backfill(): Promise<{ generated: number; failed: number }>
  async update(input: DiaryUpdateInput): Promise<DiaryEntry>
  async delete(personaId: string | null, date: string): Promise<void>
}
```

- `generate`：
  1. 校验日期格式
  2. 已存在且 `edited` → 直接返回 `{ entry, created: false }`
  3. 收集该人格全部会话的目标日消息；不达门槛返回 `null`
  4. 取最近会话 `profileId`，否则 `config.activeProfileId`；缺失抛 `AppError('not_found', '请先配置模型')`
  5. `complete({ temperature: 0.7, maxTokens: 800 })`
  6. 解析 → 组装条目（保留已有 `createdAt`、`conversationIds`、`messageCount`、`lastMessageAt`）
  7. `store.upsert` → `onUpdated`
- 并发：`Set<`${personaKey}:${date}`>` 防重入，重复时抛 `AppError('server', '正在生成中')`
- `backfill`：
  1. 汇总全部会话，按人格记录最近 7 天有消息的日期
  2. 跳过已有日记；当天日期仅在 `now` 的本地小时 ≥ 20 时纳入
  3. 过去日期升序；每人格最多 3 篇、全局 10 篇
  4. 逐条 `generate`，失败计入 `failed` 并 `onError`
- `update`：`store.update` 后 `onUpdated`
- `delete`：`store.remove` 后 `onUpdated`

测试 `tests/unit/diary-service.test.ts`：正常生成、无消息返回 null、edited 不覆盖、覆盖自动条目、未配置模型报错、并发拒绝、backfill 20:00 规则与上限、失败继续。

---

## Task 7: 主进程接线与注入

**文件：** 修改 `src/main/ipc.ts`、`src/main/index.ts`、新建 `src/main/diary/index.ts`

- `IpcDeps` 增加 `diaryService: DiaryService`
- 注册：
  - `diary:list` → `diaryService.list(personaId)`
  - `diary:generate` → `diaryService.generate(personaId, date)`
  - `diary:update` → `diaryService.update(input)`
  - `diary:delete` → `diaryService.remove(personaId, date)`
- `chat:send` 中读取 `diaryStore` 同人格最近条目，`buildDiaryBlock` 结果作为新参数 `diaryBlock` 传给 `buildContextMessages`
- `src/main/chat/context.ts` 增加 `diaryBlock?: string | null`，拼在 `activeRecallBlock` 之后
- `src/main/index.ts` 构造 `DiaryStore` / `DiaryService`，`onUpdated` 推送 `diary:updated`；`createWindow()` 后 `void diaryService.backfill()`

测试：更新 `tests/unit/context.test.ts` 覆盖 diaryBlock 顺序；新增 IPC 层不单独测试（由 service 覆盖）。

---

## Task 8: preload 白名单

**文件：** 修改 `src/preload/index.ts`

```ts
listDiaries: (personaId) => ipcRenderer.invoke('diary:list', { personaId }),
generateDiary: (personaId, date) => ipcRenderer.invoke('diary:generate', { personaId, date }),
updateDiary: (input) => ipcRenderer.invoke('diary:update', input),
deleteDiary: (personaId, date) => ipcRenderer.invoke('diary:delete', { personaId, date }),
onDiaryUpdated: (callback) => subscribe('diary:updated', callback)
```

验证：`npm run typecheck`。

---

## Task 9: 渲染进程状态

**文件：** 修改 `src/renderer/src/stores/chatStore.ts`

新增字段：`diaryOpen`、`diaryPersonaId`、`diaries`、`diaryLoading`、`diaryError`

新增动作：

```ts
openDiary(): void            // 设置 diaryOpen 与当前会话人格，加载列表
closeDiary(): void
setDiaryPersona(id: string | null): Promise<void>
generateDiary(date: string): Promise<void>
updateDiary(input): Promise<void>
deleteDiary(date: string): Promise<void>
```

- `init` 中订阅 `onDiaryUpdated`，人格匹配时刷新
- 生成/编辑/删除失败写入 `diaryError`
- 生成中 `diaryLoading` 为 true

组件测试通过 props mock，store 逻辑由以下行为覆盖：列表加载、人格切换、生成后刷新。

---

## Task 10: 日记界面与入口

**文件：** 新建 `src/renderer/src/components/DiaryView.tsx`；修改 `Sidebar.tsx`、`App.tsx`

- `DiaryView` props：
  ```ts
  interface DiaryViewProps {
    personas: Persona[]
    currentPersonaId: string | null
    personaId: string | null
    entries: DiaryEntry[]
    loading: boolean
    error: string | null
    today: string
    onClose: () => void
    onChangePersona: (id: string | null) => void
    onGenerate: (date: string) => void
    onSave: (input: { date: string; title: string; content: string; mood?: string }) => void
    onDelete: (date: string) => void
  }
  ```
- 布局：顶栏 + 左侧日期列表 + 右侧正文；编辑态 textarea；删除 `window.confirm`
- 空状态、生成中禁用、错误状态行
- `Sidebar` 增加 `diaryOpen`、`onOpenDiary` props 与按钮
- `App`：`store.diaryOpen` 时主区域渲染 `DiaryView`，隐藏 Composer 与 ChatHeader

测试 `tests/component/diary-view.test.tsx`：空状态、列表选择、编辑保存回调、删除确认、生成按钮禁用。

---

## Task 11: 端到端与回归

- [ ] `npm run typecheck`
- [ ] `npm test`
- [ ] 新增 `tests/e2e/diary.spec.ts`：启动 → 点侧边栏「日记」→ 空状态 → 返回对话
- [ ] 手动验证：无模型时点生成提示「请先配置模型」
- [ ] 全部通过后统一提交

---

## 自检

- 规格 §3 类型 → Task 1/2
- §4 存储 → Task 2
- §5 生成 → Task 3/4/6
- §6 启动补写 → Task 6/7
- §7 注入 → Task 5/7
- §8 UI → Task 9/10
- §9 IPC → Task 1/7/8
- §10 错误处理 → Task 2/4/6
- §11 测试 → 各 Task 测试 + Task 11
