# AI 聊天桌面客户端 · 设计文档

- 日期：2026-10-17（2026-10-18 修订；2026-11-07 补充图片对话）
- 状态：已确认（待评审）
- 版本：0.4.1
- 工作名称：AI Chat（可后续更名）

## 1. 背景与目标

做一个**自己使用的 Windows 桌面 AI 聊天工具**。核心诉求是：配置任意 OpenAI 兼容接口后，获得稳定、顺手的流式对话体验；会话与密钥都留在本机。同时支持在对话中直接生成图片、附图对话（模型支持视觉时）、用预设人格约束回答风格，并可以发送 emoji 与表情包。每个会话中的每个人格拥有独立的长期记忆，逐轮沉淀聊天中的事实、偏好与细节，换人格互不干扰。

成功标准：打开应用 → 配置一个模型服务 → 新建会话 → 得到逐字流式回答；重启后历史仍在；全程不需要账号、服务器或云同步。

## 2. 范围

### 2.1 第一版包含

- Electron 桌面客户端，单窗口，Windows 10/11
- 多套模型配置（名称、baseURL、模型 ID、API Key、温度、最大 tokens），随时切换
- 流式对话，多轮上下文
- 会话历史本地持久化：新建、重命名、删除、按更新时间排序
- 消息操作：复制、重新生成、编辑并重发、停止生成
- 预设人格：内置 5 个，自定义人格可增删改；按会话选择，作为 system 提示词参与请求
- Emoji 选择器：常用 emoji 面板与最近使用，插入输入框光标处
- 表情包：内置一组 + 本地导入；点击即发送，AI 可通过约定标记在回复中发送表情包
- 每会话 × 人格独立长期记忆：每轮对话结束后自动抽取「核心 + 细节」两层记忆，可手动添加、编辑、停用、删除；不同人格记忆互不可见，记忆不跨会话共享
- 对话内生图：输入区「对话 / 生图」模式切换，同时支持 `/image` 斜杠命令
- 生图服务适配：OpenAI 兼容 images 接口、SD WebUI、ComfyUI（内置固定 txt2img workflow）
- 生成图片本地保存并在消息中展示，可打开所在文件夹
- 图片对话：输入区可附带最多 4 张图片（可只发图），按模型配置的「支持图片输入」开关决定是否以多模态 `image_url` 分段发送
- Markdown 渲染（GFM 表格/列表/链接）、代码块高亮与复制
- 侧边栏可收起，状态持久化
- 暖白纸感单主题

### 2.2 第一版不做

联网搜索、非图片文件上传（PDF/文档等）、语音输入、知识库/RAG、云同步、账号与计费、多窗口、系统托盘、自动更新、深色主题、对话分支树、会话全文搜索、消息虚拟滚动、独立生图页面、图生图、图片编辑、自定义 ComfyUI workflow 导入、批量出图、图片库管理、表情包商店与在线下载、表情包分组管理、emoji 搜索、AI 生成表情包、同一个人格跨会话共享记忆、记忆的语义检索与自动召回、记忆导入导出。

## 3. 技术选型

| 决策 | 选择 | 理由 |
|---|---|---|
| 桌面壳 | Electron | Node v24 环境已具备；主进程可安全持有密钥并规避浏览器 CORS；生态成熟 |
| 构建 | electron-vite | 主进程/预加载/渲染进程三端统一构建与热更新 |
| 前端 | React + TypeScript | 组件化、类型安全 |
| 状态 | Zustand | 轻量，适合流式增量更新 |
| 样式 | Tailwind + CSS 变量 | 快速布局，主题 token 集中管理 |
| Markdown | react-markdown + remark-gfm | 够用且可定制 |
| 代码高亮 | Shiki | 输出质量高，按需加载语言 |
| 存储 | 每会话一个 JSON 文件 | 自用数据量小、便于备份查看；规避 SQLite 原生模块在 Windows 的重编译风险 |
| 图片存储 | 本地图片文件（PNG / JPEG）+ 自定义 `media://` 协议 | 渲染进程不直接接触文件系统，CSP 可精确放行 |
| 表情包存储 | 用户导入的图片文件独立存放，元数据写入 `config.json` | 与图片目录分离，删除会话不影响表情包 |
| 记忆存储 | 每会话 × 每个人格一个 `memories/<conversationId>/<personaKey>.json` | 双键隔离，改某人格的记忆不必重写整份会话；不引入向量库与 embedding 依赖 |
| AI 表情约定 | `[sticker:名称]` 文本标记 + 渲染层解析 | 纯文本约定，表情包不占图片额度，纯文本模型也能用 |
| 图片对话 | OpenAI 兼容 `content` 分段 + 主进程转 base64 data URL | 与现有 chat/completions 请求同构；图片只在主进程读取，渲染进程不接触文件系统 |
| 生图适配 | 主进程 fetch 直连三家服务 | 复用现有网络与密钥隔离，渲染进程无 CORS 问题 |
| 测试 | Vitest + React Testing Library + Playwright（Electron） | 单元、组件、端到端分层覆盖 |
| 打包 | electron-builder（NSIS，x64） | Windows 安装包常规方案 |

## 4. 架构

三层隔离，渲染进程无 Node 权限、不接触明文密钥。

```
渲染进程 (React)
  侧边栏 / 消息流 / 输入区 / 设置 / 人格选择 / 表情面板
        ↕  IPC（contextBridge，类型化白名单）
预加载层 (preload)
        ↕
主进程 (Node)
  ChatService        SSE 流式请求、中断、错误映射
  ImageService       生图请求、三家 provider 适配、图片落盘
  ImageUpload        图片对话导入：选择、缩放、转存会话图片目录
  ContextBuilder     人格注入、表情包约定、记忆注入、图片分段、历史裁剪、请求组装
  ConfigStore        模型配置、生图配置、自定义人格、safeStorage 加解密
  StickerStore       内置/导入表情包、文件校验与复制
  MemoryStore        按会话 × 人格读写记忆、双层条目上限与淘汰
  MemoryExtractor    每轮结束后的异步记忆抽取
  ConversationRepo   会话读写、原子写入
        ↓ fetch
OpenAI 兼容 API（/v1/chat/completions, /v1/images/generations）
SD WebUI（/sdapi/v1/txt2img）   ComfyUI（/prompt + /history + /view）
        ↓
本地磁盘：config.json + conversations/<id>.json + memories/<conversationId>/<personaKey>.json + images/<conversationId>/*.png + stickers/*
        ↓
media:// 协议（只读映射 images 目录与 stickers 目录）
```

### 4.1 主进程模块边界

- `ChatService`：只依赖 profile、人格提示词、消息数组和回调；负责发请求、解析 SSE、abort、把异常映射为错误码。不读写磁盘。
- `ImageService`：只依赖生图配置与提示词；按 provider 构造请求、轮询进度、中断、下载/解码图片并交给 `storage/images` 落盘。不读写会话文件。
- `ContextBuilder`：纯函数，输入人格提示词、表情包列表、当前人格的记忆条目与完整消息数组，输出裁剪后的请求消息数组；便于单测。
- `ConfigStore`：负责 `config.json` 读写、密钥加解密、自定义人格与表情包元数据校验；对外只暴露掩码后的配置，解密密钥的接口仅供 `ChatService` / `ImageService` 使用。
- `StickerStore`：负责内置表情包清单、导入文件校验与复制、改名与删除；不读写会话文件。
- `MemoryStore`：负责 `memories/<conversationId>/<personaKey>.json` 的读写、`core` / `detail` 双层校验与淘汰、写入串行化；不负责调用模型。
- `MemoryExtractor`：每轮文本对话落盘后，取出该人格上次游标之后的回合，调用会话当前模型抽取双层条目并交给 `MemoryStore`；失败只记日志，不影响对话。
- `ConversationRepo`：负责 `conversations/*.json` 的增删改查、写入串行化与原子替换；删除会话时联动删除对应图片目录与整个记忆目录。

### 4.2 进程安全

- `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`
- 预加载层只暴露白名单方法，不暴露 `ipcRenderer` 原始对象
- 渲染进程 CSP：`default-src 'self'`；`connect-src 'none'`（网络全部在主进程）；`img-src 'self' data: https: media:`；`style-src 'self' 'unsafe-inline'`
- `media://` 协议只读映射 `images` 与 `stickers` 两个根目录，解析后校验路径仍位于对应目录内，拒绝 `..` 穿越
- 外部链接交给 `shell.openExternal`，仅允许 `http/https`，其余协议拒绝
- 单实例锁，避免两个进程同时写配置与会话

## 5. 数据模型

主进程与渲染进程共享，定义在 `src/shared/types.ts`。

