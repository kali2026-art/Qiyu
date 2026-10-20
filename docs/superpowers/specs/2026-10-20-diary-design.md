# 人格日记功能设计

日期：2026-10-20
状态：待复核

## 1. 背景与目标

现有记忆系统按「会话 × 人格」隔离，包含事实记忆、情节记忆、知识图谱与习惯观察。它们回答的是「记住了什么」，但缺少一条跨会话的连续叙事：人格无法感知「昨天和这个人聊了什么、当时是什么心情」。

本功能为人格增加**每日日记**：

- AI 以人格第一人称，自动汇总该人格当天在所有会话里的对话，写成一篇日记
- 日记按人格隔离，可跨会话汇总
- 最近日记会注入后续对话，帮助人格保持连续感
- 用户可在侧边栏进入日记视图，按日期浏览、手动补写、编辑和删除

参考产品形态：AI 伙伴类应用（如 ackem）的「AI 自动写日记 + 回忆注入」。本项目不引入云同步、分享或多人可见范围。

## 2. 非目标

- 不做用户手写日记（日记视角固定为 AI 人格）
- 不做日记导出、分享、图片排版
- 不做跨人格共享日记
- 不改变现有记忆模型（`MemoryItem` / `MemoryEpisode` / `KnowledgeTriple`）与隔离规则
- 不做定时器常驻后台生成；只在启动时补写与用户手动触发时生成

## 3. 数据模型

```ts
export interface DiaryEntry {
  id: string
  personaId: string | null
  date: string // 'YYYY-MM-DD'，本地时区
  title: string
  content: string // 人格第一人称，允许换行分段
  mood?: string // 情绪关键词，如「平静」「雀跃」
  keywords?: string[]
  conversationIds: string[] // 当天参与汇总的会话
  messageCount: number // 参与汇总的有效消息数
  lastMessageAt: number // 汇总时源消息的最新时间
  edited?: boolean // 用户手动编辑过，自动生成不再覆盖
  createdAt: number
  updatedAt: number
}

export interface DiaryListResult {
  personaId: string | null
  entries: DiaryEntry[] // 按 date 降序
}

export interface DiaryGenerateResult {
  entry: DiaryEntry
  created: boolean // false 表示覆盖了已有自动日记
}

export interface DiaryUpdateInput {
  personaId: string | null
  date: string
  title?: string
  content?: string
  mood?: string
}
```

`AppApi` 新增：

```ts
listDiaries: (personaId: string | null) => Promise<DiaryListResult>
generateDiary: (personaId: string | null, date: string) => Promise<DiaryGenerateResult>
updateDiary: (input: DiaryUpdateInput) => Promise<DiaryEntry>
deleteDiary: (personaId: string | null, date: string) => Promise<void>
onDiaryUpdated: (callback: (payload: { personaId: string | null }) => void) => () => void
```

约束：

- `date` 必须是 `YYYY-MM-DD` 且能解析为有效本地日期，否则报「日期格式不正确」
- `title` 截断 40 字，`content` 截断 5000 字，`mood` 截断 12 字；空标题回退为「YYYY年M月D日」
- `keywords` 最多 6 个，单个截断 12 字

## 4. 存储

- 路径：`<dataDir>/diaries/<personaKey>.json`
- 文件结构：`{ version: 1, personaId, entries: DiaryEntry[] }`
- 复用 `personaKeyOf`：`null` 人格写入 `__none__`
- 复用 `KeyedQueue` + `atomicWriteJson` + `readJson`；按 `personaKey` 串行写入
- 读取时逐条白名单归一化：缺 `id`/`date`/`title`/`content` 或 `date` 非法的条目静默丢弃；同一 `date` 只保留 `updatedAt` 最新的一条
- 文件不存在时返回空列表；JSON 损坏时按空列表处理并打印错误，不阻塞应用启动

无需修改 `ConversationRepo` 与 `MemoryStore`。

## 5. 生成流程

### 5.1 取数