```ts
type Role = 'user' | 'assistant';

type MessageStatus = 'done' | 'streaming' | 'aborted' | 'error';

type ErrorCode = 'auth' | 'not_found' | 'rate_limit' | 'server' | 'network' | 'aborted';

type MessageKind = 'text' | 'image' | 'sticker';

type ImageProvider = 'openai' | 'sdwebui' | 'comfyui';

type StickerSource = 'builtin' | 'user';

interface Sticker {
  id: string;
  name: string;            // 1–12 字符，不含 [] 与换行；AI 标记按名称匹配
  source: StickerSource;
  file: string;            // builtin: 相对内置素材目录；user: 相对 stickers 目录
}

interface ImageAttachment {
  id: string;
  file: string;            // 相对 images/<conversationId>/ 的文件名
  width: number;
  height: number;
  prompt?: string;         // 生图产出时存在；用户上传图片为空
  negativePrompt?: string;
  provider?: ImageProvider;// 生图产出时存在；用户上传图片为空
  model?: string;
  source?: 'generated' | 'upload'; // 缺省按 generated；upload 表示图片对话附件
}

interface ChatMessage {
  id: string;              // crypto.randomUUID()
  role: Role;
  kind: MessageKind;       // 默认 'text'
  content: string;         // 图片消息中为原始提示词；表情包消息中为表情包名称；用户图片消息可为空串
  images?: ImageAttachment[]; // kind === 'image' 时为生图产出（固定 1 张）；用户文本消息可带上传图片（≤4 张）
  sticker?: Sticker;       // kind === 'sticker' 时存在，保存发送时的名称与文件快照
  personaId?: string | null; // 仅助手消息：生成时的会话人格快照，用于记忆归属；用户消息不写
  status: MessageStatus;
  error?: { code: ErrorCode; message: string };
  createdAt: number;       // Unix ms
}

interface Conversation {
  id: string;
  title: string;           // 默认取首条用户消息前 30 个字符
  createdAt: number;
  updatedAt: number;
  profileId: string;       // 当前会话使用的模型配置
  personaId: string | null; // null 表示不使用人格
  messages: ChatMessage[];
}

type ChatContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } };

interface ChatRequestMessage {
  role: 'system' | 'user' | 'assistant';
  content: string | ChatContentPart[]; // 纯文本用 string；带图用户消息用分段
}

type MemorySource = 'auto' | 'manual';

type MemoryKind = 'core' | 'detail';

interface MemoryItem {
  id: string;
  kind: MemoryKind;        // core: 稳定事实/偏好/约定；detail: 事件、片段、玩笑、情绪
  content: string;         // 单行陈述；core 1–120 字符，detail 1–200 字符
  source: MemorySource;    // auto: 每轮抽取；manual: 用户手动添加
  enabled: boolean;        // 停用后不注入，也不参与自动淘汰
  createdAt: number;
  updatedAt: number;
}

interface ConversationMemory {
  conversationId: string;
  personaId: string | null;              // null 表示「不使用人格」
  lastExtractedMessageId: string | null; // 该人格已抽取到哪条消息，按人格独立维护
  items: MemoryItem[];                   // core ≤60、detail ≤300
}

interface MemoryItemInput {
  id?: string;             // 省略表示新增
  kind: MemoryKind;        // 编辑时允许在 core / detail 之间切换
  content: string;
  enabled?: boolean;       // 省略时新增为 true、编辑为保持原值
}

const MEMORY_LIMITS = { core: 60, detail: 300 } as const;
const MEMORY_INJECT_TOKENS = { core: 1200, detail: 800 } as const;

interface ModelProfile {
  id: string;
  name: string;            // 显示名，如「DeepSeek V3」
  baseUrl: string;         // 如 https://api.deepseek.com/v1
  model: string;           // 模型 ID
  apiKeyEnc: string;       // safeStorage 密文（base64），仅主进程可解密
  temperature: number;     // 0–2，默认 0.7
  maxTokens?: number;      // 不填则不发送该参数
  vision?: boolean;        // 支持图片输入（多模态）；默认 false
}

interface Persona {
  id: string;
  name: string;
  description: string;
  systemPrompt: string;
  builtin: boolean;        // 内置人格只读，可复制为自定义
}

interface PersonaInput {
  id?: string;             // 省略表示新增
  name: string;
  description: string;
  systemPrompt: string;
}

interface ImageProfile {
  id: string;
  name: string;
  provider: ImageProvider;
  baseUrl: string;         // openai: https://api.example.com/v1；sdwebui: http://127.0.0.1:7860；comfyui: http://127.0.0.1:8188
  model?: string;          // openai: 模型名；comfyui: 必填 checkpoint 文件名；sdwebui: 可空（用当前已加载模型）
  apiKeyEnc?: string;      // 仅 openai 兼容服务使用；本地服务可空
  width: number;           // 默认 1024
  height: number;          // 默认 1024
  steps: number;           // 默认 20
  sampler?: string;        // 仅 sdwebui，默认 'Euler a'
  negativePrompt?: string;
}

interface AppConfig {
  version: 1;
  profiles: ModelProfile[];
  activeProfileId: string | null;
  imageProfiles: ImageProfile[];
  activeImageProfileId: string | null;
  personas: Persona[];     // 仅自定义人格；内置人格由代码提供
  stickers: Sticker[];     // 仅用户导入的表情包；内置表情包由应用资源提供
  sidebarCollapsed: boolean;
}

// 渲染进程可见的配置：密钥替换为掩码
interface ModelProfileView extends Omit<ModelProfile, 'apiKeyEnc'> {
  apiKeyMasked: string;    // 如 sk-****abcd；未设置时为空串
}

interface ModelProfileInput {
  id?: string;             // 省略表示新增
  name: string;
  baseUrl: string;
  model: string;
  apiKey?: string;         // 明文，仅用于保存时加密；省略表示沿用旧密钥
  temperature: number;
  maxTokens?: number;
  vision?: boolean;        // 支持图片输入（多模态）；省略按 false
}

interface ImageProfileView extends Omit<ImageProfile, 'apiKeyEnc'> {
  apiKeyMasked: string;
}

interface ImageProfileInput {
  id?: string;             // 省略表示新增
  name: string;
  provider: ImageProvider;
  baseUrl: string;
  model?: string;
  apiKey?: string;         // 省略表示沿用旧密钥
  width: number;
  height: number;
  steps: number;
  sampler?: string;
  negativePrompt?: string;
}

interface AppConfigView extends Omit<AppConfig, 'profiles' | 'imageProfiles'> {
  profiles: ModelProfileView[];
  imageProfiles: ImageProfileView[];
}

interface ConversationSummary {
  id: string;
  title: string;
  updatedAt: number;
  profileId: string;
  personaId: string | null;
}
```

### 5.1 存储位置与格式

- Windows：`%APPDATA%/AI Chat/config.json`、`%APPDATA%/AI Chat/conversations/<id>.json`、`%APPDATA%/AI Chat/memories/<conversationId>/<personaKey>.json`、`%APPDATA%/AI Chat/images/<conversationId>/<imageId>.png`、`%APPDATA%/AI Chat/stickers/<stickerId>.<ext>`
- 会话文件内容即一个 `Conversation` 对象，UTF-8、两空格缩进，便于人工查看
- 记忆文件内容即一个 `ConversationMemory` 对象，按会话目录、按人格分文件；`personaKey` 为 `personaId`，不使用人格时固定为 `__none__`；某个会话的某个人格还没有记忆时不创建文件，也不创建空目录
- 写入流程：写入 `<id>.json.tmp` → `fs.rename` 覆盖目标文件；同一文件的写入通过队列串行化；记忆文件使用同一套原子写入与串行化策略
- 图片先写入同目录 `.tmp` 再 rename；校验 PNG 文件头，不合法则按 `server` 错误处理
- 图片对话附件与生图共用 `images/<conversationId>/`：导入时统一缩到长边 1280（带透明通道用 PNG，否则 JPEG 84），文件名 `<uuid>.jpg|.png`；附件只记 `source: 'upload'`，不记录提示词
- 导入表情包时先复制到 `stickers/<stickerId>.<ext>.tmp` 再 rename；文件丢失时消息内显示「表情包文件缺失」，不阻塞会话加载
- 渲染进程通过 `media://images/<conversationId>/<file>` 加载图片，通过 `media://stickers/builtin/<file>` 与 `media://stickers/user/<file>` 加载表情包；该协议只读映射对应目录
- 读取旧数据时缺失 `kind` 字段一律按 `text` 处理；`config.json` 缺失 `stickers` 字段时按空数组处理；记忆文件缺失 `items`、`personaId` 或 `lastExtractedMessageId` 时分别按空数组、文件名推导的人格与 `null` 处理；记忆条目缺失 `kind` 时按 `detail` 处理
- 删除会话时同步删除 `images/<conversationId>/` 与 `memories/<conversationId>/` 两个目录；删除失败不阻塞会话删除，仅记录日志
- 删除自定义人格时不扫描、不删除其历史记忆文件，避免误删；这些文件随所属会话删除而清理
- 读取损坏文件：跳过该会话并在界面提示「1 个会话文件损坏」，不阻塞其他会话；某个人格的记忆文件损坏时按「该人格无记忆」继续加载会话，并在记忆抽屉提示「记忆文件损坏，已按空记忆加载」
- 启动时清理 `conversations/`、`memories/`（含各会话子目录）、`images/` 与 `stickers/` 下遗留超过 1 天的 `.tmp` 文件
- 配置中不保存窗口尺寸、滚动位置等易失状态

### 5.2 密钥处理

- 使用 Electron `safeStorage.encryptString` / `decryptString`（Windows 下由 DPAPI 保护）
- `safeStorage.isEncryptionAvailable()` 为 false 时，拒绝保存并明确提示；不做明文降级
- 渲染进程只能拿到 `apiKeyMasked`；编辑配置时密钥输入框留空表示「保持不变」
- 删除配置时一并删除密文；会话中只引用 `profileId`
- 生图配置的 API Key 同样使用 `safeStorage`；SD WebUI / ComfyUI 默认无鉴权，密钥字段可空

### 5.3 生图服务适配

- OpenAI 兼容：`POST {baseUrl}/images/generations`，body 为 `{ model, prompt, n: 1, size: "<宽>x<高>", response_format: "b64_json" }`；若服务端拒绝 `response_format`，去掉该字段重试一次，改用返回的 `url` 由主进程下载
- SD WebUI：`POST {baseUrl}/sdapi/v1/txt2img`，body 为 `{ prompt, negative_prompt, width, height, steps, sampler_name }`；配置了 `model` 时附加 `override_settings.sd_model_checkpoint`；进度轮询 `GET /sdapi/v1/progress`；停止时 `POST /sdapi/v1/interrupt`
- ComfyUI：向 `POST {baseUrl}/prompt` 提交内置 txt2img workflow（固定节点：CheckpointLoaderSimple、EmptyLatentImage、两个 CLIPTextEncode、KSampler、VAEDecode、SaveImage），仅替换 checkpoint、正负提示词、尺寸、步数；每 1s 轮询 `GET /history/<promptId>`，完成后用 `GET /view` 下载图片；停止时 `POST /interrupt`
- 超时：单次生成 180s；轮询连续 60s 无状态变化视为失败
- 仅接受 PNG 输出；OpenAI 返回 URL 时也只下载一次，不把远程 URL 交给渲染进程
- 尺寸范围 256–2048，且为 64 的倍数；不合法时在设置表单内即时提示

### 5.4 预设人格

- 内置 5 个只读人格：通用助手、严谨工程师、创意写手、翻译润色、苏格拉底导师；ID 形如 `builtin:general`，由代码提供，不写入 `config.json`
- 自定义人格保存在 `config.json` 的 `personas` 字段，`builtin: false`；支持新增、编辑、删除、从任意人格复制
- 校验：名称 1–30 字符、描述 ≤80 字符、systemPrompt 1–8000 字符；名称重复时提示但不阻止保存
- 会话只保存 `personaId`；请求时把人格内容作为第一条 `system` 消息注入，不写入 `messages`、不在界面中作为独立消息展示
- 人格只作用于文本对话请求，生图请求不使用人格
- 人格被删除后，会话显示「人格已删除」标记，按无人格继续发送；用户可在会话头部重新选择
- 人格被删除后，其历史记忆文件保留但不再可访问；不做全盘扫描删除，避免误删

### 5.5 Emoji 与表情包

- Emoji：内置一组常用 emoji（约 120 个），点击插入输入框光标处，不自动发送；最近使用的 24 个保存在渲染进程 `localStorage`，不写入 `config.json`
- 内置表情包：随应用打包约 20 个自制简约表情（PNG/WebP），只读，不可改名或删除
- 导入表情包：支持多选，格式限 PNG / JPG / GIF / WebP，单文件 ≤5MB；复制到 `stickers/` 后写入 `config.json` 的 `stickers`
- 命名规则：默认取文件名（去扩展名），截断到 12 字符；名称 1–12 字符、不含 `[` `]` 与换行、不区分大小写唯一，冲突时拒绝保存并提示改名
- 删除用户表情包时同时删除文件与元数据；历史消息保留发送时的 `Sticker` 快照，文件缺失时显示「表情包文件缺失」占位，不影响其他内容
- 用户表情包消息以 `kind: 'sticker'` 保存；请求上下文里还原为 `[sticker:名称]` 文本，模型无需理解图片
- AI 发表情包约定：仅文本对话追加一段 system 指令，列出最多 40 个可用名称（内置优先，其次用户表情包按名称排序），要求模型在合适时单独输出 `[sticker:名称]`，每轮最多 1 个
- 该指令与人格提示词合并为同一条 system 消息，当前人格的记忆段追加在该消息末尾（见 5.6）；无人格时该指令与记忆段合并为一条 system 消息；生图请求不追加
- 渲染时只解析助手文本中的 `[sticker:名称]`，名称按不区分大小写匹配；跳过围栏代码块与行内代码；未匹配到名称时按原文显示；用户文本不解析
- 流式渲染时，末尾未闭合的 `[sticker:` 片段暂缓显示，最多缓冲 30 字符或遇换行即按普通文本输出；流结束时仍未闭合则按原文显示
- 表情包始终按 `[sticker:名称]` 文本参与上下文，不占用图片对话的图片额度，也不依赖模型支持视觉

### 5.6 每会话 × 每人格长期记忆

- 作用域：记忆按「会话 + 人格」双键隔离，路径为 `memories/<conversationId>/<personaKey>.json`；不使用人格时 `personaKey` 固定为 `__none__`。同一会话切换人格只读写该人格的文件，不同人格互不可见；记忆不跨会话共享
- 归属：一个回合 = 一条用户消息 + 其后紧邻的助手消息，归属取助手消息落盘时的 `personaId` 快照。助手消息在发起请求时记录当前人格；用户消息不记录
- 两层含义：`core` 存长期稳定内容（事实、偏好、长期约定、关系设定、明确结论）；`detail` 存聊天细节（发生过的事、提过的人与作品、玩笑与梗、情绪与近况、未完成事项）
- 容量：每个人格 `core` ≤60 条、`detail` ≤300 条；`core` 单条 1–120 字符，`detail` 单条 1–200 字符，均为单行陈述；保存前去除首尾空白、把换行替换为空格并压缩连续空白
- 自动抽取：每个文本回合（含表情包回合，不含生图回合）结束并落盘后异步触发一次；新增消息 ≥2 条且新增文本合计 ≥40 字符才真正发起，避免「好」「嗯」这类回合产生无意义调用
- 抽取范围：只针对该回合归属的人格，取该人格文件中 `lastExtractedMessageId` 之后、当前已落盘且属于该人格的回合；其他回合不进入输入，也不移动本文件的游标。切回某个人格后，之前漏抽的该人格回合会在下一次抽取时一并补上
- 抽取输入：本批回合文本 + 已有记忆摘要（全部 `core` + 最近 40 条 `detail`），避免 prompt 随记忆总量无限增长；抽取请求不注入人格与表情包指令，只使用固定抽取提示词
- 抽取输出：JSON 对象数组 `[{ kind, content }]`，单次最多 8 条且 `core` 最多 3 条；提示要求区分两层、只保留有复用价值的内容、忽略寒暄与一次性指令、与已有记忆重复的不新增、矛盾时输出更新后的表述
- 去重与升级：按 `content` 去首尾空白、压缩空白、不区分大小写比较，同一人格内完全重复则跳过；已有 `detail` 而新结果判为 `core` 时，把该条升级为 `core` 并更新 `updatedAt`；已有 `core` 而新结果为 `detail` 时跳过
- 淘汰：每层独立计数；超过上限时按 `createdAt` 从旧到新淘汰该层的 `source: 'auto'` 条目，自动抽取与手动添加都适用；`manual` 条目不自动淘汰。某层已满且全部为 `manual` 时，自动抽取丢弃该层新条目但照常前移游标（避免重复调用），手动添加则拒绝并提示
- 手动添加：消息操作「存入记忆」或抽屉内「添加」，`source: 'manual'`；助手消息存入其 `personaId` 对应记忆；用户消息存入其后第一条助手消息的 `personaId` 对应记忆，找不到时存入当前人格。从消息存入时取纯文本（助手消息去除 Markdown），超过该层字符上限则截断
- 注入：只取 `enabled` 条目；先 `core` 后 `detail`，各自按 `updatedAt` 倒序；`core` 预算 1,200 tokens、`detail` 预算 800 tokens，超出时从最旧条目开始丢弃，每层至少保留最新 1 条
- 注入位置：拼在人格与表情包指令之后，作为同一条 system 消息的末尾；段首加一句「以下为本会话已积累的记忆，仅供理解上下文，不要主动复述或逐条确认」；无人格、无表情包时该 system 消息只包含记忆段
- 预算：记忆段不占用 7.3 的 12,000 历史预算；生图请求不注入记忆
- 停用：条目保留在文件中，可重新启用，不参与注入与自动淘汰
- 抽取请求：使用会话当前绑定的 profile，非流式、`temperature: 0.2`、`max_tokens: 600`；profile 已被删除时跳过
- 失败：请求失败、超时、返回内容无法解析或校验不通过时丢弃本次结果，`lastExtractedMessageId` 不前移，下一回合重试；不向用户报错
- 并发：同一会话同一人格同一时间只允许一个抽取任务，全局同时最多一个；冲突时跳过，游标不前移
- 时序：抽取在回复落盘后异步执行，不阻塞下一条消息的发送；若下一轮请求发出时抽取尚未完成，本轮使用抽取前的记忆，新条目最迟在再下一轮生效