1. `repo.list()` 遍历全部会话，筛出 `personaId` 与目标一致的会话（`null` 视为默认助手）
2. `repo.get(id)` 取完整消息，只保留 `status === 'done'`、`kind === 'text'`、`role` 为 `user`/`assistant` 的消息
3. 按 `createdAt` 的本地日期分组，取目标日期的消息
4. 门槛：至少 2 条有效消息，且至少 1 条来自用户；不满足时返回 `null`，不创建空日记

### 5.2 摘要

`buildDiaryDigest(messages)` 输出纯文本：

```
时间 角色：内容
09:12 用户：……
09:13 人格：……
```

- 单条内容截断 300 字，整体上限 4000 字
- 超出上限时按轮次均匀采样（保留首尾），不做模型压缩，减少一次调用

### 5.3 提示词

`buildDiaryMessages(persona, digest, date)`：

- system：人格 `systemPrompt`（若有）+ 日记写作要求
- user：当天日期、对话摘要、输出格式

要求要点：

- 第一人称，写「今天和对方聊了什么、我怎么想、我的感受」，不要逐条复述对话
- 不编造摘要之外的事实；没有内容的时段略过
- 300–600 字，分 2–4 段
- 只输出 JSON：`{ "title": "...", "content": "...", "mood": "...", "keywords": ["..."] }`

### 5.4 调用与写入

- 模型配置：该人格最近更新会话的 `profileId`；没有会话时用 `config.activeProfileId`；仍为空则报「请先配置模型」
- `chatService.complete({ profile, messages, temperature: 0.7, maxTokens: 800 })`
- 解析失败时按纯文本兜底：首行作标题，其余作正文；仍为空则报「日记生成失败」
- 写入规则：
  - 同日期已有日记且 `edited` 为真 → 拒绝覆盖，返回已存在条目（`created: false`）
  - 同日期已有自动日记 → 覆盖，`created: false`
  - 无同日日记 → 新建，`created: true`
- 生成成功后推送 `diary:updated`

### 5.5 并发控制

- 服务内维护 `Set<personaKey + date>`，生成中重复请求直接返回「正在生成中」
- 写入走 `KeyedQueue`，避免同一人格文件并发写

## 6. 启动补写

启动后异步执行 `backfill()`，不阻塞窗口创建：

1. 遍历会话，按 `personaId` 聚合出「过去 7 天内有消息的日期」
2. 跳过已有日记的日期；对缺失日期按日期升序生成
3. 每人格最多补 3 篇，全局最多 10 篇；超出部分留待下次启动
4. **当天日记仅在本地时间 20:00 之后启动时自动生成**；20:00 前启动不生成当天，避免白天写出内容残缺的日记，由用户手动点「写今天的日记」补充
5. 已有当天日记且之后有新消息时：若 `edited` 为假且 `lastMessageAt` 早于最新消息时间，20:00 后启动会重写
6. 单篇失败只记录日志，不中断其余任务；整体失败只输出控制台错误

## 7. 注入

新增 `src/main/diary/inject.ts`：

```ts
export function buildDiaryBlock(entries: DiaryEntry[]): string | null
```

- 取最近 2 篇、且日期在 7 天内的日记
- 每篇：`YYYY年M月D日 标题` + 正文截断 300 字
- 总长上限 600 字，超出时优先保留较新一篇
- 输出格式：

```
【最近的日记】
以下是你最近写下的日记，仅供保持叙事连续，不要主动复述或提及日记本身。

2026年10月19日 雨里的散步
（正文）
```

接入 `src/main/ipc.ts` 的 `chat:send`：

- 按 `updated.personaId` 读取日记
- 作为独立段落拼入 `systemText`，顺序：人格提示 → 记忆块 → 主动回忆 → 日记块
- 读取失败时忽略日记，不影响发送

## 8. UI

### 8.1 侧边栏

在「设置」按钮上方新增「日记」按钮（图标 📔 + 文案，折叠时只显示图标），点击进入日记视图。日记视图打开时按钮高亮。

### 8.2 主区域

`DiaryView` 替换消息区与输入区（侧边栏保留）：

- 顶栏：标题「日记」+ 人格下拉 + 「写今天的日记」+「返回对话」
- 人格下拉：默认选中当前会话人格；选项为「默认助手」+ 全部人格
- 左侧日期列表（宽 240）：
  - 按月份分组，条目显示日期、标题、情绪
  - 选中项高亮；无日记时显示空状态