### 5.7 图片对话

- 能力开关：`ModelProfile.vision` 控制该配置是否支持图片输入；默认关闭，未开启时输入区「添加图片」按钮禁用并提示到设置中勾选
- 导入：输入区「＋」打开系统文件选择（多选），支持 PNG / JPG / WebP / GIF；每轮最多 4 张，导入即复制到当前会话图片目录并显示缩略图，可逐张移除
- 发送：图片与文字一起作为**一条用户消息**发送；允许只发图片（`content` 为空串），此时会话标题取「图片对话」
- 请求格式：开启视觉时，用户消息组装为 `content: [{type:'text', text}, {type:'image_url', image_url:{url:'data:<mime>;base64,...'}}]`；没有文字时只发 `image_url` 分段；纯文本消息仍用字符串
- 读取范围：只把最近 4 条带图用户消息、最多 8 张图片转成 data URL 放进请求；更早的图片消息只保留文字，避免请求体无限增长
- 预算：图片不计入 12,000 文本 token 预算；单张导入时长边压到 1280，带透明通道存 PNG，否则 JPEG 84
- 失败：模型未开启视觉但消息带图时，主进程拒绝请求并提示「当前模型未开启图片输入」；图片文件缺失时跳过该张，不影响文字回复
- 生图消息（`kind === 'image'`）仍然不进入对话上下文；用户上传图片只挂在 `kind === 'text'` 的用户消息上

## 6. IPC 契约

`invoke` 通道（请求/响应）：

| 通道 | 入参 | 出参 |
|---|---|---|
| `config:get` | — | `{ config: AppConfigView; activeProfile: ModelProfileView \| null; activeImageProfile: ImageProfileView \| null; builtinPersonas: Persona[] }` |
| `config:saveProfile` | `profile`（含可选明文 `apiKey`） | `ModelProfileView` |
| `config:deleteProfile` | `{ id }` | `{ ok: true }` |
| `config:setActiveProfile` | `{ id }` | `{ ok: true }` |
| `config:testConnection` | `profile`（含可选明文 `apiKey`） | `{ ok: boolean; message: string }` |
| `config:saveImageProfile` | `imageProfile`（含可选明文 `apiKey`） | `ImageProfileView` |
| `config:deleteImageProfile` | `{ id }` | `{ ok: true }` |
| `config:setActiveImageProfile` | `{ id }` | `{ ok: true }` |
| `config:testImageConnection` | `imageProfile`（含可选明文 `apiKey`） | `{ ok: boolean; message: string }` |
| `config:listComfyCheckpoints` | `{ baseUrl }` | `{ ok: boolean; checkpoints: string[]; message?: string }` |
| `persona:save` | `PersonaInput` | `Persona` |
| `persona:delete` | `{ id }` | `{ ok: true }`（内置人格拒绝删除） |
| `persona:duplicate` | `{ id }` | `Persona`（复制为自定义人格） |
| `sticker:list` | — | `{ builtin: Sticker[]; user: Sticker[] }` |
| `sticker:import` | — | `Sticker[]`（主进程打开多选文件对话框） |
| `sticker:rename` | `{ id, name }` | `Sticker` |
| `sticker:delete` | `{ id }` | `{ ok: true }`（内置表情包拒绝删除） |
| `config:setSidebarCollapsed` | `{ collapsed }` | `{ ok: true }` |
| `conversation:list` | — | `ConversationSummary[]`（id、title、updatedAt、profileId、personaId） |
| `conversation:get` | `{ id }` | `Conversation` |
| `conversation:create` | `{ profileId, personaId? }` | `Conversation` |
| `conversation:rename` | `{ id, title }` | `ConversationSummary` |
| `conversation:delete` | `{ id }` | `{ ok: true }` |
| `conversation:setProfile` | `{ id, profileId }` | `{ ok: true }` |
| `conversation:setPersona` | `{ id, personaId: string \| null }` | `{ ok: true }` |
| `memory:list` | `{ conversationId, personaId: string \| null }` | `{ items: MemoryItem[]; limits: { core: number; detail: number } }`（按 `updatedAt` 倒序） |
| `memory:add` | `{ conversationId, personaId: string \| null, kind: MemoryKind, content }` | `{ ok: boolean; item?: MemoryItem; message?: string }`（该层达到上限且全为手动时 `ok: false`） |
| `memory:update` | `{ conversationId, personaId: string \| null, item: MemoryItemInput }` | `{ ok: boolean; item?: MemoryItem; message?: string }`（切换类型到已满且全为手动的层时 `ok: false`） |
| `memory:delete` | `{ conversationId, personaId: string \| null, id }` | `{ ok: true }` |
| `memory:clear` | `{ conversationId, personaId: string \| null }` | `{ ok: true }` |
| `chat:send` | `{ conversationId, userMessageId, assistantMessageId, content, stickerId?, images?: ImageAttachment[] }` | `{ ok: true }`（带 `stickerId` 时用户消息按表情包处理；带 `images` 时按图片对话处理） |
| `chat:image:pick` | `{ conversationId }` | `{ imported: ImageAttachment[]; errors: { file: string; message: string }[] }`（主进程打开多选文件对话框并转存） |
| `chat:abort` | `{ conversationId }` | `{ ok: true }` |
| `image:generate` | `{ conversationId, userMessageId, assistantMessageId, prompt }` | `{ ok: true }` |
| `image:abort` | `{ conversationId }` | `{ ok: true }` |

事件通道（主进程 → 渲染进程）：

- `chat:delta`：`{ conversationId, messageId, delta: string }`
- `chat:done`：`{ conversationId, messageId, content: string }`
- `chat:error`：`{ conversationId, messageId, code: ErrorCode; message: string; content: string }`
- `image:progress`：`{ conversationId, messageId, progress: number | null }`（null 表示不确定进度）
- `image:done`：`{ conversationId, messageId, images: ImageAttachment[] }`
- `image:error`：`{ conversationId, messageId, code: ErrorCode; message: string; content: string }`
- `memory:updated`：`{ conversationId, personaId: string | null }`（自动抽取写入或失败重试状态变化后触发，用于刷新「记忆 N」与抽屉）

助手的 `chat:delta` / `chat:done` 内容可能包含 `[sticker:名称]`，由渲染进程按 5.5 的规则解析。

约束：全局同一时间只允许一个生成任务，文本与生图共用该锁。生成期间可浏览其他会话，但发送按钮禁用并提示「请先停止当前生成」；对应会话在列表中显示脉冲点，回到该会话可停止。

## 7. 对话流程

### 7.1 发送

1. 渲染进程生成用户消息与助手消息的 UUID，乐观插入（用户 `done`，助手 `streaming`），清空输入框与待发送图片；带图时用户消息同时携带 `images`。
2. 调用 `chat:send`（带图时附 `images`）。
3. 主进程读取会话，先把用户消息与空的助手占位消息写入会话文件（助手消息记录当前 `personaId` 快照），再发起请求，保证异常退出后不丢用户输入。
4. `ContextBuilder` 按会话 `personaId` 注入人格与当前人格的记忆段、追加表情包指令；开启视觉时把用户图片消息转成 `image_url` 分段，再组装请求历史。
5. 使用会话绑定的 profile 发起流式请求，`Authorization: Bearer <key>`、`Content-Type: application/json`。
6. 每收到一段内容，发送 `chat:delta`；渲染进程追加到对应消息并保持贴底滚动。
7. 收到 `[DONE]`：消息置为 `done`，更新 `updatedAt` 并原子落盘；发 `chat:done`，随后按 7.9 触发异步记忆抽取。
8. 用户点停止：`AbortController.abort()`，保留已生成内容，置为 `aborted` 并落盘，同样按 7.9 触发抽取。

带 `stickerId` 的 `chat:send` 按 7.8 处理。

### 7.2 首条消息与标题

- 会话创建时标题为「新对话」
- 第一条用户消息发出后，取内容前 30 个字符（去除换行、压缩连续空白）作为标题并落盘；首条为生图提示词时同样处理；首条为表情包时使用「表情包：<名称>」；首条只发图片（无文字）时使用「图片对话」
- 标题可手动重命名；重命名不改变更新时间排序以外的任何内容

### 7.3 上下文裁剪

- 预算：12,000 tokens（估算规则：CJK 字符按 1 字符 1 token，其余按 4 字符 1 token）
- 人格与表情包指令合并后的 system 消息优先保留且不裁剪；历史预算为 12,000 减去该消息估算 token，最低保留 2,000；记忆段按 5.6 独立计算（最多 2,000 tokens），不参与该公式
- 从最新往旧累加，最新的用户消息必须包含
- 若累加停下的位置是一条 `assistant` 消息，则丢弃它，保证历史不会以助手消息开头
- 只包含 `done` 与 `aborted` 的消息；`kind === 'sticker'` 的用户消息按 `[sticker:名称]` 文本参与；`error`、`streaming` 与生图消息（`kind === 'image'`）不进入上下文；空内容消息仅在带图片附件时保留
- 开启视觉的模型：最近 4 条带图用户消息、最多 8 张图片转成 data URL，作为 `image_url` 分段与该消息的文字一起发送；图片不计入 12,000 文本预算
- 未开启视觉：图片不进入请求，带图消息按文字处理；文字为空时跳过该消息
- 单条消息本身超预算时仍完整发送，由服务端按自身限制处理
- 请求只发送 `model`、`messages`、`stream`、`temperature` 与可选的 `max_tokens`

### 7.4 模型与人格切换

- 顶部下拉切换模型后，调用 `conversation:setProfile` 写回会话
- 顶部人格下拉切换后，调用 `conversation:setPersona` 写回会话；只影响后续请求
- 两者都只影响后续消息，不重写历史
- 若当前模型配置已被删除，会话顶部显示「所用模型已删除」，发送被禁用并引导到设置
- 若当前人格已被删除，显示「人格已删除」，按无人格继续发送

### 7.5 重新生成与编辑重发

- 重新生成：仅对助手消息可用；截断该条及之后所有消息，用前一条用户消息重新请求，执行前弹确认
- 编辑并重发：仅对用户消息可用；把该条内容替换为新内容，截断其后所有消息并重新请求，执行前弹确认
- 两者都沿用会话当前绑定的 profile 与人格
- 生图回合中用户与助手消息的 `kind` 均为 `image`：重新生成复用原提示词；编辑并重发用新提示词重新生图；两者都使用当前激活的生图配置
- 表情包回合中用户消息为 `kind: 'sticker'`：只支持「重新生成」，以相同表情包再次请求；不提供「编辑并重发」；助手回复为普通文本消息
- 带图回合：重新生成沿用原图片；编辑并重发保留原图片、只替换文字；当前模型未开启视觉时请求被主进程拒绝并提示

### 7.6 异常恢复与会话删除

- 应用启动时扫描全部会话文件，把遗留的 `streaming` 消息改为 `aborted`，保留已落盘内容
- 删除正在生成中的会话：先中止该会话的生成任务，确认任务结束后再删除文件与图片目录
- 写入失败时在顶部内联横幅提示；内存中的消息不回滚，避免用户丢失刚输入的内容

### 7.7 生图流程

1. 触发方式：输入区切到「生图」模式后发送；或在对话模式下输入以 `/image ` 开头的内容发送（前缀不进入消息正文）
2. 渲染进程插入两条 `kind: 'image'` 消息：用户消息内容为提示词，助手消息内容为空且 `images: []`、`status: 'streaming'`
3. 调用 `image:generate`；主进程先落盘两条消息，再读取当前激活的生图配置
4. 按 provider 构造请求：OpenAI 兼容等待一次性响应；SD WebUI 轮询 `/progress`；ComfyUI 轮询 `/history`；有进度时发 `image:progress`
5. 拿到图片后校验 PNG、写入 `images/<conversationId>/<imageId>.png`，更新消息的 `images` 与 `status: 'done'`，落盘并发 `image:done`
6. 失败：消息置为 `error` 并附错误码，保留提示词可重试
7. 停止：中止请求（SD WebUI / ComfyUI 额外发送 interrupt），消息置为 `aborted` 且不产生图片
8. 以下情况禁止发送生图：无激活的生图配置、对应配置已被删除、尺寸参数不合法

### 7.8 表情包发送与 AI 表情

1. 对话模式下点击表情面板中的表情包立即发送，输入框中的文字草稿保留不发送
2. 渲染进程插入两条消息：用户消息 `kind: 'sticker'` 并带 `sticker` 快照，助手消息为 `kind: 'text'`、`status: 'streaming'` 的空占位
3. 调用 `chat:send`，带 `stickerId` 与 `content`（表情包名称）；主进程解析不到该 ID 时按普通文本消息处理，不阻断发送
4. 主进程先落盘两条消息，再组装请求：用户表情包还原为 `[sticker:名称]` 文本，system 消息包含人格与表情包指令
5. 后续流式、停止、错误与落盘流程同 7.1；助手文本中的 `[sticker:名称]` 由渲染层替换为图片
6. 助手输出未匹配的名称、或标记出现在代码块与行内代码中时，按原文本显示
7. 表情包文件缺失只影响展示，消息仍可发送与重新生成

### 7.9 记忆抽取

1. 文本回合（`done` 或 `aborted`）落盘后触发，只入队不等待；生图回合不触发
2. 取该回合助手消息的 `personaId` 确定归属人格，读取对应记忆文件（不存在按空记忆），取出 `lastExtractedMessageId` 之后、属于该人格的回合作为本批输入
3. 本批新增消息不足 2 条或文本合计不足 40 字符时直接返回，不移动游标，留到后续回合累积
4. 使用会话当前 profile 发起非流式请求：固定抽取 system 提示词 + 本批回合 + 已有记忆摘要；不注入人格与表情包指令，`temperature: 0.2`、`max_tokens: 600`
5. 解析并校验：必须是 JSON 数组，最多 8 条，`kind` 只能为 `core` / `detail`，`core` 最多 3 条，字符数符合 5.6；逐条丢弃不合法项，全部不合法按失败处理
6. 去重与升级后写入（`source: 'auto'`），按 5.6 的每层上限淘汰；把 `lastExtractedMessageId` 前移到本批最后一个已落盘的助手消息
7. 写入成功发 `memory:updated`；任一步失败不写入、不前移游标，只记主进程日志，下一回合重试

### 7.10 图片对话流程

1. 当前对话所用模型开启 `vision` 时，输入区显示「＋」；未开启时按钮禁用并提示到设置中勾选
2. 点击「＋」调用 `chat:image:pick`：主进程打开多选对话框，逐张读取、缩放、转存到 `images/<conversationId>/`，返回附件列表；单次最多 4 张，失败项逐条返回原因
3. 渲染进程把附件放进待发送区显示缩略图，可逐张移除；有图时允许空文字发送
4. 发送时 `chat:send` 携带 `images`；主进程先把带图用户消息落盘，再把图片读成 data URL 拼进本轮请求
5. 其余流式、停止、错误、落盘、重新生成流程与 7.1 / 7.5 一致

## 8. 界面规格

### 8.1 布局

- 单窗口，默认 1100×760，最小 900×600
- 左侧栏：展开 264px，收起 64px，150ms 过渡；切换按钮位于会话头部左侧
- 会话头部右侧：模型下拉、人格下拉、记忆按钮（显示「记忆 N」）；当前人格显示名称，未选择时显示「不使用人格」
- 「记忆 N」中的 N 为当前人格的记忆条目总数（含停用）；切换人格或收到 `memory:updated` 后立即刷新
- 主区域：消息流 + 贴底输入区；消息内容最大宽度 760px 居中
- 收起态：仅显示图标（新建、会话首字、设置），悬停显示会话名
- 会话列表按 `updatedAt` 倒序；悬停出现 `⋯`（重命名 / 删除）；删除需确认
- 空状态：一句问候 + 人格选择入口 + 三个示例（写周报 / 解释代码 / 翻译），点击示例只填入输入框，不自动发送；人格选择在首条消息发送前生效，并写入新建会话

### 8.2 消息区