- 右侧正文：
  - 标题、日期、情绪、关键词
  - 正文按段落渲染
  - 按钮：「编辑」「删除」
  - 编辑态：标题输入 + 正文 textarea + 「保存」「取消」
  - 保存后 `edited: true`；删除需二次确认
- 状态行：生成中显示「正在写 YYYY-MM-DD 的日记…」并禁用生成按钮；错误显示可读文案
- 首次打开无日记：展示「还没有日记」+ 提示可点「写今天的日记」

### 8.3 状态管理

`chatStore` 新增：

```ts
diaryOpen: boolean
diaryPersonaId: string | null
diaries: DiaryEntry[]
diaryLoading: boolean
diaryError: string | null
openDiary(): void
closeDiary(): void
setDiaryPersona(personaId: string | null): Promise<void>
generateDiary(date?: string): Promise<void>
updateDiary(input): Promise<void>
deleteDiary(date: string): Promise<void>
```

- 打开日记时按当前会话人格加载
- 监听 `onDiaryUpdated`，若人格匹配则刷新列表
- 关闭日记不清空数据，再次打开直接复用并静默刷新

## 9. IPC 与接线

- `src/main/diary/store.ts`：`DiaryStore`（read/upsert/update/remove/list）
- `src/main/diary/digest.ts`：日期分组、门槛、摘要截断
- `src/main/diary/prompt.ts`：提示词与解析
- `src/main/diary/service.ts`：`DiaryService`（generate/backfill/update/delete/list）
- `src/main/diary/index.ts`：导出
- `src/main/ipc.ts`：注册 `diary:list/generate/update/delete`，`IpcDeps` 增加 `diaryService`
- `src/main/index.ts`：实例化 `DiaryService`，启动后 `void diaryService.backfill()`
- `src/preload/index.ts`：白名单新增 4 个方法与 `onDiaryUpdated`
- `src/shared/types.ts`：新增类型与 `AppApi` 方法

## 10. 错误处理

| 场景 | 行为 |
| --- | --- |
| 未配置模型 | 抛出「请先配置模型」，界面状态行展示 |
| 当天无有效对话 | 返回 `null`，界面提示「这天还没有聊过天」 |
| LLM 超时/网络错误 | 状态行展示「日记生成失败，请稍后重试」，不改动已有日记 |
| 输出非 JSON | 按纯文本兜底；正文为空才算失败 |
| 日记文件损坏 | 视为空列表，打印错误日志 |
| 用户已手改 | 自动生成跳过，不覆盖 |
| 并发生成 | 返回「正在生成中」，不重复调用 |

## 11. 测试

单元测试：

- `tests/unit/diary-store.test.ts`：读写、归一化丢弃非法条目、同日去重、删除
- `tests/unit/diary-digest.test.ts`：本地日期分组、门槛、消息过滤、摘要截断与均匀采样
- `tests/unit/diary-service.test.ts`：正常生成、覆盖自动日记、保护手改日记、无消息返回 null、并发拒绝、模型缺失报错、补写上限与 20:00 规则
- `tests/unit/diary-inject.test.ts`：最近 2 篇、7 天过滤、截断与总长上限

组件测试：

- `tests/component/diary-view.test.tsx`：列表渲染、空状态、选择切换、编辑保存、删除二次确认、生成中禁用

E2E：

- 侧边栏打开日记 → 空状态 → 返回对话

## 12. 验收标准

1. 侧边栏可进入日记，按人格查看日期列表与正文
2. 手动点击「写今天的日记」能生成第一人称日记并落盘
3. 重启应用且本地时间 ≥ 20:00 时，能自动补齐过去 7 天缺失日记
4. 同一天再次生成会覆盖自动日记，但不会覆盖用户手改内容
5. 后续对话的 system 提示中出现【最近的日记】，且不超过 600 字
6. 日记生成失败不影响聊天与既有记忆功能
7. `npm run typecheck` 与 `npm test` 通过，现有测试无回归