- 用户消息右对齐、浅色圆角气泡；助手消息通栏排版，无气泡
- 助手内容支持 GFM Markdown；代码块显示语言标签、复制按钮，横向滚动
- 消息悬停显示操作：复制、重新生成（助手）、编辑并重发（用户文本）、存入记忆（用户与助手的文本消息）；用户表情包消息不显示编辑与复制，助手回复仍可重新生成；图片消息与表情包消息不提供存入记忆
- 「存入记忆」写入该回合所属人格：助手消息用自身 `personaId`，用户消息用其后第一条助手消息的 `personaId`；写入后提示「已存入「人格名」的记忆」，抽屉打开时同步刷新
- 流式中末尾显示光标；停止后显示「已停止」标签，可重新生成
- 图片回合：用户提示词按普通气泡显示并带「生图」小标签；助手侧展示单张图片，最大 512×512 等比缩放，圆角 8px，点击打开灯箱
- 生成中：显示与目标尺寸等比的骨架占位，下方为「生成中…」、进度（有进度显示百分比，否则不确定动画）与停止按钮
- 生成完成：图片下方显示 `provider · model · 宽×高` 元信息，操作为重新生成、复制提示词、打开所在文件夹
- 生成失败或停止：不展示图片，显示错误提示或「已停止」以及重试入口
- 表情包消息：用户侧显示为无气泡的独立贴纸（最大 160×160，等比缩放，保留 GIF 动画），不显示文本气泡；文件缺失时显示虚线占位与「表情包文件缺失」
- 助手回复中的 `[sticker:名称]` 渲染为行内贴纸（最大 120×120），`alt` 使用表情包名称；无法匹配时按原文显示
- 用户带图消息：图片以缩略图（最大 220×220，等比）排在气泡上方，可点击打开灯箱；无文字时只显示图片、不显示空气泡；附件不提供编辑提示词等生图操作
- 生图消息不进入文本上下文，也不显示 Markdown 渲染；带图用户消息在开启视觉时以 `image_url` 分段进入请求
- 默认贴底滚动；用户上滑后停止自动滚动，右下角出现「回到底部」
- 发送后立即在本地插入用户消息与助手占位，不等待服务端确认

### 8.3 输入区

- 多行自适应 1–6 行，超出后内部滚动
- 左侧「对话 / 生图」分段切换；生图模式下列出当前生图配置名称，点击可切换或打开设置
- 对话模式下，当前模型开启图片输入时左侧显示「＋」添加入口（单次最多 4 张），选中后在输入框上方显示缩略图与移除按钮；生图模式隐藏该入口
- 有图片时可以不带文字发送；模型未开启图片输入时「＋」禁用并提示到设置中勾选
- 输入区右侧为 emoji 按钮与发送按钮；emoji 浮层含「Emoji / 表情包」两个标签
- 对话模式下默认显示 Emoji 标签，可切到表情包；生图模式只显示 Emoji 标签
- 点击 Emoji 插入光标处并保持输入框焦点；点击表情包立即发送，不插入输入框
- 表情包标签内按内置、我的分组展示；无自定义表情包时显示「导入表情包」入口
- 浮层支持 Esc 与点击外部关闭，方向键在 emoji/表情包网格中移动，Enter 选中
- 对话模式下输入以 `/image ` 开头并发送时，按生图处理，前缀不进入消息正文
- `Enter` 发送，`Shift+Enter` 换行；输入法组词期间按 Enter 不触发发送
- 流式或生图进行中，发送按钮变为「停止」
- 无可用模型配置时禁用对话输入并显示「先添加模型配置」；生图模式无可用配置时同样禁用并提示「先添加生图配置」，点击打开设置

### 8.4 设置弹窗

- 顶部四个标签页：对话模型 / 生图服务 / 预设人格 / 表情包；每页左侧列表、右侧表单或内容区
- 对话模型表单：名称、baseURL、模型 ID、API Key、温度（滑块 0–2）、最大 tokens（可空）、支持图片输入（复选框，默认关闭）
- 勾选「支持图片输入」后该配置才允许在对话中附带图片；提示文案要求确认模型与接口确实支持 `image_url` 输入
- 生图服务表单：名称、类型（OpenAI 兼容 / SD WebUI / ComfyUI）、baseURL、模型或 checkpoint、API Key（仅 OpenAI 兼容，可空）、宽高、步数、采样器（仅 SD WebUI）、负向提示词
- ComfyUI 的 checkpoint 通过 `config:listComfyCheckpoints` 拉取下拉；拉取失败时允许手动输入
- 模型与生图配置支持新增、编辑、删除、设为默认；删除需确认；人格只支持新增、编辑、删除与复制
- 测试连接：OpenAI 兼容走 `GET /models`（带 Bearer）；SD WebUI 走 `GET /sdapi/v1/options`；ComfyUI 走 `GET /system_stats` 并校验 checkpoint 是否存在；均返回可读结果
- 密钥输入框显示掩码占位；留空表示不修改
- 人格页：内置人格只读并可「复制为自定义」；自定义人格可新增、编辑、删除
- 表情包页：网格展示内置与我的表情包；内置只读；我的支持批量导入、改名、删除；显示支持的格式与 5MB 上限，导入失败逐条提示原因
- 首启无对话模型配置时自动打开设置；生图配置可选，不强制

### 8.5 记忆抽屉

- 入口为会话头部的「记忆 N」按钮，从右侧滑出 320px 抽屉，不压缩消息区宽度；`Esc` 或点击外部关闭，关闭后焦点回到入口按钮
- 抽屉内容始终对应当前会话的「当前人格」：标题显示「记忆 · 严谨工程师」，不使用人格时显示「记忆 · 不使用人格」；切换人格后抽屉内容立即切换，并保留滚动位置重置到顶部
- 分「核心」与「细节」两组展示，组标题右侧显示 `N/60`、`N/300`；组内按 `updatedAt` 倒序
- 每条显示内容、来源标记（自动整理 / 手动添加）、启用开关、编辑与删除
- 单条删除不确认；「清空记忆」需二次确认，只清空当前人格的记忆，不影响其他会话与其他会话人格
- 底部添加区：类型选择（核心 / 细节，默认核心）、输入框「添加一条记忆」与添加按钮；核心 1–120 字符、细节 1–200 字符，超限即时提示
- 某一层达到上限（60 / 300）时：该层仍有自动条目则新增时自动淘汰最旧的一条；该层全部为手动条目时禁用输入并提示「核心已达 60 条上限，请先删除或停用部分记忆」；另一层仍可添加
- 编辑时内容字符上限随类型变化，并允许在核心与细节之间切换类型；切换到已满的层时提示拒绝
- 停用条目置灰但仍显示，可重新启用
- 空状态文案：「每轮对话结束后，值得留下的内容会自动整理到这里。」
- 记忆文件损坏时在抽屉顶部提示「记忆文件损坏，已按空记忆加载」，并提供「清空并重建」
- 抽屉底部显示一行次要提示：「记忆只属于当前会话的当前人格，最长保留 60 条核心与 300 条细节。」
- 记忆属于会话 × 人格级资源，不进入设置弹窗

### 8.6 视觉 token（暖白纸感）

| Token | 值 | 用途 |
|---|---|---|
| `--bg` | `#fbf9f4` | 主背景 |
| `--bg-elevated` | `#fffdf8` | 输入框、卡片 |
| `--bg-sidebar` | `#f3efe6` | 侧边栏 |
| `--border` | `#e2dbcd` | 分隔线 |
| `--border-strong` | `#ded5c4` | 控件描边 |
| `--text` | `#3d372e` | 主文字 |
| `--text-secondary` | `#7d7466` | 次要文字 |
| `--text-tertiary` | `#a39a8a` | 提示文字 |
| `--accent` | `#a4553a` | 强调、发送按钮 |
| `--accent-soft` | `#f0e4d7` | 选中态、用户气泡 |
| `--code-bg` | `#f6f2e9` | 代码块背景 |
| `--danger` | `#a33b2b` | 删除、错误 |

- 字体：助手正文与标题使用衬线栈 `Georgia, "Songti SC", "Noto Serif SC", "SimSun", serif`；控件与用户气泡使用 `system-ui, "Microsoft YaHei", sans-serif`；代码使用 `"Cascadia Code", Consolas, monospace`
- 正文 14px / 行高 1.75；次要文字 12px；圆角 6–10px；间距以 4px 为基数
- 仅此一套主题，不提供深色模式
- 尊重 `prefers-reduced-motion`，关闭过渡动画

### 8.7 无障碍

- 所有图标按钮提供 `aria-label`
- 键盘焦点可见；弹窗焦点陷阱与 Esc 关闭
- 流式内容使用 `aria-live="polite"`，但不逐字播报（合并为每 500ms 一次）
- 生成图片的 `alt` 使用原始提示词；灯箱打开时焦点移入，Esc 关闭后焦点回到图片
- 用户上传图片的 `alt` 使用文件名；待发送缩略图的移除按钮提供「移除图片 <文件名>」的 aria-label；添加图片按钮禁用时用 `title` 说明原因
- 表情包图片与行内贴纸的 `alt` 使用表情包名称；emoji 浮层使用 `role="grid"`，方向键移动、Enter 选中，Esc 关闭后焦点回到 emoji 按钮
- 模式切换与标签页使用 `role="tablist"` / `aria-selected`，可用方向键切换
- 记忆抽屉使用 `role="dialog"` 与 `aria-label="本会话当前人格的记忆"`；打开时焦点进入首个可操作项，`Esc` 关闭后回到记忆按钮

## 9. 错误处理

| 场景 | 错误码 | 界面表现 |
|---|---|---|
| 401 / 403 | `auth` | 消息下提示「API Key 无效或无权限」+「打开设置」 |
| 404 | `not_found` | 提示「baseURL 或模型 ID 不正确」+「打开设置」 |
| 429 | `rate_limit` | 提示「请求过于频繁或额度不足」+「重试」 |
| 5xx | `server` | 提示「模型服务异常」+「重试」 |
| 网络失败 / 连接超时 | `network` | 提示「无法连接模型服务，请检查网络或 baseURL」+「重试」 |
| 流中途断开 | `network` | 保留已收到内容，标记失败 +「重新生成」 |
| 用户停止 | `aborted` | 保留内容，显示「已停止」+「重新生成」 |
| 生图服务无法连接 | `network` | 提示「无法连接生图服务，请检查地址或服务是否启动」+「重试」+「打开设置」 |
| 生图接口鉴权失败 | `auth` | 提示「生图 API Key 无效或无权限」+「打开设置」 |
| 模型或 checkpoint 不存在 | `not_found` | 提示「未找到指定模型或 checkpoint」+「打开设置」 |
| 生图超时 / 轮询停滞 | `network` | 提示「生成超时，请检查生图服务状态」+「重试」 |
| 返回内容不是有效 PNG | `server` | 提示「生图服务返回了无法识别的图片」+「重试」 |
| 表情包导入格式或大小不合法 | — | 设置页内逐条提示原因，跳过该文件，其余文件继续导入 |
| 表情包文件缺失 | — | 消息内显示占位与「表情包文件缺失」，不影响发送、重试与其他内容 |
| 记忆文件损坏 | — | 按空记忆继续加载会话，记忆抽屉顶部提示并可「清空并重建」 |
| 记忆抽取失败 | — | 静默跳过，仅记录主进程日志，不打断对话、不提示用户 |
| 手动新增记忆达到该层上限 | — | 该层仍有自动条目时自动淘汰最旧一条并写入；全部为手动条目时提示「核心已达 60 条上限，请先删除或停用部分记忆」（细节为 300 条），不写入，另一层仍可添加 |
| 本地读写失败 | — | 顶部内联横幅提示，不丢失当前输入 |

- 连接超时 30s；流式期间连续 60s 无数据视为超时；单次生图 180s，轮询连续 60s 无变化视为超时
- 对话与生图错误都落在对应消息内，设置页错误就地提示，不使用全局弹窗
- 重试即在原位置重新发起请求，不新增重复消息

## 10. 项目结构

```
ai-chat/
├─ electron.vite.config.ts
├─ electron-builder.yml
├─ package.json
├─ resources/
│  └─ stickers/builtin/       # 内置表情包素材（随应用打包）
├─ tsconfig.json / tsconfig.node.json / tsconfig.web.json
├─ src/
│  ├─ shared/
│  │  ├─ types.ts              # 数据类型与 IPC 契约
│  │  └─ sticker.ts            # [sticker:名称] 标记解析（纯函数，渲染与测试共用）
│  ├─ main/
│  │  ├─ index.ts              # 应用生命周期、窗口、单实例锁
│  │  ├─ ipc.ts                # 通道注册与参数校验
│  │  ├─ errors.ts             # HTTP/网络错误映射
│  │  ├─ media.ts              # media:// 协议注册与路径校验
│  │  ├─ chat/
│  │  │  ├─ service.ts         # 请求、SSE 驱动、abort
│  │  │  ├─ sse.ts             # 流式解析（纯函数）
│  │  │  └─ context.ts         # 人格、记忆段、表情包指令与图片分段注入及上下文裁剪（纯函数）
│  │  ├─ image/
│  │  │  ├─ service.ts         # 生图调度、进度、abort
│  │  │  ├─ upload.ts          # 图片对话导入：缩放、转存会话图片目录
│  │  │  ├─ workflow.ts        # 内置 ComfyUI txt2img workflow 模板与替换
│  │  │  └─ providers/
│  │  │     ├─ openai.ts
│  │  │     ├─ sdwebui.ts
│  │  │     └─ comfyui.ts
│  │  ├─ persona/
│  │  │  └─ builtin.ts         # 内置人格定义
│  │  ├─ memory/
│  │  │  ├─ store.ts           # 记忆读取、双层校验、上限淘汰、写入与按人格分组
│  │  │  └─ extract.ts         # 每轮结束后的异步记忆抽取与结果解析
│  │  └─ storage/
│  │     ├─ config.ts          # config.json + safeStorage
│  │     ├─ conversations.ts   # 会话文件读写
│  │     ├─ memories.ts        # memories/<conversationId>/<personaKey>.json 读写与删除
│  │     ├─ images.ts          # 图片落盘、校验、清理
│  │     └─ stickers.ts        # 表情包导入、校验、改名、删除
│  ├─ preload/
│  │  └─ index.ts              # contextBridge 白名单
│  └─ renderer/
│     ├─ index.html
│     └─ src/
│        ├─ main.tsx / App.tsx
│        ├─ components/        # Sidebar、MessageList、MessageItem、Composer、SettingsDialog、PersonaPicker、ImageMessage、ImageLightbox、EmojiPicker、StickerPanel、MemoryDrawer 等
│        ├─ stores/            # chatStore、configStore、memoryStore
│        └─ styles/tokens.css
└─ tests/
   ├─ unit/                    # sse、context、errors、storage、image providers、sticker markers、memory
   ├─ component/               # Composer、MessageItem、Sidebar、PersonaPicker、EmojiPicker、StickerPanel、MemoryDrawer
   └─ e2e/                     # Playwright + 假模型/假生图服务
```

打包标识：`name` 为 `ai-chat`，`productName` 为 `AI Chat`，`appId` 为 `com.local.aichat`；用户数据目录随 `productName` 落在 `%APPDATA%/AI Chat`。

## 11. 测试策略

### 11.1 单元（Vitest）

- SSE 解析：单个 chunk 多事件、事件跨 chunk 边界、`[DONE]`、注释行、畸形 JSON 被跳过且不中断流
- 上下文裁剪：成对丢弃、预算边界、超长单条、过滤 error/空消息、system 消息优先保留且不裁剪、表情包消息还原为标记文本、记忆段不计入 12,000 预算
- 图片分段：有图时拼成 `text` + `image_url` 数组、无文字只发 `image_url`、未提供图片数据时按纯文本处理、图片不计入文本预算
- 记忆存储：内容裁剪空白与换行、核心 1–120 与细节 1–200 字符校验、双层上限 60 / 300、自动抽取与手动添加均按 auto 优先淘汰且 manual 保留、全部为 manual 时抽取丢新条目而手动添加被拒、停用条目不参与注入与淘汰、清空只作用于指定人格、按 `conversationId` × `personaKey` 分文件读写
- 记忆注入：先核心后细节、各自按 `updatedAt` 倒序、只取 enabled、拼在人格与表情包指令之后、核心 1,200 与细节 800 token 各自截断且每层至少保留 1 条、生图请求不注入
- 记忆抽取：≥2 条消息且 ≥40 字符门槛、按助手消息 `personaId` 归属、游标按人格独立维护、失败或非 JSON 返回时游标不前移、最多 8 条且核心最多 3 条、完全重复被过滤、`detail` 升级为 `core`、`core` 降级为 `detail` 被跳过
- 记忆抽取范围：切回某人格后补抽其遗漏回合、同一会话同一人格并发抽取被跳过且游标不前移
- 人格：内置人格只读、复制生成自定义、删除后会话回退、字段校验
- 表情包标记：完整标记、跨 chunk 边界、未闭合缓冲、代码块与行内代码跳过、未知名称按原文
- 表情包存储：格式与大小校验、名称冲突、改名、删除文件、文件缺失、内置表情包不可删除
- 表情包指令：最多 40 个名称、内置优先、与人格提示词合并为一条 system 消息
- 生图：三家 provider 的请求体构造、ComfyUI workflow 占位符替换、progress/history 响应解析、PNG 校验与落盘
- 错误映射：401/403/404/429/5xx/网络异常/超时
- 存储：原子写入、并发写同一会话串行化、损坏文件跳过、删除会话联动删除图片与记忆目录
- 密钥：加密后可解密、未设置时不写空密文、掩码格式
- 模型配置：`vision` 开关写入视图与密钥配置，未勾选时读取为 false

### 11.2 组件（React Testing Library）

- 输入框 Enter / Shift+Enter / 输入法组词
- 图片对话：只有图片时可发送、点击「添加图片」回调、「＋」在未开启视觉时禁用
- 「对话 / 生图」模式切换、`/image ` 前缀识别
- Emoji 面板插入光标处、表情包点击立即发送、生图模式隐藏表情包标签
- 表情包消息与行内贴纸渲染、文件缺失占位、代码块内标记不渲染
- 记忆抽屉：标题随人格变化、核心 / 细节分组与 `N/60`、`N/300` 计数、组内倒序、来源标记、启用开关、编辑含类型切换、删除、清空确认只作用于当前人格、某层全部为手动且已满时禁用该层输入、损坏提示
- 流式态下发送变停止，点击后消息状态为 `aborted`
- 消息操作按钮的可见性（用户/助手/图片）与确认流程
- 图片消息的生成中、成功、失败、停止四种状态
- 人格选择器渲染与切换调用
- 侧栏收起状态渲染与持久化调用

### 11.3 端到端（Playwright `_electron` + 本地假服务）

假服务实现 `POST /v1/chat/completions`（SSE 与非流式两种，后者用于记忆抽取）与 `POST /v1/images/generations`（返回固定 PNG 的 base64）：

1. 首次启动自动打开设置，配置后能新建会话
2. 发送消息，界面逐段出现文本，结束后落盘
3. 停止生成，内容保留
4. 关闭并重启应用，会话与消息仍在
5. 重命名与删除会话生效，图片目录同步删除
6. 401 场景显示错误提示且可重试
7. 生图模式生成图片并展示，重启后仍在
8. 选择人格后发送，假服务收到的 `system` 消息内容与所选人格一致
9. 生成中停止，消息为 `aborted` 且不产生图片
10. 发送内置表情包，假服务收到的用户消息为 `[sticker:名称]`；助手返回 `[sticker:名称]` 后界面渲染为贴纸
11. 设置中导入表情包、改名与删除；删除后历史消息保留快照并显示缺失占位
12. 完成一轮文本对话后，假服务的抽取接口返回固定 JSON，记忆抽屉出现自动条目；下一次请求的 `system` 消息包含记忆段，重启后记忆仍在
13. 在会话 A 的两个人格各完成一轮对话后，两人的记忆条目互不可见；切回任一人格时，抽屉只显示该人格的条目，请求也只携带该人格的记忆
14. 手动添加、编辑、停用、删除与清空记忆后，下一次请求的 `system` 消息随之变化；删除会话后 `memories/<conversationId>/` 整个目录一并消失
15. 为配置勾选「支持图片输入」后附带图片发送，假服务收到的用户消息 `content` 为 `text` + `image_url` 分段；未勾选的配置「＋」禁用

### 11.4 手动验收

用真实供应商完成一轮配置、对话、切换模型、重启验证；用本地 SD WebUI 或 ComfyUI 至少完成一次真实生图；用一个支持视觉的模型完成一次带图对话（含只发图片）。

## 12. 验收标准

1. `npm run build:win` 产出安装包，能在 Windows 10/11 安装并启动。
2. 首次启动自动进入设置；保存配置后可正常对话，回答逐字流式显示。
3. 停止生成后已生成内容保留，并可重新生成。
4. 关闭并重启应用，会话、标题、消息、侧栏收起状态全部保留。
5. 无效 Key、错误 baseURL、断网三种场景分别给出对应提示，且可重试。
6. 复制、重新生成、编辑并重发均正确截断后续消息，且不产生重复消息。
7. 切换模型后，后续消息使用新模型，历史消息不变。
8. 快速切换会话、删除会话、生成中切换会话，不出现数据错乱、重复落盘或界面卡死。
9. 生图模式下能生成图片并在消息中展示；重启后图片仍在；删除会话后对应图片目录一并删除。
10. `/image ` 前缀能触发生图；OpenAI 兼容、SD WebUI、ComfyUI 三种配置各完成一次成功生成（可用本地假服务替代）。
11. 切换人格后，后续请求携带对应 system 提示词，历史消息不变；内置人格不可编辑删除，复制后可修改。
12. 生图中停止后消息为 `aborted`、不产生图片；无生图配置时发送被禁用并给出设置入口。
13. Emoji 选择器可把 emoji 插入光标处并随消息发送，最近使用在重启后保留。
14. 表情包面板可发送内置表情包；导入的 PNG/GIF 可发送；AI 输出 `[sticker:名称]` 时渲染为贴纸，代码块中的标记保持原文。
15. 删除自定义表情包后历史消息显示缺失占位；内置表情包不可改名或删除。
16. 每轮文本对话结束后自动抽取「核心 / 细节」两层记忆；后续请求携带该记忆（核心最多 1,200 tokens、细节最多 800 tokens），重启后记忆仍在，短会话同样会积累。
17. 记忆抽屉可手动添加、编辑（含类型切换）、停用、删除与清空；停用条目不出现在请求中；某层达到上限时自动淘汰最旧自动条目，该层全部为手动条目时新增被拒绝并提示。
18. 同一会话内不同人格的记忆互不可见，切换人格后抽屉与请求内容随之切换；记忆不跨会话共享；删除会话后对应记忆目录一并删除。
19. 勾选「支持图片输入」的模型可附带图片发送（含只发图片），请求携带 `image_url` 分段；未勾选时添加图片入口禁用；图片不占用 12,000 文本预算。

## 13. 已知限制

- 单会话消息数达到数百条时，Markdown 全量渲染可能卡顿；第一版不做虚拟列表。
- 上下文只按字符估算 token，极端情况下可能低估；超出服务端限制时按错误提示处理。
- 生成任务全局串行，后台生成期间无法在别的会话继续发送。
- 密钥依赖系统加密能力；在不可用的环境下无法保存配置。
- 每次生图请求只产出一张图片，不支持一次多张。
- 图片对话依赖模型与接口支持 `image_url` 视觉输入；勾选开关不代表服务商一定支持，失败时按服务端错误提示。
- 仅最近 4 条带图用户消息、最多 8 张图片进入请求；更早的图片不会重复送入上下文。
- 上传图片统一压到长边 1280 并存为 JPEG（带透明通道转 PNG），属于降采样，细节会有损失。
- 只支持文件选择导入，未做拖拽与剪贴板粘贴；图片只能随消息发送，不能在应用内编辑或做图生图。
- ComfyUI 只支持内置固定 workflow，用户无法更换采样器节点或后处理节点。
- 生图依赖本地或远程服务在线；SD WebUI / ComfyUI 未启动时无法生成。
- 生图结果为原图直存，不做压缩与缩略图，长期使用会占用磁盘。
- Emoji 面板只提供固定常用集合与最近使用，不支持搜索。
- 内置表情包固定随应用打包，不可替换或扩展；自定义表情包无分组与商店。
- AI 是否发表情包取决于模型是否遵循 `[sticker:名称]` 约定，名称不匹配时按原文显示。
- 导入的表情包按原文件保存，不做压缩；较大的 GIF 会增加磁盘占用与渲染开销。
- 每轮文本对话结束后会多一次非流式记忆抽取请求，增加 token 消耗；抽取与下一条消息异步进行，不阻塞输入，但快速连续发送时新记忆可能延后一轮生效。
- 记忆抽取依赖模型按约定返回 JSON；抽取失败时该段信息不会被记忆承接，且用户无感知。
- 自动条目可能存在偏差或冗余，需要用户在记忆抽屉中自行清理；本地只做完全重复过滤，不做语义合并。
- 记忆段最多占用 2,000 tokens，超出时按 `updatedAt` 截断；细节层只注入最近的部分，较早细节仍保留在文件中但不会进入请求。
- 每层上限为核心 60 条、细节 300 条，超出按最旧的自动条目淘汰，长期会话中早期细节仍可能最终丢失；手动条目不自动淘汰。
- 记忆不跨会话共享，同一个人格在不同会话中各有一份，偏好与结论不会自动继承。
- 删除自定义人格后，其历史记忆文件保留在会话目录中且不再可访问，直到该会话被删除。

## 14. 后续可选方向

联网搜索、非图片文件上传（PDF/文档）、语音输入、知识库、对话分支、系统提示词管理、会话全文搜索、深色主题、自动更新、独立生图页面、图生图、图片编辑、拖拽/粘贴导入图片、自定义 ComfyUI workflow、批量出图、图片库管理、emoji 搜索、表情包商店与分组管理、AI 生成表情包、同一个人格跨会话共享记忆、记忆的语义检索与自动召回、记忆导入导出。

以上方向均不在本次实现范围，需另行设计。
