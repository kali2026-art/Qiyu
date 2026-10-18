# AI Chat 基础对话 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 搭建可运行的 Electron + React 桌面壳，完成模型配置、会话持久化与流式多轮对话，使应用具备第一版的核心可用闭环。

**Architecture:** 主进程持有配置、密钥、会话文件与网络请求，渲染进程只通过 preload 白名单调用 IPC；会话按文件存储并原子写入，网络流式内容经事件通道增量推送到 Zustand。人格、表情包、生图与长期记忆分别由后续两份计划接入本计划预留的接口。

**Tech Stack:** Electron 33、electron-vite 2、React 18、TypeScript 5、Zustand 5、Tailwind 3、react-markdown 9、remark-gfm 4、Shiki 1、Vitest 2、React Testing Library、Playwright 1（Electron）。

---

## 执行前置

- 仓库根目录固定为 `d:\trae.cn开发项目文件夹\新建文件夹`。设计文档第 10 章中的 `ai-chat/` 目录即此根目录，不再额外嵌套。
- 设计文档：[2026-10-17-ai-chat-app-design.md](../specs/2026-10-17-ai-chat-app-design.md)，版本 0.4.0。
- 运行环境：Windows 10/11、Node v24、npm 10。
- 本计划只实现「骨架 + 配置 + 会话 + 流式对话 + 设置中的对话模型页」。人格、Emoji/表情包、生图、长期记忆、打包发版分别在 Plan B 与 Plan C 中实现。
- 每个任务结束都要提交一次 git。提交前必须让该任务相关的测试通过。
- 三份计划共享的类型与函数签名见下方「共享契约」，Plan B / Plan C 不得改名。

## 共享契约（三份计划共同遵守）

`src/shared/types.ts` 必须导出：`Role`、`MessageStatus`、`ErrorCode`、`MessageKind`、`ImageProvider`、`StickerSource`、`Sticker`、`ImageAttachment`、`ChatMessage`、`Conversation`、`MemorySource`、`MemoryKind`、`MemoryItem`、`ConversationMemory`、`MemoryItemInput`、`MEMORY_LIMITS`、`MEMORY_INJECT_TOKENS`、`ModelProfile`、`Persona`、`PersonaInput`、`ImageProfile`、`AppConfig`、`ModelProfileView`、`ModelProfileInput`、`ImageProfileView`、`ImageProfileInput`、`AppConfigView`、`ConversationSummary`、`ChatRequestMessage`、`ChatProfileSecret`、`AppApi`。

```ts
export interface ChatRequestMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export interface ChatProfileSecret {
  baseUrl: string
  model: string
  apiKey: string
  temperature: number
  maxTokens?: number
}
```

主进程固定接口：

```ts
// src/shared/tokens.ts
export function estimateTokens(text: string): number
export function truncateToTokens(text: string, maxTokens: number): string

// src/main/storage/config.ts
export interface SafeStorageLike {
  isEncryptionAvailable(): boolean
  encryptString(plainText: string): Buffer
  decryptString(encrypted: Buffer): string
}
export class ConfigStore {
  constructor(dataDir: string, safeStorage: SafeStorageLike)
  load(): Promise<void>
  getConfig(): AppConfig
  getView(): AppConfigView
  getActiveProfileView(): ModelProfileView | null
  getProfileSecret(id: string): ChatProfileSecret | null
  saveProfile(input: ModelProfileInput): Promise<ModelProfileView>
  deleteProfile(id: string): Promise<void>
  setActiveProfile(id: string): Promise<void>
  setSidebarCollapsed(collapsed: boolean): Promise<void>
}

// src/main/storage/conversations.ts
export class ConversationRepo {
  constructor(dataDir: string)
  init(): Promise<{ corrupted: number }>
  list(): Promise<ConversationSummary[]>
  get(id: string): Promise<Conversation>
  create(profileId: string, personaId: string | null): Promise<Conversation>
  rename(id: string, title: string): Promise<ConversationSummary>
  delete(id: string): Promise<void>
  setProfile(id: string, profileId: string): Promise<void>
  setPersona(id: string, personaId: string | null): Promise<void>
  save(conversation: Conversation): Promise<void>
  mutate(id: string, fn: (conversation: Conversation) => void): Promise<Conversation>
}

// src/main/chat/sse.ts
export class SseParser {
  constructor(onEvent: (data: string) => void)
  push(chunk: string): void
  end(): void
}

// src/main/chat/context.ts
export interface ContextInput {
  personaPrompt?: string | null
  stickerInstruction?: string | null
  memoryBlock?: string | null
  messages: ChatMessage[]
  budget?: number
}
export function buildContextMessages(input: ContextInput): ChatRequestMessage[]

// src/main/chat/service.ts
export interface ChatServiceDeps { fetchImpl?: typeof fetch }
export class ChatService {
  constructor(deps?: ChatServiceDeps)
  stream(params: {
    profile: ChatProfileSecret
    messages: ChatRequestMessage[]
    signal: AbortSignal
    onDelta: (delta: string) => void
  }): Promise<string>
  complete(params: {
    profile: ChatProfileSecret
    messages: ChatRequestMessage[]
    signal?: AbortSignal
    temperature?: number
    maxTokens?: number
  }): Promise<string>
}

// src/main/errors.ts
export class AppError extends Error {
  constructor(code: ErrorCode, message: string)
  readonly code: ErrorCode
}
export function mapHttpStatus(status: number): ErrorCode
export function mapFetchError(err: unknown): AppError
```

Plan B 在 `ConfigStore` 上新增 `saveImageProfile`、`deleteImageProfile`、`setActiveImageProfile`、`getImageProfileSecret`、`savePersona`、`deletePersona`、`duplicatePersona`、`addSticker`、`renameSticker`、`deleteStickerRecord`。Plan C 在 `IpcDeps` 上新增可选回调 `onTurnComplete?: (conversationId: string) => void`，并新增 `memory:list` 等通道。Plan A 必须预留该可选回调并在对话落盘后调用。

## 文件结构（本计划完成后）

```
.
├─ .gitignore
├─ package.json
├─ electron.vite.config.ts
├─ electron-builder.yml
├─ playwright.config.ts
├─ vitest.config.ts
├─ tailwind.config.js
├─ postcss.config.js
├─ tsconfig.json / tsconfig.node.json / tsconfig.web.json
├─ src/
│  ├─ shared/
│  │  ├─ types.ts
│  │  └─ tokens.ts
│  ├─ main/
│  │  ├─ index.ts
│  │  ├─ ipc.ts
│  │  ├─ errors.ts
│  │  ├─ media.ts
│  │  ├─ chat/
│  │  │  ├─ service.ts
│  │  │  ├─ sse.ts
│  │  │  ├─ context.ts
│  │  │  └─ title.ts
│  │  └─ storage/
│  │     ├─ fs.ts
│  │     ├─ config.ts
│  │     └─ conversations.ts
│  ├─ preload/index.ts
│  └─ renderer/
│     ├─ index.html
│     └─ src/
│        ├─ main.tsx
│        ├─ App.tsx
│        ├─ global.d.ts
│        ├─ styles/tokens.css
│        ├─ components/
│        │  ├─ Sidebar.tsx
│        │  ├─ ChatHeader.tsx
│        │  ├─ MessageList.tsx
│        │  ├─ MessageItem.tsx
│        │  ├─ Markdown.tsx
│        │  ├─ Composer.tsx
│        │  ├─ SettingsDialog.tsx
│        │  └─ EmptyState.tsx
│        └─ stores/chatStore.ts
└─ tests/
   ├─ setup.ts
   ├─ unit/
   │  ├─ tokens.test.ts
   │  ├─ config.test.ts
   │  ├─ conversations.test.ts
   │  ├─ sse.test.ts
   │  ├─ errors.test.ts
   │  ├─ chat-service.test.ts
   │  ├─ context.test.ts
   │  ├─ media.test.ts
   │  └─ title.test.ts
   ├─ component/
   │  ├─ Sidebar.test.tsx
   │  ├─ MessageItem.test.tsx
   │  └─ Composer.test.tsx
   └─ e2e/
      ├─ fake-model.mjs
      └─ app.spec.ts
```

---

### Task 1: 初始化仓库与 Electron 脚手架

**Files:**
- Create: `.gitignore`, `package.json`, `electron.vite.config.ts`, `electron-builder.yml`, `tsconfig.json`, `tsconfig.node.json`, `tsconfig.web.json`, `tailwind.config.js`, `postcss.config.js`, `vitest.config.ts`, `playwright.config.ts`
- Create: `src/main/index.ts`, `src/preload/index.ts`, `src/renderer/index.html`, `src/renderer/src/main.tsx`, `src/renderer/src/App.tsx`, `src/renderer/src/styles/tokens.css`

- [ ] **Step 1: 初始化 git 仓库并写忽略文件**

Run:

```powershell
git init
```

Expected: `Initialized empty Git repository in D:/trae.cn开发项目文件夹/新建文件夹/.git/`

创建 `.gitignore`：

```gitignore
node_modules/
out/
dist/
test-results/
playwright-report/
*.log
.tmp/
```

- [ ] **Step 2: 写入工程配置**

`package.json`：

```json
{
  "name": "ai-chat",
  "version": "0.1.0",
  "private": true,
  "description": "Local Windows AI chat client",
  "main": "./out/main/index.js",
  "scripts": {
    "dev": "electron-vite dev",
    "build": "electron-vite build",
    "preview": "electron-vite preview",
    "typecheck": "tsc --noEmit -p tsconfig.node.json && tsc --noEmit -p tsconfig.web.json",
    "test": "vitest run",
    "test:watch": "vitest",
    "test:e2e": "npm run build && playwright test",
    "build:win": "npm run build && electron-builder --win --x64"
  },
  "dependencies": {
    "react": "^18.3.1",
    "react-dom": "^18.3.1",
    "react-markdown": "^9.0.3",
    "remark-gfm": "^4.0.0",
    "shiki": "^1.24.2",
    "zustand": "^5.0.2"
  },
  "devDependencies": {
    "@playwright/test": "^1.48.2",
    "@testing-library/jest-dom": "^6.6.3",
    "@testing-library/react": "^16.1.0",
    "@testing-library/user-event": "^14.5.2",
    "@types/node": "^22.10.2",
    "@types/react": "^18.3.17",
    "@types/react-dom": "^18.3.5",
    "@vitejs/plugin-react": "^4.3.4",
    "autoprefixer": "^10.4.20",
    "electron": "^33.2.1",
    "electron-builder": "^25.1.8",
    "electron-vite": "^2.3.0",
    "jsdom": "^25.0.1",
    "postcss": "^8.4.49",
    "tailwindcss": "^3.4.17",
    "typescript": "^5.7.2",
    "vite": "^5.4.11",
    "vitest": "^2.1.8"
  }
}
```

`electron.vite.config.ts`：

```ts
import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: { input: resolve(__dirname, 'src/main/index.ts') }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: { input: resolve(__dirname, 'src/preload/index.ts') }
    }
  },
  renderer: {
    root: resolve(__dirname, 'src/renderer'),
    plugins: [react()],
    resolve: {
      alias: {
        '@shared': resolve(__dirname, 'src/shared'),
        '@renderer': resolve(__dirname, 'src/renderer/src')
      }
    },
    build: {
      rollupOptions: { input: resolve(__dirname, 'src/renderer/index.html') }
    }
  }
})
```

`electron-builder.yml`：

```yaml
appId: com.local.aichat
productName: AI Chat
directories:
  output: dist
  buildResources: build
files:
  - out/**
  - package.json
extraResources:
  - from: resources
    to: resources
asar: true
win:
  target:
    - target: nsis
      arch:
        - x64
nsis:
  oneClick: false
  allowToChangeInstallationDirectory: true
  createDesktopShortcut: true
```

`tsconfig.json`：

```json
{
  "files": [],
  "references": [
    { "path": "./tsconfig.node.json" },
    { "path": "./tsconfig.web.json" }
  ]
}
```

`tsconfig.node.json`：

```json
{
  "compilerOptions": {
    "composite": true,
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "types": ["node"],
    "noEmit": true
  },
  "include": [
    "electron.vite.config.ts",
    "vitest.config.ts",
    "playwright.config.ts",
    "src/main/**/*.ts",
    "src/preload/**/*.ts",
    "src/shared/**/*.ts",
    "tests/unit/**/*.ts",
    "tests/e2e/**/*.ts"
  ]
}
```

`tsconfig.web.json`：

```json
{
  "compilerOptions": {
    "composite": true,
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "jsx": "react-jsx",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "lib": ["ES2022", "DOM", "DOM.Iterable"],
    "types": ["vite/client"],
    "noEmit": true,
    "baseUrl": ".",
    "paths": {
      "@shared/*": ["src/shared/*"],
      "@renderer/*": ["src/renderer/src/*"]
    }
  },
  "include": ["src/renderer/src/**/*.ts", "src/renderer/src/**/*.tsx", "src/shared/**/*.ts"]
}
```

`tailwind.config.js`：

```js
/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./src/renderer/index.html', './src/renderer/src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        bg: 'var(--bg)',
        elevated: 'var(--bg-elevated)',
        sidebar: 'var(--bg-sidebar)',
        line: 'var(--border)',
        'line-strong': 'var(--border-strong)',
        ink: 'var(--text)',
        'ink-secondary': 'var(--text-secondary)',
        'ink-tertiary': 'var(--text-tertiary)',
        accent: 'var(--accent)',
        'accent-soft': 'var(--accent-soft)',
        code: 'var(--code-bg)',
        danger: 'var(--danger)'
      }
    }
  },
  plugins: []
}
```

`postcss.config.js`：

```js
module.exports = {
  plugins: {
    tailwindcss: {},
    autoprefixer: {}
  }
}
```

`vitest.config.ts`：

```ts
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'node',
    setupFiles: ['./tests/setup.ts'],
    include: ['tests/unit/**/*.test.ts', 'tests/component/**/*.test.tsx']
  }
})
```

`playwright.config.ts`：

```ts
import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './tests/e2e',
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  reporter: [['list']]
})
```

`tests/setup.ts`：

```ts
import '@testing-library/jest-dom/vitest'
```

- [ ] **Step 3: 写入最小可启动的应用**

`src/main/index.ts`：

```ts
import { join } from 'node:path'
import { app, BrowserWindow, shell } from 'electron'

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1100,
    height: 760,
    minWidth: 900,
    minHeight: 600,
    show: false,
    backgroundColor: '#fbf9f4',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  win.on('ready-to-show', () => win.show())

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('http://')) {
      void shell.openExternal(url)
    }
    return { action: 'deny' }
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

app.whenReady().then(() => {
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
```

`src/preload/index.ts`：

```ts
import { contextBridge } from 'electron'

contextBridge.exposeInMainWorld('api', {})
```

`src/renderer/index.html`：

```html
<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>AI Chat</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
```

`src/renderer/src/main.tsx`：

```tsx
import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './styles/tokens.css'

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
)
```

`src/renderer/src/App.tsx`：

```tsx
export default function App(): JSX.Element {
  return <div className="h-screen bg-bg text-ink">AI Chat</div>
}
```

`src/renderer/src/styles/tokens.css`：

```css
@tailwind base;
@tailwind components;
@tailwind utilities;

:root {
  --bg: #fbf9f4;
  --bg-elevated: #fffdf8;
  --bg-sidebar: #f3efe6;
  --border: #e2dbcd;
  --border-strong: #ded5c4;
  --text: #3d372e;
  --text-secondary: #7d7466;
  --text-tertiary: #a39a8a;
  --accent: #a4553a;
  --accent-soft: #f0e4d7;
  --code-bg: #f6f2e9;
  --danger: #a33b2b;
}

html,
body,
#root {
  height: 100%;
}

body {
  margin: 0;
  background: var(--bg);
  color: var(--text);
  font-family: system-ui, "Microsoft YaHei", sans-serif;
  font-size: 14px;
  line-height: 1.75;
}

.serif {
  font-family: Georgia, "Songti SC", "Noto Serif SC", "SimSun", serif;
}

.mono {
  font-family: "Cascadia Code", Consolas, monospace;
}

@media (prefers-reduced-motion: reduce) {
  *,
  *::before,
  *::after {
    transition: none !important;
    animation: none !important;
  }
}
```

- [ ] **Step 4: 安装依赖并验证构建**

Run:

```powershell
npm install
npm run build
```

Expected: 两条命令均以退出码 0 结束，生成 `out/main/index.js`、`out/preload/index.js`、`out/renderer/index.html`。

- [ ] **Step 5: 提交**

```powershell
git add .gitignore package.json package-lock.json electron.vite.config.ts electron-builder.yml tsconfig.json tsconfig.node.json tsconfig.web.json tailwind.config.js postcss.config.js vitest.config.ts playwright.config.ts src tests
git commit -m "chore: scaffold electron react app"
```

Expected: 生成首个提交。

---

### Task 2: 共享类型与 token 估算

**Files:**
- Create: `src/shared/types.ts`, `src/shared/tokens.ts`
- Test: `tests/unit/tokens.test.ts`

- [ ] **Step 1: 写失败测试**

`tests/unit/tokens.test.ts`：

```ts
import { describe, expect, it } from 'vitest'
import { estimateTokens, truncateToTokens } from '../../src/shared/tokens'

describe('estimateTokens', () => {
  it('按 CJK 1 字符 1 token、其余 4 字符 1 token 估算', () => {
    expect(estimateTokens('你好')).toBe(2)
    expect(estimateTokens('abcd')).toBe(1)
    expect(estimateTokens('你好abcd')).toBe(3)
  })

  it('空文本为 0', () => {
    expect(estimateTokens('')).toBe(0)
  })
})

describe('truncateToTokens', () => {
  it('在预算内截断且不超过预算', () => {
    expect(truncateToTokens('一二三四五', 3)).toBe('一二三')
    expect(truncateToTokens('abcdefgh', 1)).toBe('abcd')
  })

  it('未超预算时原样返回', () => {
    expect(truncateToTokens('你好', 10)).toBe('你好')
  })
})
```

- [ ] **Step 2: 运行确认失败**

Run: `npx vitest run tests/unit/tokens.test.ts`

Expected: FAIL，报错 `Failed to resolve import "../../src/shared/tokens"`。

- [ ] **Step 3: 写实现**

`src/shared/tokens.ts`：

```ts
const CJK = /[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]/

export function charCost(ch: string): number {
  return CJK.test(ch) ? 1 : 0.25
}

export function estimateTokens(text: string): number {
  if (!text) return 0
  let total = 0
  for (const ch of text) total += charCost(ch)
  return Math.ceil(total)
}

export function truncateToTokens(text: string, maxTokens: number): string {
  if (maxTokens <= 0) return ''
  let used = 0
  let result = ''
  for (const ch of text) {
    const cost = charCost(ch)
    if (used + cost > maxTokens) break
    used += cost
    result += ch
  }
  return result
}
```

`src/shared/types.ts`（完整写入设计文档第 5 章的类型，并追加以下三个契约类型）：

```ts
export type Role = 'user' | 'assistant'
export type MessageStatus = 'done' | 'streaming' | 'aborted' | 'error'
export type ErrorCode = 'auth' | 'not_found' | 'rate_limit' | 'server' | 'network' | 'aborted'
export type MessageKind = 'text' | 'image' | 'sticker'
export type ImageProvider = 'openai' | 'sdwebui' | 'comfyui'
export type StickerSource = 'builtin' | 'user'
export type MemorySource = 'auto' | 'manual'
export type MemoryKind = 'core' | 'detail'

export interface Sticker {
  id: string
  name: string
  source: StickerSource
  file: string
}

export interface ImageAttachment {
  id: string
  file: string
  width: number
  height: number
  prompt: string
  negativePrompt?: string
  provider: ImageProvider
  model?: string
}

export interface ChatMessage {
  id: string
  role: Role
  kind: MessageKind
  content: string
  images?: ImageAttachment[]
  sticker?: Sticker
  personaId?: string | null
  status: MessageStatus
  error?: { code: ErrorCode; message: string }
  createdAt: number
}

export interface Conversation {
  id: string
  title: string
  createdAt: number
  updatedAt: number
  profileId: string
  personaId: string | null
  messages: ChatMessage[]
}

export interface MemoryItem {
  id: string
  kind: MemoryKind
  content: string
  source: MemorySource
  enabled: boolean
  createdAt: number
  updatedAt: number
}

export interface ConversationMemory {
  conversationId: string
  personaId: string | null
  lastExtractedMessageId: string | null
  items: MemoryItem[]
}

export interface MemoryItemInput {
  id?: string
  kind: MemoryKind
  content: string
  enabled?: boolean
}

export const MEMORY_LIMITS = { core: 60, detail: 300 } as const
export const MEMORY_INJECT_TOKENS = { core: 1200, detail: 800 } as const

export interface ModelProfile {
  id: string
  name: string
  baseUrl: string
  model: string
  apiKeyEnc: string
  temperature: number
  maxTokens?: number
}

export interface Persona {
  id: string
  name: string
  description: string
  systemPrompt: string
  builtin: boolean
}

export interface PersonaInput {
  id?: string
  name: string
  description: string
  systemPrompt: string
}

export interface ImageProfile {
  id: string
  name: string
  provider: ImageProvider
  baseUrl: string
  model?: string
  apiKeyEnc?: string
  width: number
  height: number
  steps: number
  sampler?: string
  negativePrompt?: string
}

export interface AppConfig {
  version: 1
  profiles: ModelProfile[]
  activeProfileId: string | null
  imageProfiles: ImageProfile[]
  activeImageProfileId: string | null
  personas: Persona[]
  stickers: Sticker[]
  sidebarCollapsed: boolean
}

export interface ModelProfileView extends Omit<ModelProfile, 'apiKeyEnc'> {
  apiKeyMasked: string
}

export interface ModelProfileInput {
  id?: string
  name: string
  baseUrl: string
  model: string
  apiKey?: string
  temperature: number
  maxTokens?: number
}

export interface ImageProfileView extends Omit<ImageProfile, 'apiKeyEnc'> {
  apiKeyMasked: string
}

export interface ImageProfileInput {
  id?: string
  name: string
  provider: ImageProvider
  baseUrl: string
  model?: string
  apiKey?: string
  width: number
  height: number
  steps: number
  sampler?: string
  negativePrompt?: string
}

export interface AppConfigView extends Omit<AppConfig, 'profiles' | 'imageProfiles'> {
  profiles: ModelProfileView[]
  imageProfiles: ImageProfileView[]
}

export interface ConversationSummary {
  id: string
  title: string
  updatedAt: number
  profileId: string
  personaId: string | null
}

export interface ChatRequestMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export interface ChatProfileSecret {
  baseUrl: string
  model: string
  apiKey: string
  temperature: number
  maxTokens?: number
}

export interface AppApi {
  getConfig(): Promise<{
    config: AppConfigView
    activeProfile: ModelProfileView | null
    builtinPersonas: Persona[]
  }>
  saveProfile(profile: ModelProfileInput): Promise<ModelProfileView>
  deleteProfile(id: string): Promise<{ ok: true }>
  setActiveProfile(id: string): Promise<{ ok: true }>
  testConnection(profile: ModelProfileInput): Promise<{ ok: boolean; message: string }>
  setSidebarCollapsed(collapsed: boolean): Promise<{ ok: true }>
  listConversations(): Promise<ConversationSummary[]>
  getConversation(id: string): Promise<Conversation>
  createConversation(profileId: string, personaId?: string | null): Promise<Conversation>
  renameConversation(id: string, title: string): Promise<ConversationSummary>
  deleteConversation(id: string): Promise<{ ok: true }>
  setConversationProfile(id: string, profileId: string): Promise<{ ok: true }>
  sendChat(input: {
    conversationId: string
    userMessageId: string
    assistantMessageId: string
    content: string
  }): Promise<{ ok: true }>
  abortChat(conversationId: string): Promise<{ ok: true }>
  onChatDelta(cb: (payload: { conversationId: string; messageId: string; delta: string }) => void): () => void
  onChatDone(cb: (payload: { conversationId: string; messageId: string; content: string }) => void): () => void
  onChatError(cb: (payload: { conversationId: string; messageId: string; code: ErrorCode; message: string; content: string }) => void): () => void
}
```

- [ ] **Step 4: 运行确认通过**

Run: `npx vitest run tests/unit/tokens.test.ts`

Expected: PASS，3 个用例通过。

- [ ] **Step 5: 提交**

```powershell
git add src/shared/types.ts src/shared/tokens.ts tests/unit/tokens.test.ts
git commit -m "feat: add shared types and token estimation"
```

---

### Task 3: 原子写入、串行队列与配置存储

**Files:**
- Create: `src/main/storage/fs.ts`, `src/main/storage/config.ts`
- Test: `tests/unit/fs.test.ts`, `tests/unit/config.test.ts`

- [ ] **Step 1: 写失败测试**

`tests/unit/fs.test.ts`：

```ts
import { mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  KeyedQueue,
  atomicWriteJson,
  cleanupStaleTmp,
  readJson
} from '../../src/main/storage/fs'

let dir: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'aichat-fs-'))
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('atomicWriteJson', () => {
  it('写入后可按 JSON 读回且不残留 tmp 文件', async () => {
    const file = join(dir, 'nested', 'data.json')
    await atomicWriteJson(file, { a: 1 })
    expect(await readJson(file)).toEqual({ a: 1 })
    expect(await readdir(join(dir, 'nested'))).toEqual(['data.json'])
  })
})

describe('readJson', () => {
  it('文件不存在时返回 null', async () => {
    expect(await readJson(join(dir, 'missing.json'))).toBeNull()
  })

  it('内容损坏时抛错', async () => {
    const file = join(dir, 'broken.json')
    await writeFile(file, '{oops', 'utf8')
    await expect(readJson(file)).rejects.toThrow()
  })
})

describe('KeyedQueue', () => {
  it('同一个 key 的任务串行执行', async () => {
    const queue = new KeyedQueue()
    const order: string[] = []
    const first = queue.run('k', async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
      order.push('first')
    })
    const second = queue.run('k', async () => {
      order.push('second')
    })
    await Promise.all([first, second])
    expect(order).toEqual(['first', 'second'])
  })

  it('前一个任务失败不影响后续任务', async () => {
    const queue = new KeyedQueue()
    await expect(
      queue.run('k', async () => {
        throw new Error('boom')
      })
    ).rejects.toThrow('boom')
    await expect(queue.run('k', async () => 'ok')).resolves.toBe('ok')
  })
})

describe('cleanupStaleTmp', () => {
  it('删除超过时限的 tmp 文件，保留新文件与普通文件', async () => {
    const oldTmp = join(dir, 'a.json.tmp')
    const newTmp = join(dir, 'b.json.tmp')
    const normal = join(dir, 'c.json')
    await writeFile(oldTmp, 'x')
    await writeFile(newTmp, 'x')
    await writeFile(normal, '{}')
    const old = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000)
    await utimes(oldTmp, old, old)

    await cleanupStaleTmp(dir, 24 * 60 * 60 * 1000)

    expect((await readdir(dir)).sort()).toEqual(['b.json.tmp', 'c.json'])
  })
})
```

`tests/unit/config.test.ts`：

```ts
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  ConfigStore,
  maskApiKey,
  type SafeStorageLike
} from '../../src/main/storage/config'

let dir: string
let encryptionAvailable = true

const safeStorage: SafeStorageLike = {
  isEncryptionAvailable: () => encryptionAvailable,
  encryptString: (plain) => Buffer.from(`enc:${plain}`, 'utf8'),
  decryptString: (buffer) =>
    Buffer.from(buffer).toString('utf8').replace(/^enc:/, '')
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'aichat-config-'))
  encryptionAvailable = true
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

async function createStore(): Promise<ConfigStore> {
  const store = new ConfigStore(dir, safeStorage)
  await store.load()
  return store
}

describe('ConfigStore', () => {
  it('首次加载写入默认配置', async () => {
    const store = await createStore()
    expect(store.getConfig()).toMatchObject({
      version: 1,
      profiles: [],
      activeProfileId: null,
      sidebarCollapsed: false
    })
    const raw = JSON.parse(await readFile(join(dir, 'config.json'), 'utf8'))
    expect(raw.version).toBe(1)
  })

  it('保存配置后返回掩码视图且文件中不含明文密钥', async () => {
    const store = await createStore()
    const view = await store.saveProfile({
      name: 'DeepSeek',
      baseUrl: 'https://api.deepseek.com/v1/',
      model: 'deepseek-chat',
      apiKey: 'sk-1234567890',
      temperature: 0.7
    })

    expect(view.baseUrl).toBe('https://api.deepseek.com/v1')
    expect(view.apiKeyMasked).toBe('sk-****7890')
    expect(view).not.toHaveProperty('apiKeyEnc')
    expect(store.getActiveProfileView()?.id).toBe(view.id)
    expect(await readFile(join(dir, 'config.json'), 'utf8')).not.toContain(
      'sk-1234567890'
    )
  })

  it('编辑时留空 API Key 沿用旧密钥', async () => {
    const store = await createStore()
    const created = await store.saveProfile({
      name: 'A',
      baseUrl: 'https://a.com/v1',
      model: 'm',
      apiKey: 'sk-abcdefgh',
      temperature: 0.5
    })

    await store.saveProfile({
      id: created.id,
      name: 'A2',
      baseUrl: 'https://a.com/v1',
      model: 'm2',
      apiKey: '',
      temperature: 0.3
    })

    expect(store.getProfileSecret(created.id)?.apiKey).toBe('sk-abcdefgh')
    expect(store.getConfig().profiles[0].model).toBe('m2')
  })

  it('新建时留空 API Key 抛错', async () => {
    const store = await createStore()
    await expect(
      store.saveProfile({
        name: 'A',
        baseUrl: 'https://a.com',
        model: 'm',
        apiKey: '   ',
        temperature: 0.5
      })
    ).rejects.toThrow('请填写 API Key')
  })

  it('系统不支持加密时拒绝保存密钥', async () => {
    const store = await createStore()
    encryptionAvailable = false
    await expect(
      store.saveProfile({
        name: 'A',
        baseUrl: 'https://a.com',
        model: 'm',
        apiKey: 'sk-x',
        temperature: 0.5
      })
    ).rejects.toThrow('安全存储')
  })

  it('设置与删除激活配置时自动切换', async () => {
    const store = await createStore()
    const a = await store.saveProfile({
      name: 'A',
      baseUrl: 'https://a.com',
      model: 'm',
      apiKey: 'sk-aaaaaaaa',
      temperature: 0.5
    })
    const b = await store.saveProfile({
      name: 'B',
      baseUrl: 'https://b.com',
      model: 'm',
      apiKey: 'sk-bbbbbbbb',
      temperature: 0.5
    })

    await store.setActiveProfile(b.id)
    expect(store.getConfig().activeProfileId).toBe(b.id)

    await store.deleteProfile(b.id)
    expect(store.getConfig().activeProfileId).toBe(a.id)
  })

  it('配置损坏时回退默认配置且不中断启动', async () => {
    await writeFile(join(dir, 'config.json'), '{broken', 'utf8')
    const store = await createStore()
    expect(store.getConfig().profiles).toEqual([])
  })

  it('侧栏收起状态会持久化', async () => {
    const store = await createStore()
    await store.setSidebarCollapsed(true)
    const reloaded = await createStore()
    expect(reloaded.getConfig().sidebarCollapsed).toBe(true)
  })
})

describe('maskApiKey', () => {
  it('短密钥全部遮蔽，长密钥保留首三末四', () => {
    expect(maskApiKey('short')).toBe('****')
    expect(maskApiKey('sk-1234567890')).toBe('sk-****7890')
  })
})
```

- [ ] **Step 2: 运行确认失败**

Run: `npx vitest run tests/unit/fs.test.ts tests/unit/config.test.ts`

Expected: FAIL，报错 `Failed to resolve import "../../src/main/storage/fs"`。

- [ ] **Step 3: 写实现**

`src/main/storage/fs.ts`：

```ts
import { readdir, readFile, rename, rm, stat, writeFile, mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'

export async function ensureDir(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true })
}

export async function readJson<T>(file: string): Promise<T | null> {
  let text: string
  try {
    text = await readFile(file, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
  return JSON.parse(text) as T
}

export async function atomicWriteJson(
  file: string,
  data: unknown
): Promise<void> {
  await ensureDir(dirname(file))
  const tmp = `${file}.tmp`
  await writeFile(tmp, JSON.stringify(data, null, 2), 'utf8')
  await rename(tmp, file)
}

export async function removeIfExists(target: string): Promise<void> {
  await rm(target, { recursive: true, force: true })
}

export async function cleanupStaleTmp(
  root: string,
  maxAgeMs: number
): Promise<void> {
  let entries
  try {
    entries = await readdir(root, { withFileTypes: true })
  } catch {
    return
  }
  const now = Date.now()
  for (const entry of entries) {
    const full = join(root, entry.name)
    if (entry.isDirectory()) {
      await cleanupStaleTmp(full, maxAgeMs)
      continue
    }
    if (!entry.name.endsWith('.tmp')) continue
    try {
      const info = await stat(full)
      if (now - info.mtimeMs > maxAgeMs) await rm(full, { force: true })
    } catch {
      // 清理失败不影响启动
    }
  }
}

export class KeyedQueue {
  private readonly tails = new Map<string, Promise<unknown>>()

  run<T>(key: string, task: () => Promise<T>): Promise<T> {
    const previous = this.tails.get(key) ?? Promise.resolve()
    const next = previous.then(
      () => task(),
      () => task()
    )
    this.tails.set(
      key,
      next.catch(() => undefined)
    )
    return next
  }
}
```

`src/main/storage/config.ts`：

```ts
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type {
  AppConfig,
  AppConfigView,
  ChatProfileSecret,
  ImageProfile,
  ImageProfileView,
  ModelProfile,
  ModelProfileInput,
  ModelProfileView
} from '../../shared/types'
import { KeyedQueue, atomicWriteJson, ensureDir, readJson } from './fs'

export interface SafeStorageLike {
  isEncryptionAvailable(): boolean
  encryptString(plainText: string): Buffer
  decryptString(encrypted: Buffer): string
}

export function maskApiKey(plain: string): string {
  if (plain.length <= 8) return '****'
  return `${plain.slice(0, 3)}****${plain.slice(-4)}`
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, value))
}

function defaultConfig(): AppConfig {
  return {
    version: 1,
    profiles: [],
    activeProfileId: null,
    imageProfiles: [],
    activeImageProfileId: null,
    personas: [],
    stickers: [],
    sidebarCollapsed: false
  }
}

function normalizeConfig(raw: unknown): AppConfig {
  const base = defaultConfig()
  if (!raw || typeof raw !== 'object') return base
  const data = raw as Partial<AppConfig>
  const profiles = Array.isArray(data.profiles)
    ? (data.profiles as ModelProfile[]).filter(
        (profile) =>
          !!profile &&
          typeof profile.id === 'string' &&
          typeof profile.apiKeyEnc === 'string'
      )
    : []
  const imageProfiles = Array.isArray(data.imageProfiles)
    ? (data.imageProfiles as ImageProfile[])
    : []
  const activeProfileId = profiles.some(
    (profile) => profile.id === data.activeProfileId
  )
    ? (data.activeProfileId as string)
    : profiles[0]?.id ?? null
  const activeImageProfileId = imageProfiles.some(
    (profile) => profile.id === data.activeImageProfileId
  )
    ? (data.activeImageProfileId as string)
    : imageProfiles[0]?.id ?? null

  return {
    version: 1,
    profiles,
    activeProfileId,
    imageProfiles,
    activeImageProfileId,
    personas: Array.isArray(data.personas) ? data.personas : [],
    stickers: Array.isArray(data.stickers) ? data.stickers : [],
    sidebarCollapsed: data.sidebarCollapsed === true
  }
}

export class ConfigStore {
  private config: AppConfig = defaultConfig()
  private readonly file: string
  private readonly queue = new KeyedQueue()

  constructor(
    private readonly dataDir: string,
    private readonly safeStorage: SafeStorageLike
  ) {
    this.file = join(dataDir, 'config.json')
  }

  async load(): Promise<void> {
    await ensureDir(this.dataDir)
    let raw: unknown = null
    try {
      raw = await readJson<unknown>(this.file)
    } catch {
      const { rename } = await import('node:fs/promises')
      await rename(this.file, `${this.file}.broken-${Date.now()}`).catch(
        () => undefined
      )
      raw = null
    }
    this.config = raw === null ? defaultConfig() : normalizeConfig(raw)
    await this.persist()
  }

  getConfig(): AppConfig {
    return this.config
  }

  getView(): AppConfigView {
    return {
      ...this.config,
      profiles: this.config.profiles.map((profile) => this.toView(profile)),
      imageProfiles: this.config.imageProfiles.map((profile) =>
        this.toImageView(profile)
      )
    }
  }

  getActiveProfileView(): ModelProfileView | null {
    const profile = this.config.profiles.find(
      (item) => item.id === this.config.activeProfileId
    )
    return profile ? this.toView(profile) : null
  }

  getProfileSecret(id: string): ChatProfileSecret | null {
    const profile = this.config.profiles.find((item) => item.id === id)
    if (!profile) return null
    try {
      return {
        baseUrl: profile.baseUrl,
        model: profile.model,
        apiKey: this.safeStorage.decryptString(
          Buffer.from(profile.apiKeyEnc, 'base64')
        ),
        temperature: profile.temperature,
        maxTokens: profile.maxTokens
      }
    } catch {
      return null
    }
  }

  async saveProfile(input: ModelProfileInput): Promise<ModelProfileView> {
    const name = input.name.trim()
    const baseUrl = input.baseUrl.trim().replace(/\/+$/, '')
    const model = input.model.trim()
    if (!name) throw new Error('请填写配置名称')
    if (!baseUrl) throw new Error('请填写 Base URL')
    if (!model) throw new Error('请填写模型 ID')

    const existing = input.id
      ? this.config.profiles.find((item) => item.id === input.id)
      : undefined
    const apiKey = (input.apiKey ?? '').trim()
    let apiKeyEnc: string
    if (apiKey) {
      if (!this.safeStorage.isEncryptionAvailable()) {
        throw new Error('当前系统不支持安全存储，无法保存密钥')
      }
      apiKeyEnc = this.safeStorage.encryptString(apiKey).toString('base64')
    } else if (existing) {
      apiKeyEnc = existing.apiKeyEnc
    } else {
      throw new Error('请填写 API Key')
    }

    const profile: ModelProfile = {
      id: existing?.id ?? randomUUID(),
      name,
      baseUrl,
      model,
      apiKeyEnc,
      temperature: clamp(input.temperature, 0, 2),
      maxTokens:
        input.maxTokens && input.maxTokens > 0
          ? Math.floor(input.maxTokens)
          : undefined
    }

    if (existing) {
      const index = this.config.profiles.indexOf(existing)
      this.config.profiles[index] = profile
    } else {
      this.config.profiles.push(profile)
      if (!this.config.activeProfileId) this.config.activeProfileId = profile.id
    }
    await this.persist()
    return this.toView(profile)
  }

  async deleteProfile(id: string): Promise<void> {
    this.config.profiles = this.config.profiles.filter(
      (item) => item.id !== id
    )
    if (this.config.activeProfileId === id) {
      this.config.activeProfileId = this.config.profiles[0]?.id ?? null
    }
    await this.persist()
  }

  async setActiveProfile(id: string): Promise<void> {
    if (!this.config.profiles.some((item) => item.id === id)) {
      throw new Error('配置不存在')
    }
    this.config.activeProfileId = id
    await this.persist()
  }

  async setSidebarCollapsed(collapsed: boolean): Promise<void> {
    this.config.sidebarCollapsed = collapsed
    await this.persist()
  }

  private toView(profile: ModelProfile): ModelProfileView {
    const { apiKeyEnc, ...rest } = profile
    return { ...rest, apiKeyMasked: this.mask(apiKeyEnc) }
  }

  private toImageView(profile: ImageProfile): ImageProfileView {
    const { apiKeyEnc, ...rest } = profile
    return { ...rest, apiKeyMasked: this.mask(apiKeyEnc) }
  }

  private mask(encrypted?: string): string {
    if (!encrypted) return ''
    try {
      return maskApiKey(
        this.safeStorage.decryptString(Buffer.from(encrypted, 'base64'))
      )
    } catch {
      return '****'
    }
  }

  private async persist(): Promise<void> {
    await this.queue.run('config', () =>
      atomicWriteJson(this.file, this.config)
    )
  }
}
```

- [ ] **Step 4: 运行确认通过**

Run: `npx vitest run tests/unit/fs.test.ts tests/unit/config.test.ts`

Expected: PASS，全部用例通过。

- [ ] **Step 5: 提交**

```powershell
git add src/main/storage/fs.ts src/main/storage/config.ts tests/unit/fs.test.ts tests/unit/config.test.ts
git commit -m "feat: add atomic storage and config store"
```

---

## Task 4: 会话仓库 ConversationRepo

**Files:**

- Create: `tests/unit/conversations.test.ts`
- Create: `src/main/storage/conversations.ts`

- [ ] **Step 1: 写失败测试**

`tests/unit/conversations.test.ts`：

```ts
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ConversationRepo } from '../../src/main/storage/conversations'

let dataDir: string
let repo: ConversationRepo

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'ai-chat-conv-'))
  repo = new ConversationRepo(dataDir)
  await repo.init()
})

afterEach(async () => {
  await rm(dataDir, { recursive: true, force: true })
})

describe('ConversationRepo', () => {
  it('创建后可以按 id 读回', async () => {
    const conversation = await repo.create('profile-1', null)

    expect(conversation.title).toBe('新对话')
    expect(conversation.messages).toEqual([])
    expect(conversation.profileId).toBe('profile-1')

    const loaded = await repo.get(conversation.id)
    expect(loaded.id).toBe(conversation.id)
    expect(loaded.createdAt).toBe(conversation.createdAt)
  })

  it('列表按 updatedAt 倒序返回摘要', async () => {
    const older = await repo.create('profile-1', null)
    const newer = await repo.create('profile-1', null)

    await repo.save({ ...older, updatedAt: 1000 })
    await repo.save({ ...newer, updatedAt: 2000 })

    const list = await repo.list()

    expect(list.map((item) => item.id)).toEqual([newer.id, older.id])
    expect(list[0]).toEqual({
      id: newer.id,
      title: '新对话',
      updatedAt: 2000,
      profileId: 'profile-1',
      personaId: null
    })
  })

  it('重命名不改变 updatedAt', async () => {
    const conversation = await repo.create('profile-1', null)
    await repo.save({ ...conversation, updatedAt: 1234 })

    const summary = await repo.rename(conversation.id, '关于长记忆')

    expect(summary.title).toBe('关于长记忆')
    expect(summary.updatedAt).toBe(1234)
    expect((await repo.get(conversation.id)).title).toBe('关于长记忆')
  })

  it('mutate 会刷新 updatedAt 并持久化', async () => {
    const conversation = await repo.create('profile-1', null)
    await repo.save({ ...conversation, updatedAt: 1 })

    const updated = await repo.mutate(conversation.id, (draft) => {
      draft.personaId = 'builtin:editor'
    })

    expect(updated.personaId).toBe('builtin:editor')
    expect(updated.updatedAt).toBeGreaterThan(1)
    expect((await repo.get(conversation.id)).personaId).toBe('builtin:editor')
  })

  it('删除会话时联动删除图片目录与记忆目录', async () => {
    const conversation = await repo.create('profile-1', null)
    await mkdir(join(dataDir, 'images', conversation.id), { recursive: true })
    await mkdir(join(dataDir, 'memories', conversation.id), { recursive: true })

    await repo.delete(conversation.id)

    await expect(
      stat(join(dataDir, 'conversations', `${conversation.id}.json`))
    ).rejects.toThrow()
    await expect(stat(join(dataDir, 'images', conversation.id))).rejects.toThrow()
    await expect(
      stat(join(dataDir, 'memories', conversation.id))
    ).rejects.toThrow()
  })

  it('init 把遗留的 streaming 消息修复为 aborted', async () => {
    const conversation = await repo.create('profile-1', null)
    conversation.messages.push({
      id: 'message-1',
      role: 'assistant',
      kind: 'text',
      content: '只写了一半',
      status: 'streaming',
      createdAt: Date.now()
    })
    await repo.save(conversation)

    const fresh = new ConversationRepo(dataDir)
    const result = await fresh.init()

    expect(result.corrupted).toBe(0)
    const loaded = await fresh.get(conversation.id)
    expect(loaded.messages[0].status).toBe('aborted')
  })

  it('init 统计损坏文件且列表跳过它们', async () => {
    await writeFile(
      join(dataDir, 'conversations', 'broken.json'),
      '{ not json',
      'utf8'
    )

    const fresh = new ConversationRepo(dataDir)
    const result = await fresh.init()

    expect(result.corrupted).toBe(1)
    expect(await fresh.list()).toEqual([])
  })

  it('拒绝非法会话 ID 以防路径穿越', async () => {
    await expect(repo.get('../config')).rejects.toThrow('非法会话 ID')
    await expect(repo.delete('a/b')).rejects.toThrow('非法会话 ID')
  })

  it('读取不存在的会话抛出明确错误', async () => {
    await expect(repo.get('missing')).rejects.toThrow('会话不存在')
  })
})
```

- [ ] **Step 2: 运行确认失败**

Run: `npx vitest run tests/unit/conversations.test.ts`

Expected: FAIL，提示找不到 `src/main/storage/conversations.ts`。

- [ ] **Step 3: 实现会话仓库**

`src/main/storage/conversations.ts`：

```ts
import { randomUUID } from 'node:crypto'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { Conversation, ConversationSummary } from '../../shared/types'
import {
  KeyedQueue,
  atomicWriteJson,
  ensureDir,
  readJson,
  removeIfExists
} from './fs'

const SAFE_ID = /^[A-Za-z0-9_-]+$/

export class ConversationRepo {
  private readonly dir: string
  private readonly imagesDir: string
  private readonly memoriesDir: string
  private readonly queue = new KeyedQueue()

  constructor(private readonly dataDir: string) {
    this.dir = join(dataDir, 'conversations')
    this.imagesDir = join(dataDir, 'images')
    this.memoriesDir = join(dataDir, 'memories')
  }

  async init(): Promise<{ corrupted: number }> {
    await ensureDir(this.dir)
    let corrupted = 0
    const files = (await readdir(this.dir)).filter((name) =>
      name.endsWith('.json')
    )

    for (const file of files) {
      const path = join(this.dir, file)
      try {
        const conversation = await readJson<Conversation>(path)
        if (!conversation) continue
        const normalized = this.normalize(conversation)
        for (const message of normalized.messages) {
          if (message.status === 'streaming') {
            message.status = 'aborted'
            normalized.changed = true
          }
        }
        if (normalized.changed) {
          await atomicWriteJson(path, normalized.conversation)
        }
      } catch {
        corrupted += 1
      }
    }

    return { corrupted }
  }

  async list(): Promise<ConversationSummary[]> {
    await ensureDir(this.dir)
    const files = (await readdir(this.dir)).filter((name) =>
      name.endsWith('.json')
    )
    const summaries: ConversationSummary[] = []

    for (const file of files) {
      try {
        const conversation = await readJson<Conversation>(join(this.dir, file))
        if (!conversation) continue
        summaries.push(this.toSummary(conversation))
      } catch {
        // 损坏文件在列表阶段跳过，由 init 统一统计
      }
    }

    return summaries.sort((a, b) => b.updatedAt - a.updatedAt)
  }

  async get(id: string): Promise<Conversation> {
    const file = this.fileOf(id)
    const conversation = await this.queue.run(id, () =>
      readJson<Conversation>(file)
    )
    if (!conversation) throw new Error('会话不存在')
    return this.normalize(conversation).conversation
  }

  async create(
    profileId: string,
    personaId: string | null
  ): Promise<Conversation> {
    const now = Date.now()
    const conversation: Conversation = {
      id: randomUUID(),
      title: '新对话',
      createdAt: now,
      updatedAt: now,
      profileId,
      personaId,
      messages: []
    }
    await this.save(conversation)
    return conversation
  }

  async rename(id: string, title: string): Promise<ConversationSummary> {
    const file = this.fileOf(id)
    return this.queue.run(id, async () => {
      const conversation = await readJson<Conversation>(file)
      if (!conversation) throw new Error('会话不存在')
      conversation.title = title
      await atomicWriteJson(file, conversation)
      return this.toSummary(conversation)
    })
  }

  async delete(id: string): Promise<void> {
    const file = this.fileOf(id)
    await this.queue.run(id, async () => {
      await removeIfExists(file)
      await removeIfExists(join(this.imagesDir, id))
      await removeIfExists(join(this.memoriesDir, id))
    })
  }

  async setProfile(id: string, profileId: string): Promise<void> {
    await this.mutate(id, (conversation) => {
      conversation.profileId = profileId
    })
  }

  async setPersona(id: string, personaId: string | null): Promise<void> {
    await this.mutate(id, (conversation) => {
      conversation.personaId = personaId
    })
  }

  async save(conversation: Conversation): Promise<void> {
    const file = this.fileOf(conversation.id)
    await this.queue.run(conversation.id, () =>
      atomicWriteJson(file, conversation)
    )
  }

  async mutate(
    id: string,
    fn: (conversation: Conversation) => void
  ): Promise<Conversation> {
    const file = this.fileOf(id)
    return this.queue.run(id, async () => {
      const conversation = await readJson<Conversation>(file)
      if (!conversation) throw new Error('会话不存在')
      fn(conversation)
      conversation.updatedAt = Date.now()
      await atomicWriteJson(file, conversation)
      return conversation
    })
  }

  private fileOf(id: string): string {
    if (!SAFE_ID.test(id)) throw new Error('非法会话 ID')
    return join(this.dir, `${id}.json`)
  }

  private toSummary(conversation: Conversation): ConversationSummary {
    return {
      id: conversation.id,
      title: conversation.title,
      updatedAt: conversation.updatedAt,
      profileId: conversation.profileId,
      personaId: conversation.personaId
    }
  }

  private normalize(conversation: Conversation): {
    conversation: Conversation
    changed: boolean
  } {
    let changed = false
    if (!Array.isArray(conversation.messages)) {
      conversation.messages = []
      changed = true
    }
    if (conversation.personaId === undefined) {
      conversation.personaId = null
      changed = true
    }
    return { conversation, changed }
  }
}
```

- [ ] **Step 4: 运行确认通过**

Run: `npx vitest run tests/unit/conversations.test.ts`

Expected: PASS，9 个用例全部通过。

- [ ] **Step 5: 提交**

```powershell
git add src/main/storage/conversations.ts tests/unit/conversations.test.ts
git commit -m "feat: add conversation repository"
```

---

## Task 5: 错误映射与 SSE 解析

**Files:**

- Create: `tests/unit/errors.test.ts`
- Create: `tests/unit/sse.test.ts`
- Create: `src/main/errors.ts`
- Create: `src/main/chat/sse.ts`

- [ ] **Step 1: 写失败测试**

`tests/unit/errors.test.ts`：

```ts
import { describe, expect, it } from 'vitest'
import {
  AppError,
  errorMessage,
  mapFetchError,
  mapHttpStatus
} from '../../src/main/errors'

describe('mapHttpStatus', () => {
  it('把鉴权类状态码映射为 auth', () => {
    expect(mapHttpStatus(401)).toBe('auth')
    expect(mapHttpStatus(403)).toBe('auth')
  })

  it('映射 404、429 与 5xx', () => {
    expect(mapHttpStatus(404)).toBe('not_found')
    expect(mapHttpStatus(429)).toBe('rate_limit')
    expect(mapHttpStatus(500)).toBe('server')
    expect(mapHttpStatus(503)).toBe('server')
  })

  it('其余 4xx 归入 server', () => {
    expect(mapHttpStatus(418)).toBe('server')
  })
})

describe('mapFetchError', () => {
  it('AbortError 映射为 aborted', () => {
    const error = new Error('aborted')
    error.name = 'AbortError'

    expect(mapFetchError(error).code).toBe('aborted')
  })

  it('普通异常映射为 network', () => {
    expect(mapFetchError(new Error('ECONNREFUSED')).code).toBe('network')
  })

  it('AppError 原样返回', () => {
    const original = new AppError('rate_limit', '太快了')

    expect(mapFetchError(original)).toBe(original)
  })
})

describe('errorMessage', () => {
  it('为每个错误码返回中文文案', () => {
    expect(errorMessage('auth')).toContain('API Key')
    expect(errorMessage('not_found')).toContain('不存在')
    expect(errorMessage('rate_limit')).toContain('频繁')
    expect(errorMessage('server')).toContain('服务端')
    expect(errorMessage('network')).toContain('网络')
    expect(errorMessage('aborted')).toContain('停止')
  })
})
```

`tests/unit/sse.test.ts`：

```ts
import { describe, expect, it } from 'vitest'
import { SseParser } from '../../src/main/chat/sse'

function collect(): { events: string[]; parser: SseParser } {
  const events: string[] = []
  return { events, parser: new SseParser((data) => events.push(data)) }
}

describe('SseParser', () => {
  it('解析单个完整事件', () => {
    const { events, parser } = collect()

    parser.push('data: {"choices":[{"delta":{"content":"你"}}]}\n\n')

    expect(events).toEqual(['{"choices":[{"delta":{"content":"你"}}]}'])
  })

  it('跨块拼接被切断的事件', () => {
    const { events, parser } = collect()

    parser.push('data: {"cho')
    parser.push('ices":[]}\n\n')

    expect(events).toEqual(['{"choices":[]}'])
  })

  it('一次推送包含多个事件', () => {
    const { events, parser } = collect()

    parser.push('data: a\n\ndata: b\n\n')

    expect(events).toEqual(['a', 'b'])
  })

  it('合并多行 data 字段', () => {
    const { events, parser } = collect()

    parser.push('data: line1\ndata: line2\n\n')

    expect(events).toEqual(['line1\nline2'])
  })

  it('兼容 CRLF 换行', () => {
    const { events, parser } = collect()

    parser.push('data: hello\r\n\r\n')

    expect(events).toEqual(['hello'])
  })

  it('忽略注释与 event/id 字段', () => {
    const { events, parser } = collect()

    parser.push(': keep-alive\nevent: message\nid: 3\ndata: payload\n\n')

    expect(events).toEqual(['payload'])
  })

  it('保留 [DONE] 原样交给上层判断', () => {
    const { events, parser } = collect()

    parser.push('data: [DONE]\n\n')

    expect(events).toEqual(['[DONE]'])
  })

  it('end 冲刷没有以空行结尾的尾事件', () => {
    const { events, parser } = collect()

    parser.push('data: tail')
    expect(events).toEqual([])

    parser.end()

    expect(events).toEqual(['tail'])
  })
})
```

- [ ] **Step 2: 运行确认失败**

Run: `npx vitest run tests/unit/errors.test.ts tests/unit/sse.test.ts`

Expected: FAIL，提示找不到 `src/main/errors.ts` 与 `src/main/chat/sse.ts`。

- [ ] **Step 3: 实现错误映射与 SSE 解析器**

`src/main/errors.ts`：

```ts
import type { ErrorCode } from '../shared/types'

export class AppError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string
  ) {
    super(message)
    this.name = 'AppError'
  }
}

export function mapHttpStatus(status: number): ErrorCode {
  if (status === 401 || status === 403) return 'auth'
  if (status === 404) return 'not_found'
  if (status === 429) return 'rate_limit'
  return 'server'
}

export function mapFetchError(err: unknown): AppError {
  if (err instanceof AppError) return err
  if (err instanceof Error && err.name === 'AbortError') {
    return new AppError('aborted', errorMessage('aborted'))
  }
  return new AppError('network', errorMessage('network'))
}

export function errorMessage(code: ErrorCode): string {
  switch (code) {
    case 'auth':
      return 'API Key 无效或没有访问权限'
    case 'not_found':
      return '接口地址或模型不存在'
    case 'rate_limit':
      return '请求过于频繁，请稍后再试'
    case 'server':
      return '服务端错误，请稍后再试'
    case 'network':
      return '网络连接失败，请检查网络或接口地址'
    case 'aborted':
      return '已停止生成'
  }
}
```

`src/main/chat/sse.ts`：

```ts
export class SseParser {
  private buffer = ''

  constructor(private readonly onEvent: (data: string) => void) {}

  push(chunk: string): void {
    this.buffer = (this.buffer + chunk).replace(/\r\n/g, '\n')
    let index = this.buffer.indexOf('\n\n')
    while (index !== -1) {
      const raw = this.buffer.slice(0, index)
      this.buffer = this.buffer.slice(index + 2)
      this.dispatch(raw)
      index = this.buffer.indexOf('\n\n')
    }
  }

  end(): void {
    const rest = this.buffer.trim()
    this.buffer = ''
    if (rest) this.dispatch(rest)
  }

  private dispatch(raw: string): void {
    const dataLines: string[] = []
    for (const line of raw.split('\n')) {
      if (!line.startsWith('data:')) continue
      let value = line.slice('data:'.length)
      if (value.startsWith(' ')) value = value.slice(1)
      dataLines.push(value)
    }
    if (dataLines.length > 0) this.onEvent(dataLines.join('\n'))
  }
}
```

- [ ] **Step 4: 运行确认通过**

Run: `npx vitest run tests/unit/errors.test.ts tests/unit/sse.test.ts`

Expected: PASS，11 个用例全部通过。

- [ ] **Step 5: 提交**

```powershell
git add src/main/errors.ts src/main/chat/sse.ts tests/unit/errors.test.ts tests/unit/sse.test.ts
git commit -m "feat: add error mapping and SSE parser"
```

---

## Task 6: ChatService 流式与非流式请求

**Files:**

- Create: `tests/unit/chat-service.test.ts`
- Create: `src/main/chat/service.ts`

- [ ] **Step 1: 写失败测试**

`tests/unit/chat-service.test.ts`：

```ts
import { describe, expect, it, vi } from 'vitest'
import type { ChatProfileSecret, ChatRequestMessage } from '../../src/shared/types'
import { ChatService } from '../../src/main/chat/service'
import { AppError } from '../../src/main/errors'

const profile: ChatProfileSecret = {
  baseUrl: 'https://api.example.com/v1/',
  model: 'test-model',
  apiKey: 'sk-test',
  temperature: 0.7
}

const messages: ChatRequestMessage[] = [
  { role: 'system', content: '你是助手' },
  { role: 'user', content: '你好' }
]

function sseResponse(chunks: string[], status = 200): Response {
  const encoder = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk))
      controller.close()
    }
  })
  return new Response(stream, {
    status,
    headers: { 'content-type': 'text/event-stream' }
  })
}

function delta(content: string): string {
  return `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`
}

describe('ChatService.stream', () => {
  it('拼接增量内容并按 OpenAI 格式发起请求', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = []
    const fetchImpl = (async (url: string, init: RequestInit) => {
      calls.push({ url, init })
      return sseResponse([delta('你'), delta('好'), 'data: [DONE]\n\n'])
    }) as unknown as typeof fetch

    const service = new ChatService({ fetchImpl })
    const received: string[] = []
    const text = await service.stream({
      profile,
      messages,
      signal: new AbortController().signal,
      onDelta: (chunk) => received.push(chunk)
    })

    expect(text).toBe('你好')
    expect(received).toEqual(['你', '好'])
    expect(calls[0].url).toBe('https://api.example.com/v1/chat/completions')
    expect(calls[0].init.method).toBe('POST')
    expect(calls[0].init.headers).toEqual({
      'Content-Type': 'application/json',
      Authorization: 'Bearer sk-test'
    })
    expect(JSON.parse(String(calls[0].init.body))).toEqual({
      model: 'test-model',
      messages,
      stream: true,
      temperature: 0.7
    })
  })

  it('请求体在配置了 maxTokens 时带上 max_tokens', async () => {
    let body: Record<string, unknown> = {}
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      body = JSON.parse(String(init.body))
      return sseResponse(['data: [DONE]\n\n'])
    }) as unknown as typeof fetch

    const service = new ChatService({ fetchImpl })
    await service.stream({
      profile: { ...profile, maxTokens: 256 },
      messages,
      signal: new AbortController().signal,
      onDelta: () => undefined
    })

    expect(body.max_tokens).toBe(256)
  })

  it('HTTP 401 抛出 auth 错误', async () => {
    const fetchImpl = (async () =>
      new Response('unauthorized', { status: 401 })) as unknown as typeof fetch

    const service = new ChatService({ fetchImpl })

    await expect(
      service.stream({
        profile,
        messages,
        signal: new AbortController().signal,
        onDelta: () => undefined
      })
    ).rejects.toMatchObject({ code: 'auth' })
  })

  it('用户中止时抛出 aborted 错误', async () => {
    const fetchImpl = ((_url: string, init: RequestInit) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => {
          const error = new Error('aborted')
          error.name = 'AbortError'
          reject(error)
        })
      })) as unknown as typeof fetch

    const service = new ChatService({ fetchImpl })
    const controller = new AbortController()
    const pending = service.stream({
      profile,
      messages,
      signal: controller.signal,
      onDelta: () => undefined
    })

    controller.abort()

    await expect(pending).rejects.toMatchObject({ code: 'aborted' })
  })

  it('流在没有 [DONE] 的情况下结束视为网络中断', async () => {
    const fetchImpl = (async () =>
      sseResponse([delta('半句话')])) as unknown as typeof fetch

    const service = new ChatService({ fetchImpl })

    await expect(
      service.stream({
        profile,
        messages,
        signal: new AbortController().signal,
        onDelta: () => undefined
      })
    ).rejects.toMatchObject({ code: 'network' })
  })

  it('忽略无法解析的增量数据', async () => {
    const fetchImpl = (async () =>
      sseResponse(['data: not-json\n\n', delta('好'), 'data: [DONE]\n\n'])) as unknown as typeof fetch

    const service = new ChatService({ fetchImpl })
    const text = await service.stream({
      profile,
      messages,
      signal: new AbortController().signal,
      onDelta: () => undefined
    })

    expect(text).toBe('好')
  })
})

describe('ChatService.complete', () => {
  it('解析非流式响应并允许覆盖温度与 max_tokens', async () => {
    const fetchImpl = vi.fn(async (_url: string, init: RequestInit) => {
      expect(JSON.parse(String(init.body))).toMatchObject({
        stream: false,
        temperature: 0.2,
        max_tokens: 600
      })
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: '[{"kind":"detail","content":"喜欢喝美式"}]' } }]
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    }) as unknown as typeof fetch

    const service = new ChatService({ fetchImpl })
    const text = await service.complete({
      profile,
      messages,
      temperature: 0.2,
      maxTokens: 600
    })

    expect(text).toBe('[{"kind":"detail","content":"喜欢喝美式"}]')
  })

  it('非流式响应缺少内容时抛出 server 错误', async () => {
    const fetchImpl = (async () =>
      new Response(JSON.stringify({ choices: [] }), { status: 200 })) as unknown as typeof fetch

    const service = new ChatService({ fetchImpl })

    await expect(
      service.complete({ profile, messages })
    ).rejects.toBeInstanceOf(AppError)
  })
})
```

- [ ] **Step 2: 运行确认失败**

Run: `npx vitest run tests/unit/chat-service.test.ts`

Expected: FAIL，提示找不到 `src/main/chat/service.ts`。

- [ ] **Step 3: 实现 ChatService**

`src/main/chat/service.ts`：

```ts
import type { ChatProfileSecret, ChatRequestMessage } from '../../shared/types'
import { AppError, errorMessage, mapFetchError, mapHttpStatus } from '../errors'
import { SseParser } from './sse'

export interface ChatServiceDeps {
  fetchImpl?: typeof fetch
}

const CONNECT_TIMEOUT_MS = 30_000
const IDLE_TIMEOUT_MS = 60_000

function chatUrl(baseUrl: string): string {
  return `${baseUrl.replace(/\/+$/, '')}/chat/completions`
}

function headers(profile: ChatProfileSecret): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${profile.apiKey}`
  }
}

function parseDelta(raw: string): string {
  try {
    const json = JSON.parse(raw) as {
      choices?: Array<{ delta?: { content?: unknown } }>
    }
    const content = json.choices?.[0]?.delta?.content
    return typeof content === 'string' ? content : ''
  } catch {
    return ''
  }
}

export class ChatService {
  private readonly fetchImpl: typeof fetch

  constructor(deps: ChatServiceDeps = {}) {
    this.fetchImpl = deps.fetchImpl ?? fetch
  }

  async stream(params: {
    profile: ChatProfileSecret
    messages: ChatRequestMessage[]
    signal: AbortSignal
    onDelta: (delta: string) => void
  }): Promise<string> {
    const { profile, messages, signal, onDelta } = params
    const controller = new AbortController()
    const onAbort = (): void => controller.abort()
    if (signal.aborted) controller.abort()
    signal.addEventListener('abort', onAbort, { once: true })

    let connectTimer: ReturnType<typeof setTimeout> | undefined = setTimeout(
      () => controller.abort(),
      CONNECT_TIMEOUT_MS
    )
    let idleTimer: ReturnType<typeof setTimeout> | undefined

    const resetIdle = (): void => {
      if (idleTimer) clearTimeout(idleTimer)
      idleTimer = setTimeout(() => controller.abort(), IDLE_TIMEOUT_MS)
    }

    try {
      const response = await this.fetchImpl(chatUrl(profile.baseUrl), {
        method: 'POST',
        headers: headers(profile),
        body: JSON.stringify({
          model: profile.model,
          messages,
          stream: true,
          temperature: profile.temperature,
          ...(profile.maxTokens ? { max_tokens: profile.maxTokens } : {})
        }),
        signal: controller.signal
      })

      if (connectTimer) {
        clearTimeout(connectTimer)
        connectTimer = undefined
      }
      if (!response.ok) {
        throw new AppError(
          mapHttpStatus(response.status),
          `HTTP ${response.status}`
        )
      }
      if (!response.body) {
        throw new AppError('network', errorMessage('network'))
      }

      resetIdle()
      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let content = ''
      let finished = false

      const parser = new SseParser((data) => {
        if (data === '[DONE]') {
          finished = true
          return
        }
        const piece = parseDelta(data)
        if (!piece) return
        content += piece
        onDelta(piece)
      })

      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        resetIdle()
        parser.push(decoder.decode(value, { stream: true }))
      }
      parser.push(decoder.decode())
      parser.end()

      if (!finished) {
        throw new AppError('network', '连接中断，回答可能不完整')
      }
      return content
    } catch (error) {
      if (signal.aborted) {
        throw new AppError('aborted', errorMessage('aborted'))
      }
      if (controller.signal.aborted) {
        throw new AppError('network', '连接超时，请检查网络或接口地址')
      }
      throw mapFetchError(error)
    } finally {
      if (connectTimer) clearTimeout(connectTimer)
      if (idleTimer) clearTimeout(idleTimer)
      signal.removeEventListener('abort', onAbort)
    }
  }

  async complete(params: {
    profile: ChatProfileSecret
    messages: ChatRequestMessage[]
    signal?: AbortSignal
    temperature?: number
    maxTokens?: number
  }): Promise<string> {
    const { profile, messages, signal, temperature, maxTokens } = params

    try {
      const response = await this.fetchImpl(chatUrl(profile.baseUrl), {
        method: 'POST',
        headers: headers(profile),
        body: JSON.stringify({
          model: profile.model,
          messages,
          stream: false,
          temperature: temperature ?? profile.temperature,
          ...(maxTokens ? { max_tokens: maxTokens } : {})
        }),
        signal
      })

      if (!response.ok) {
        throw new AppError(
          mapHttpStatus(response.status),
          `HTTP ${response.status}`
        )
      }

      const json = (await response.json()) as {
        choices?: Array<{ message?: { content?: unknown } }>
      }
      const content = json.choices?.[0]?.message?.content
      if (typeof content !== 'string') {
        throw new AppError('server', '模型未返回内容')
      }
      return content
    } catch (error) {
      throw mapFetchError(error)
    }
  }
}
```

- [ ] **Step 4: 运行确认通过**

Run: `npx vitest run tests/unit/chat-service.test.ts`

Expected: PASS，8 个用例全部通过。

- [ ] **Step 5: 提交**

```powershell
git add src/main/chat/service.ts tests/unit/chat-service.test.ts
git commit -m "feat: add OpenAI-compatible chat service"
```

---

## Task 7: 上下文组装与裁剪

**Files:**

- Create: `tests/unit/context.test.ts`
- Create: `src/main/chat/context.ts`

- [ ] **Step 1: 写失败测试**

`tests/unit/context.test.ts`：

```ts
import { describe, expect, it } from 'vitest'
import type { ChatMessage } from '../../src/shared/types'
import { buildContextMessages } from '../../src/main/chat/context'

function message(
  id: string,
  role: ChatMessage['role'],
  content: string,
  overrides: Partial<ChatMessage> = {}
): ChatMessage {
  return {
    id,
    role,
    kind: 'text',
    content,
    status: 'done',
    createdAt: 1,
    ...overrides
  }
}

describe('buildContextMessages', () => {
  it('没有任何 system 内容时只返回历史', () => {
    const result = buildContextMessages({
      messages: [message('1', 'user', '你好'), message('2', 'assistant', '在的')]
    })

    expect(result).toEqual([
      { role: 'user', content: '你好' },
      { role: 'assistant', content: '在的' }
    ])
  })

  it('人格、表情包指令与记忆段合并为同一条 system 消息', () => {
    const result = buildContextMessages({
      personaPrompt: '你是一位严谨的编辑。',
      stickerInstruction: '可用表情包：微笑、点头',
      memoryBlock:
        '以下为本会话已积累的记忆，仅供理解上下文，不要主动复述或逐条确认\n- 用户喜欢美式',
      messages: [message('1', 'user', '早')]
    })

    expect(result[0]).toEqual({
      role: 'system',
      content:
        '你是一位严谨的编辑。\n\n可用表情包：微笑、点头\n\n以下为本会话已积累的记忆，仅供理解上下文，不要主动复述或逐条确认\n- 用户喜欢美式'
    })
    expect(result).toHaveLength(2)
  })

  it('记忆段不占用 12,000 历史预算', () => {
    const long = '字'.repeat(2500)
    const messages = [
      message('1', 'user', long),
      message('2', 'user', long),
      message('3', 'user', long)
    ]
    const persona = '字'.repeat(4000)
    const memoryBlock = '字'.repeat(2000)

    const withoutMemory = buildContextMessages({
      personaPrompt: persona,
      messages
    })
    const withMemory = buildContextMessages({
      personaPrompt: persona,
      memoryBlock,
      messages
    })

    expect(withoutMemory.filter((item) => item.role !== 'system')).toHaveLength(3)
    expect(withMemory.filter((item) => item.role !== 'system')).toHaveLength(3)
  })

  it('过滤 error、streaming、图片与空内容消息', () => {
    const result = buildContextMessages({
      messages: [
        message('1', 'user', '保留'),
        message('2', 'assistant', '失败的', { status: 'error' }),
        message('3', 'assistant', '生成中', { status: 'streaming' }),
        message('4', 'user', '', { kind: 'image' }),
        message('5', 'assistant', '   ')
      ]
    })

    expect(result).toEqual([{ role: 'user', content: '保留' }])
  })

  it('表情包消息还原为标记文本', () => {
    const result = buildContextMessages({
      messages: [
        message('1', 'user', '', {
          kind: 'sticker',
          sticker: { id: 's1', name: '微笑', source: 'builtin', file: 's1.png' }
        })
      ]
    })

    expect(result).toEqual([{ role: 'user', content: '[sticker:微笑]' }])
  })

  it('最新消息超预算时仍完整保留', () => {
    const result = buildContextMessages({
      budget: 100,
      messages: [message('1', 'user', '字'.repeat(3000))]
    })

    expect(result).toHaveLength(1)
    expect(result[0].content).toHaveLength(3000)
  })

  it('历史不会以 assistant 消息开头', () => {
    const result = buildContextMessages({
      budget: 100,
      messages: [
        message('1', 'user', '字'.repeat(100)),
        message('2', 'assistant', '字'.repeat(1500)),
        message('3', 'user', '字'.repeat(500))
      ]
    })

    expect(result.map((item) => item.role)).toEqual(['user'])
    expect(result[0].content).toHaveLength(500)
  })
})
```

- [ ] **Step 2: 运行确认失败**

Run: `npx vitest run tests/unit/context.test.ts`

Expected: FAIL，提示找不到 `src/main/chat/context.ts`。

- [ ] **Step 3: 实现上下文组装**

`src/main/chat/context.ts`：

```ts
import type { ChatMessage, ChatRequestMessage } from '../../shared/types'
import { estimateTokens } from '../../shared/tokens'

export const DEFAULT_CONTEXT_BUDGET = 12_000
const MIN_HISTORY_BUDGET = 2_000

export interface ContextInput {
  personaPrompt?: string | null
  stickerInstruction?: string | null
  memoryBlock?: string | null
  messages: ChatMessage[]
  budget?: number
}

function nonEmpty(value: string | null | undefined): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function toRequestMessage(message: ChatMessage): ChatRequestMessage | null {
  if (message.kind === 'image') return null
  if (message.status !== 'done' && message.status !== 'aborted') return null

  if (message.kind === 'sticker') {
    const name = message.sticker?.name
    if (!name) return null
    return { role: message.role, content: `[sticker:${name}]` }
  }

  if (!message.content.trim()) return null
  return { role: message.role, content: message.content }
}

export function buildContextMessages(
  input: ContextInput
): ChatRequestMessage[] {
  const budget = input.budget ?? DEFAULT_CONTEXT_BUDGET
  const instruction = [input.personaPrompt, input.stickerInstruction]
    .filter(nonEmpty)
    .join('\n\n')
  const systemText = [instruction, input.memoryBlock]
    .filter(nonEmpty)
    .join('\n\n')

  const historyBudget = Math.max(
    MIN_HISTORY_BUDGET,
    budget - estimateTokens(instruction)
  )

  const eligible: ChatRequestMessage[] = []
  for (const message of input.messages) {
    const converted = toRequestMessage(message)
    if (converted) eligible.push(converted)
  }

  const selected: ChatRequestMessage[] = []
  let used = 0
  for (let index = eligible.length - 1; index >= 0; index -= 1) {
    const message = eligible[index]
    const cost = estimateTokens(message.content)
    if (selected.length > 0 && used + cost > historyBudget) break
    selected.unshift(message)
    used += cost
  }

  while (selected.length > 0 && selected[0].role === 'assistant') {
    selected.shift()
  }

  return systemText ? [{ role: 'system', content: systemText }, ...selected] : selected
}
```

- [ ] **Step 4: 运行确认通过**

Run: `npx vitest run tests/unit/context.test.ts`

Expected: PASS，7 个用例全部通过。

- [ ] **Step 5: 提交**

```powershell
git add src/main/chat/context.ts tests/unit/context.test.ts
git commit -m "feat: add context builder with history trimming"
```

---

## Task 8: media 协议路径校验

**Files:**

- Create: `tests/unit/media.test.ts`
- Create: `src/main/media.ts`

- [ ] **Step 1: 写失败测试**

`tests/unit/media.test.ts`：

```ts
import { describe, expect, it } from 'vitest'
import { join, resolve } from 'node:path'
import { resolveMediaPath } from '../../src/main/media'

const dataDir = resolve('C:/data/ai-chat')
const roots = {
  images: join(dataDir, 'images'),
  stickers: join(dataDir, 'stickers')
}

describe('resolveMediaPath', () => {
  it('解析 images 下的图片', () => {
    expect(resolveMediaPath('media://images/conv-1/a.png', roots)).toBe(
      join(roots.images, 'conv-1', 'a.png')
    )
  })

  it('解析 stickers 下的文件', () => {
    expect(resolveMediaPath('media://stickers/s1.png', roots)).toBe(
      join(roots.stickers, 's1.png')
    )
  })

  it('拒绝未知 host', () => {
    expect(resolveMediaPath('media://config/config.json', roots)).toBeNull()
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

- [ ] **Step 2: 运行确认失败**

Run: `npx vitest run tests/unit/media.test.ts`

Expected: FAIL，提示找不到 `src/main/media.ts`。

- [ ] **Step 3: 实现路径解析**

`src/main/media.ts`：

```ts
import { resolve, sep } from 'node:path'

export interface MediaRoots {
  images: string
  stickers: string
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

  const root =
    url.hostname === 'images'
      ? roots.images
      : url.hostname === 'stickers'
        ? roots.stickers
        : null
  if (!root) return null

  let pathname: string
  try {
    pathname = decodeURIComponent(url.pathname)
  } catch {
    return null
  }

  if (!pathname.startsWith('/') || pathname.includes('\\') || pathname.includes('\0')) {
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

  const base = resolve(root)
  const target = resolve(base, ...segments)
  if (!target.startsWith(base + sep)) return null
  return target
}
```

- [ ] **Step 4: 运行确认通过**

Run: `npx vitest run tests/unit/media.test.ts`

Expected: PASS，8 个用例全部通过。

- [ ] **Step 5: 提交**

```powershell
git add src/main/media.ts tests/unit/media.test.ts
git commit -m "feat: add media protocol path resolution"
```

---

## Task 9: 主进程装配、IPC 与预加载桥

**Files:**

- Create: `tests/unit/title.test.ts`
- Create: `src/main/chat/title.ts`
- Create: `src/main/ipc.ts`
- Modify: `src/main/index.ts`（整体替换）
- Modify: `src/preload/index.ts`（整体替换）
- Create: `src/renderer/src/global.d.ts`

- [ ] **Step 1: 写失败测试**

`tests/unit/title.test.ts`：

```ts
import { describe, expect, it } from 'vitest'
import { deriveTitle } from '../../src/main/chat/title'

describe('deriveTitle', () => {
  it('压缩换行与连续空白', () => {
    expect(
      deriveTitle({ kind: 'text', content: '  你好\n\n世界   呀  ' })
    ).toBe('你好 世界 呀')
  })

  it('只取前 30 个字符', () => {
    const title = deriveTitle({ kind: 'text', content: '字'.repeat(50) })

    expect(title).toHaveLength(30)
    expect(title).toBe('字'.repeat(30))
  })

  it('表情包使用名称作为标题', () => {
    expect(
      deriveTitle({ kind: 'sticker', content: '', stickerName: '微笑' })
    ).toBe('表情包：微笑')
  })

  it('表情包缺少名称时使用占位名', () => {
    expect(deriveTitle({ kind: 'sticker', content: '' })).toBe('表情包：未命名')
  })

  it('空内容回退到默认标题', () => {
    expect(deriveTitle({ kind: 'text', content: ' \n\t ' })).toBe('新对话')
  })
})
```

- [ ] **Step 2: 运行确认失败**

Run: `npx vitest run tests/unit/title.test.ts`

Expected: FAIL，提示找不到 `src/main/chat/title.ts`。

- [ ] **Step 3: 实现标题生成、IPC 与主进程装配**

`src/main/chat/title.ts`：

```ts
import type { MessageKind } from '../../shared/types'

export const DEFAULT_CONVERSATION_TITLE = '新对话'

export function deriveTitle(input: {
  kind: MessageKind
  content: string
  stickerName?: string
}): string {
  if (input.kind === 'sticker') {
    return `表情包：${input.stickerName?.trim() || '未命名'}`
  }

  const normalized = input.content.replace(/\s+/g, ' ').trim()
  if (!normalized) return DEFAULT_CONVERSATION_TITLE
  return Array.from(normalized).slice(0, 30).join('')
}
```

`src/main/ipc.ts`：

```ts
import { ipcMain, type BrowserWindow } from 'electron'
import { randomUUID } from 'node:crypto'
import type {
  ChatMessage,
  ChatProfileSecret,
  ChatRequestMessage,
  Conversation,
  ModelProfileInput
} from '../shared/types'
import { buildContextMessages } from './chat/context'
import { ChatService } from './chat/service'
import { DEFAULT_CONVERSATION_TITLE, deriveTitle } from './chat/title'
import { AppError, mapFetchError } from './errors'
import type { ConfigStore } from './storage/config'
import type { ConversationRepo } from './storage/conversations'

export interface IpcDeps {
  configStore: ConfigStore
  repo: ConversationRepo
  chatService: ChatService
  getWindow: () => BrowserWindow | null
  onTurnComplete?: (conversationId: string) => void
}

interface ChatSendInput {
  conversationId: string
  userMessageId: string
  assistantMessageId: string
  content: string
}

interface ActiveTask {
  conversationId: string
  controller: AbortController
}

export function registerIpc(deps: IpcDeps): void {
  const { configStore, repo, chatService, getWindow, onTurnComplete } = deps
  let activeTask: ActiveTask | null = null

  const send = (channel: string, payload: unknown): void => {
    getWindow()?.webContents.send(channel, payload)
  }

  async function persistMessage(
    conversationId: string,
    messageId: string,
    patch: Partial<ChatMessage>
  ): Promise<void> {
    try {
      await repo.mutate(conversationId, (draft) => {
        const message = draft.messages.find((item) => item.id === messageId)
        if (message) Object.assign(message, patch)
      })
    } catch {
      // 会话可能已被删除，落盘失败不影响事件收尾
    }
  }

  async function runStream(params: {
    conversationId: string
    messageId: string
    profile: ChatProfileSecret
    messages: ChatRequestMessage[]
    controller: AbortController
  }): Promise<void> {
    const { conversationId, messageId, profile, messages, controller } = params
    let content = ''

    try {
      content = await chatService.stream({
        profile,
        messages,
        signal: controller.signal,
        onDelta: (delta) => {
          content += delta
          send('chat:delta', { conversationId, messageId, delta })
        }
      })

      await persistMessage(conversationId, messageId, {
        content,
        status: 'done',
        error: undefined
      })
      send('chat:done', { conversationId, messageId, content })
      onTurnComplete?.(conversationId)
    } catch (error) {
      const appError = mapFetchError(error)
      const status = appError.code === 'aborted' ? 'aborted' : 'error'
      await persistMessage(conversationId, messageId, {
        content,
        status,
        error:
          status === 'error'
            ? { code: appError.code, message: appError.message }
            : undefined
      })
      send('chat:error', {
        conversationId,
        messageId,
        code: appError.code,
        message: appError.message,
        content
      })
    } finally {
      if (activeTask?.controller === controller) activeTask = null
    }
  }

  ipcMain.handle('config:get', () => ({
    config: configStore.getView(),
    activeProfile: configStore.getActiveProfileView(),
    builtinPersonas: []
  }))

  ipcMain.handle(
    'config:saveProfile',
    (_event, profile: ModelProfileInput) => configStore.saveProfile(profile)
  )

  ipcMain.handle('config:deleteProfile', async (_event, { id }: { id: string }) => {
    await configStore.deleteProfile(id)
    return { ok: true }
  })

  ipcMain.handle(
    'config:setActiveProfile',
    async (_event, { id }: { id: string }) => {
      await configStore.setActiveProfile(id)
      return { ok: true }
    }
  )

  ipcMain.handle(
    'config:setSidebarCollapsed',
    async (_event, { collapsed }: { collapsed: boolean }) => {
      await configStore.setSidebarCollapsed(collapsed)
      return { ok: true }
    }
  )

  ipcMain.handle(
    'config:testConnection',
    async (_event, input: ModelProfileInput) => {
      const stored = input.id ? configStore.getProfileSecret(input.id) : null
      const apiKey = input.apiKey?.trim() || stored?.apiKey || ''
      if (!apiKey) return { ok: false, message: '请填写 API Key' }

      try {
        const response = await fetch(
          `${input.baseUrl.replace(/\/+$/, '')}/models`,
          {
            headers: { Authorization: `Bearer ${apiKey}` },
            signal: AbortSignal.timeout(15_000)
          }
        )
        if (!response.ok) {
          return { ok: false, message: `连接失败（HTTP ${response.status}）` }
        }
        return { ok: true, message: '连接成功' }
      } catch (error) {
        return { ok: false, message: mapFetchError(error).message }
      }
    }
  )

  ipcMain.handle('conversation:list', () => repo.list())

  ipcMain.handle(
    'conversation:get',
    (_event, { id }: { id: string }) => repo.get(id)
  )

  ipcMain.handle(
    'conversation:create',
    (_event, { profileId, personaId }: { profileId: string; personaId?: string | null }) =>
      repo.create(profileId, personaId ?? null)
  )

  ipcMain.handle(
    'conversation:rename',
    (_event, { id, title }: { id: string; title: string }) =>
      repo.rename(id, title)
  )

  ipcMain.handle('conversation:delete', async (_event, { id }: { id: string }) => {
    if (activeTask?.conversationId === id) activeTask.controller.abort()
    await repo.delete(id)
    return { ok: true }
  })

  ipcMain.handle(
    'conversation:setProfile',
    async (_event, { id, profileId }: { id: string; profileId: string }) => {
      await repo.setProfile(id, profileId)
      return { ok: true }
    }
  )

  ipcMain.handle('chat:abort', async (_event, { conversationId }: { conversationId: string }) => {
    if (activeTask?.conversationId === conversationId) {
      activeTask.controller.abort()
    }
    return { ok: true }
  })

  ipcMain.handle('chat:send', async (_event, input: ChatSendInput) => {
    if (activeTask) {
      throw new AppError('server', '请先停止当前生成')
    }

    const conversation = await repo.get(input.conversationId)
    const profile = configStore.getProfileSecret(conversation.profileId)
    if (!profile) {
      throw new AppError('not_found', '所用模型已删除，请到设置中重新选择')
    }

    const updated = await repo.mutate(input.conversationId, (draft) => {
      applyUserMessage(draft, input)
      draft.messages.push({
        id: input.assistantMessageId,
        role: 'assistant',
        kind: 'text',
        content: '',
        personaId: draft.personaId,
        status: 'streaming',
        createdAt: Date.now()
      })
      if (draft.title === DEFAULT_CONVERSATION_TITLE) {
        draft.title = deriveTitle({ kind: 'text', content: input.content })
      }
    })

    const controller = new AbortController()
    activeTask = { conversationId: input.conversationId, controller }

    const messages = buildContextMessages({ messages: updated.messages })

    void runStream({
      conversationId: input.conversationId,
      messageId: input.assistantMessageId,
      profile,
      messages,
      controller
    })

    return { ok: true }
  })
}

function applyUserMessage(
  conversation: Conversation,
  input: ChatSendInput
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
    kind: 'text',
    content: input.content,
    personaId: conversation.personaId,
    status: 'done',
    createdAt: Date.now()
  })
}

export function createMessageId(): string {
  return randomUUID()
}
```

`src/preload/index.ts`（整体替换）：

```ts
import { contextBridge, ipcRenderer } from 'electron'
import type { AppApi } from '../shared/types'

function subscribe<T>(channel: string, callback: (payload: T) => void): () => void {
  const listener = (_event: unknown, payload: T): void => callback(payload)
  ipcRenderer.on(channel, listener)
  return () => {
    ipcRenderer.removeListener(channel, listener)
  }
}

const api: AppApi = {
  getConfig: () => ipcRenderer.invoke('config:get'),
  saveProfile: (profile) => ipcRenderer.invoke('config:saveProfile', profile),
  deleteProfile: (id) => ipcRenderer.invoke('config:deleteProfile', { id }),
  setActiveProfile: (id) => ipcRenderer.invoke('config:setActiveProfile', { id }),
  testConnection: (profile) =>
    ipcRenderer.invoke('config:testConnection', profile),
  setSidebarCollapsed: (collapsed) =>
    ipcRenderer.invoke('config:setSidebarCollapsed', { collapsed }),
  listConversations: () => ipcRenderer.invoke('conversation:list'),
  getConversation: (id) => ipcRenderer.invoke('conversation:get', { id }),
  createConversation: (profileId, personaId) =>
    ipcRenderer.invoke('conversation:create', { profileId, personaId }),
  renameConversation: (id, title) =>
    ipcRenderer.invoke('conversation:rename', { id, title }),
  deleteConversation: (id) => ipcRenderer.invoke('conversation:delete', { id }),
  setConversationProfile: (id, profileId) =>
    ipcRenderer.invoke('conversation:setProfile', { id, profileId }),
  sendChat: (input) => ipcRenderer.invoke('chat:send', input),
  abortChat: (conversationId) =>
    ipcRenderer.invoke('chat:abort', { conversationId }),
  onChatDelta: (callback) => subscribe('chat:delta', callback),
  onChatDone: (callback) => subscribe('chat:done', callback),
  onChatError: (callback) => subscribe('chat:error', callback)
}

contextBridge.exposeInMainWorld('api', api)
```

`src/renderer/src/global.d.ts`：

```ts
import type { AppApi } from '../../shared/types'

declare global {
  interface Window {
    api: AppApi
  }
}

export {}
```

`src/main/index.ts`（整体替换）：

```ts
import { app, BrowserWindow, protocol, net, session, shell } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { ChatService } from './chat/service'
import { registerIpc } from './ipc'
import { resolveMediaPath } from './media'
import { cleanupStaleTmp, ensureDir } from './storage/fs'
import { ConfigStore } from './storage/config'
import { ConversationRepo } from './storage/conversations'

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'media',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true
    }
  }
])

let mainWindow: BrowserWindow | null = null

const gotLock = app.requestSingleInstanceLock()

if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  })

  app.whenReady().then(bootstrap).catch((error) => {
    console.error(error)
    app.quit()
  })
}

async function bootstrap(): Promise<void> {
  app.setName('AI Chat')

  const dataDir = process.env.AI_CHAT_DATA_DIR ?? app.getPath('userData')
  const imagesDir = join(dataDir, 'images')
  const stickersDir = join(dataDir, 'stickers')

  await ensureDir(dataDir)
  await cleanupStaleTmp(dataDir, 24 * 60 * 60 * 1000)

  const configStore = new ConfigStore(dataDir, {
    isEncryptionAvailable: () => require('electron').safeStorage.isEncryptionAvailable(),
    encryptString: (text) => require('electron').safeStorage.encryptString(text),
    decryptString: (buffer) => require('electron').safeStorage.decryptString(buffer)
  })
  await configStore.load()

  const repo = new ConversationRepo(dataDir)
  await repo.init()

  protocol.handle('media', async (request) => {
    const filePath = resolveMediaPath(request.url, {
      images: imagesDir,
      stickers: stickersDir
    })
    if (!filePath) return new Response('Not found', { status: 404 })
    try {
      return await net.fetch(pathToFileURL(filePath).toString())
    } catch {
      return new Response('Not found', { status: 404 })
    }
  })

  if (!process.env.ELECTRON_RENDERER_URL) {
    session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
      callback({
        responseHeaders: {
          ...details.responseHeaders,
          'Content-Security-Policy': [
            "default-src 'self'; connect-src 'none'; img-src 'self' data: https: media:; style-src 'self' 'unsafe-inline'; script-src 'self'"
          ]
        }
      })
    })
  }

  registerIpc({
    configStore,
    repo,
    chatService: new ChatService(),
    getWindow: () => mainWindow
  })

  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1100,
    height: 760,
    minWidth: 900,
    minHeight: 600,
    show: false,
    backgroundColor: '#F7F3EC',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  mainWindow.on('ready-to-show', () => mainWindow?.show())
  mainWindow.on('closed', () => {
    mainWindow = null
  })

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('http://')) {
      void shell.openExternal(url)
    }
    return { action: 'deny' }
  })

  const devUrl = process.env.ELECTRON_RENDERER_URL
  if (devUrl) {
    void mainWindow.loadURL(devUrl)
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
```

- [ ] **Step 4: 运行确认通过**

Run: `npx vitest run tests/unit/title.test.ts`

Expected: PASS，5 个用例全部通过。

Run: `npm run typecheck`

Expected: 无类型错误。若 `require('electron')` 触发 ESLint 或类型告警，改为在文件顶部 `import { safeStorage } from 'electron'`，再把它传给 `ConfigStore`：

```ts
import { app, BrowserWindow, net, protocol, safeStorage, session, shell } from 'electron'
```

- [ ] **Step 5: 提交**

```powershell
git add src/main/index.ts src/main/ipc.ts src/main/chat/title.ts src/preload/index.ts src/renderer/src/global.d.ts tests/unit/title.test.ts
git commit -m "feat: wire IPC, preload bridge and main process"
```

---

## Task 10: 渲染层状态与布局骨架

**Files:**

- Create: `src/renderer/src/lib/id.ts`
- Create: `src/renderer/src/stores/chatStore.ts`
- Create: `src/renderer/src/components/Sidebar.tsx`
- Create: `src/renderer/src/components/ChatHeader.tsx`
- Create: `src/renderer/src/components/EmptyState.tsx`
- Modify: `src/renderer/src/App.tsx`（整体替换）
- Modify: `vitest.config.ts`（补别名）
- Modify: `tsconfig.web.json`（把组件测试纳入类型检查）
- Create: `tests/component/sidebar.test.tsx`
- Create: `tests/component/chat-header.test.tsx`

**说明：** 本任务的 App 中，消息区与输入区先放占位内容，分别在 Task 11、Task 12 替换；设置弹窗先放占位浮层，Task 13 替换为 `SettingsDialog`。

- [ ] **Step 1: 写失败测试**

`tests/component/sidebar.test.tsx`：

```tsx
// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import Sidebar from '@renderer/components/Sidebar'
import type { ConversationSummary } from '@shared/types'

const conversations: ConversationSummary[] = [
  { id: 'c1', title: '写周报', updatedAt: 2, profileId: 'p1', personaId: null },
  { id: 'c2', title: '解释代码', updatedAt: 1, profileId: 'p1', personaId: null }
]

function setup(overrides: Partial<React.ComponentProps<typeof Sidebar>> = {}) {
  const props = {
    collapsed: false,
    conversations,
    currentId: 'c1',
    onCreate: vi.fn(),
    onSelect: vi.fn(),
    onRename: vi.fn(),
    onDelete: vi.fn(),
    onOpenSettings: vi.fn(),
    ...overrides
  }
  render(<Sidebar {...props} />)
  return props
}

describe('Sidebar', () => {
  it('渲染会话标题与选中态', () => {
    setup()

    expect(screen.getByText('写周报')).not.toBeNull()
    expect(screen.getByText('解释代码')).not.toBeNull()
    expect(
      screen.getByText('写周报').closest('button')?.getAttribute('aria-current')
    ).toBe('page')
  })

  it('收起时只显示首字', () => {
    setup({ collapsed: true })

    expect(screen.queryByText('写周报')).toBeNull()
    expect(screen.getByText('写')).not.toBeNull()
  })

  it('点击会话触发 onSelect', async () => {
    const user = userEvent.setup()
    const props = setup()

    await user.click(screen.getByText('解释代码'))

    expect(props.onSelect).toHaveBeenCalledWith('c2')
  })

  it('点击新建对话触发 onCreate', async () => {
    const user = userEvent.setup()
    const props = setup()

    await user.click(screen.getByLabelText('新建对话'))

    expect(props.onCreate).toHaveBeenCalledTimes(1)
  })

  it('通过更多菜单重命名会话', async () => {
    const user = userEvent.setup()
    const props = setup()

    await user.click(screen.getByLabelText('会话操作：写周报'))
    await user.click(screen.getByText('重命名'))
    const input = screen.getByLabelText('重命名会话')
    await user.clear(input)
    await user.type(input, '新标题{Enter}')

    expect(props.onRename).toHaveBeenCalledWith('c1', '新标题')
  })

  it('删除会话需确认', async () => {
    const user = userEvent.setup()
    const props = setup()
    const confirm = vi.spyOn(window, 'confirm')

    confirm.mockReturnValue(false)
    await user.click(screen.getByLabelText('会话操作：写周报'))
    await user.click(screen.getByText('删除'))
    expect(props.onDelete).not.toHaveBeenCalled()

    confirm.mockReturnValue(true)
    await user.click(screen.getByLabelText('会话操作：写周报'))
    await user.click(screen.getByText('删除'))
    expect(props.onDelete).toHaveBeenCalledWith('c1')

    confirm.mockRestore()
  })

  it('点击设置触发 onOpenSettings', async () => {
    const user = userEvent.setup()
    const props = setup()

    await user.click(screen.getByLabelText('打开设置'))

    expect(props.onOpenSettings).toHaveBeenCalledTimes(1)
  })
})
```

`tests/component/chat-header.test.tsx`：

```tsx
// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import ChatHeader from '@renderer/components/ChatHeader'
import type { ModelProfileView } from '@shared/types'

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
    temperature: 0.7
  }
]

function setup(overrides: Partial<React.ComponentProps<typeof ChatHeader>> = {}) {
  const props = {
    collapsed: false,
    title: '写周报',
    profiles,
    activeProfileId: 'p1',
    onToggleSidebar: vi.fn(),
    onChangeProfile: vi.fn(),
    onOpenSettings: vi.fn(),
    ...overrides
  }
  render(<ChatHeader {...props} />)
  return props
}

describe('ChatHeader', () => {
  it('显示标题与当前模型', () => {
    setup()

    expect(screen.getByText('写周报')).not.toBeNull()
    const select = screen.getByLabelText('选择模型') as HTMLSelectElement
    expect(select.value).toBe('p1')
  })

  it('切换模型触发 onChangeProfile', async () => {
    const user = userEvent.setup()
    const props = setup()

    await user.selectOptions(screen.getByLabelText('选择模型'), 'p2')

    expect(props.onChangeProfile).toHaveBeenCalledWith('p2')
  })

  it('无模型配置时显示添加入口', async () => {
    const user = userEvent.setup()
    const props = setup({ profiles: [], activeProfileId: null })

    expect(screen.queryByLabelText('选择模型')).toBeNull()
    await user.click(screen.getByText('添加模型'))

    expect(props.onOpenSettings).toHaveBeenCalledTimes(1)
  })

  it('侧栏切换按钮文案随状态变化', async () => {
    const user = userEvent.setup()
    const props = setup()

    await user.click(screen.getByLabelText('收起侧栏'))
    expect(props.onToggleSidebar).toHaveBeenCalledTimes(1)
  })
})
```

- [ ] **Step 2: 运行确认失败**

Run: `npx vitest run tests/component/sidebar.test.tsx tests/component/chat-header.test.tsx`

Expected: FAIL，提示无法解析 `@renderer/components/Sidebar`。

- [ ] **Step 3: 配置别名并实现状态与布局**

`vitest.config.ts`（整体替换）：

```ts
import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@shared': resolve(__dirname, 'src/shared'),
      '@renderer': resolve(__dirname, 'src/renderer/src')
    }
  },
  test: {
    environment: 'node',
    setupFiles: ['./tests/setup.ts'],
    include: ['tests/unit/**/*.test.ts', 'tests/component/**/*.test.tsx']
  }
})
```

`tsconfig.web.json` 的 `include` 改为：

```json
  "include": [
    "src/renderer/src/**/*.ts",
    "src/renderer/src/**/*.tsx",
    "src/shared/**/*.ts",
    "tests/component/**/*.ts",
    "tests/component/**/*.tsx"
  ]
```

`src/renderer/src/lib/id.ts`：

```ts
export function newId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}
```

`src/renderer/src/stores/chatStore.ts`：

```ts
import { create } from 'zustand'
import type {
  AppConfigView,
  ChatMessage,
  Conversation,
  ConversationSummary,
  ModelProfileView,
  Persona
} from '@shared/types'
import { newId } from '../lib/id'

interface StreamState {
  messageId: string
  content: string
}

export interface ChatState {
  initialized: boolean
  config: AppConfigView | null
  activeProfile: ModelProfileView | null
  builtinPersonas: Persona[]
  conversations: ConversationSummary[]
  current: Conversation | null
  streams: Record<string, StreamState>
  sidebarCollapsed: boolean
  settingsOpen: boolean
  draft: string
  error: string | null
  init: () => Promise<void>
  reloadConfig: () => Promise<void>
  reloadConversations: () => Promise<void>
  createConversation: () => Promise<void>
  selectConversation: (id: string) => Promise<void>
  renameConversation: (id: string, title: string) => Promise<void>
  deleteConversation: (id: string) => Promise<void>
  toggleSidebar: () => Promise<void>
  setProfile: (profileId: string) => Promise<void>
  setDraft: (draft: string) => void
  openSettings: () => void
  closeSettings: () => void
  sendMessage: (content: string) => Promise<void>
  stopGenerating: () => Promise<void>
}

const IPC_PREFIX = /^Error invoking remote method '[^']+': (?:Error: )?/

function errorText(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error)
  return raw.replace(IPC_PREFIX, '')
}

function patchMessage(
  conversation: Conversation,
  messageId: string,
  updater: (message: ChatMessage) => ChatMessage
): Conversation {
  return {
    ...conversation,
    messages: conversation.messages.map((message) =>
      message.id === messageId ? updater(message) : message
    )
  }
}

export const useChatStore = create<ChatState>((set, get) => ({
  initialized: false,
  config: null,
  activeProfile: null,
  builtinPersonas: [],
  conversations: [],
  current: null,
  streams: {},
  sidebarCollapsed: false,
  settingsOpen: false,
  draft: '',
  error: null,

  init: async () => {
    if (get().initialized) return
    set({ initialized: true })

    window.api.onChatDelta(({ conversationId, messageId, delta }) => {
      set((state) => {
        const stream = state.streams[conversationId]
        const content =
          stream && stream.messageId === messageId
            ? stream.content + delta
            : delta

        return {
          streams: {
            ...state.streams,
            [conversationId]: { messageId, content }
          },
          current:
            state.current?.id === conversationId
              ? patchMessage(state.current, messageId, (message) => ({
                  ...message,
                  content
                }))
              : state.current
        }
      })
    })

    window.api.onChatDone(({ conversationId, messageId, content }) => {
      set((state) => {
        const streams = { ...state.streams }
        delete streams[conversationId]

        return {
          streams,
          current:
            state.current?.id === conversationId
              ? patchMessage(state.current, messageId, (message) => ({
                  ...message,
                  content,
                  status: 'done',
                  error: undefined
                }))
              : state.current
        }
      })
      void get().reloadConversations()
    })

    window.api.onChatError(({ conversationId, messageId, code, message, content }) => {
      const aborted = code === 'aborted'

      set((state) => {
        const streams = { ...state.streams }
        delete streams[conversationId]

        return {
          streams,
          error: aborted ? null : message,
          current:
            state.current?.id === conversationId
              ? patchMessage(state.current, messageId, (item) => ({
                  ...item,
                  content,
                  status: aborted ? 'aborted' : 'error',
                  error: aborted ? undefined : { code, message }
                }))
              : state.current
        }
      })
    })

    await get().reloadConfig()
    await get().reloadConversations()

    const first = get().conversations[0]
    if (first) await get().selectConversation(first.id)
  },

  reloadConfig: async () => {
    const { config, activeProfile, builtinPersonas } = await window.api.getConfig()

    set((state) => ({
      config,
      activeProfile,
      builtinPersonas,
      sidebarCollapsed: config.sidebarCollapsed,
      settingsOpen: state.settingsOpen || config.profiles.length === 0
    }))
  },

  reloadConversations: async () => {
    const conversations = await window.api.listConversations()
    set({ conversations })
  },

  createConversation: async () => {
    const profile = get().activeProfile
    if (!profile) {
      set({ settingsOpen: true })
      return
    }

    const conversation = await window.api.createConversation(profile.id, null)

    set((state) => ({
      conversations: [
        {
          id: conversation.id,
          title: conversation.title,
          updatedAt: conversation.updatedAt,
          profileId: conversation.profileId,
          personaId: conversation.personaId
        },
        ...state.conversations
      ],
      current: conversation,
      error: null
    }))
  },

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
      error: null
    })
  },

  renameConversation: async (id, title) => {
    const trimmed = title.trim()
    if (!trimmed) return

    const summary = await window.api.renameConversation(id, trimmed)

    set((state) => ({
      conversations: state.conversations.map((item) =>
        item.id === id ? summary : item
      ),
      current:
        state.current?.id === id
          ? { ...state.current, title: summary.title }
          : state.current
    }))
  },

  deleteConversation: async (id) => {
    await window.api.deleteConversation(id)

    set((state) => {
      const streams = { ...state.streams }
      delete streams[id]

      return {
        conversations: state.conversations.filter((item) => item.id !== id),
        streams,
        current: state.current?.id === id ? null : state.current
      }
    })

    const next = get().conversations[0]
    if (!get().current && next) await get().selectConversation(next.id)
  },

  toggleSidebar: async () => {
    const collapsed = !get().sidebarCollapsed
    set({ sidebarCollapsed: collapsed })

    try {
      await window.api.setSidebarCollapsed(collapsed)
    } catch {
      // 持久化失败不影响本次交互
    }
  },

  setProfile: async (profileId) => {
    const current = get().current
    if (!current || current.profileId === profileId) return

    await window.api.setConversationProfile(current.id, profileId)

    set((state) => ({
      current: state.current ? { ...state.current, profileId } : null,
      conversations: state.conversations.map((item) =>
        item.id === current.id ? { ...item, profileId } : item
      )
    }))
  },

  setDraft: (draft) => set({ draft }),
  openSettings: () => set({ settingsOpen: true }),
  closeSettings: () => set({ settingsOpen: false }),

  sendMessage: async (content) => {
    const text = content.trim()
    const { current, activeProfile, streams } = get()
    if (!text || !current) return
    if (!activeProfile) {
      set({ settingsOpen: true })
      return
    }
    if (streams[current.id]) return

    const userMessageId = newId()
    const assistantMessageId = newId()
    const createdAt = Date.now()

    set((state) => {
      if (state.current?.id !== current.id) return state

      return {
        draft: '',
        error: null,
        current: {
          ...state.current,
          messages: [
            ...state.current.messages,
            {
              id: userMessageId,
              role: 'user',
              kind: 'text',
              content: text,
              personaId: state.current.personaId,
              status: 'done',
              createdAt
            },
            {
              id: assistantMessageId,
              role: 'assistant',
              kind: 'text',
              content: '',
              personaId: state.current.personaId,
              status: 'streaming',
              createdAt
            }
          ]
        },
        streams: {
          ...state.streams,
          [current.id]: { messageId: assistantMessageId, content: '' }
        }
      }
    })

    try {
      await window.api.sendChat({
        conversationId: current.id,
        userMessageId,
        assistantMessageId,
        content: text
      })
      await get().reloadConversations()
    } catch (error) {
      const message = errorText(error)

      set((state) => {
        const streams = { ...state.streams }
        delete streams[current.id]

        return {
          streams,
          error: message,
          current:
            state.current?.id === current.id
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

  stopGenerating: async () => {
    const current = get().current
    if (!current || !get().streams[current.id]) return
    await window.api.abortChat(current.id)
  }
}))
```

`src/renderer/src/components/Sidebar.tsx`：

```tsx
import { useEffect, useRef, useState } from 'react'
import type { ConversationSummary } from '@shared/types'

export interface SidebarProps {
  collapsed: boolean
  conversations: ConversationSummary[]
  currentId: string | null
  onCreate: () => void
  onSelect: (id: string) => void
  onRename: (id: string, title: string) => void
  onDelete: (id: string) => void
  onOpenSettings: () => void
}

export default function Sidebar({
  collapsed,
  conversations,
  currentId,
  onCreate,
  onSelect,
  onRename,
  onDelete,
  onOpenSettings
}: SidebarProps): JSX.Element {
  const [menuId, setMenuId] = useState<string | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (editingId) inputRef.current?.focus()
  }, [editingId])

  function startRename(conversation: ConversationSummary): void {
    setMenuId(null)
    setEditingId(conversation.id)
    setDraft(conversation.title)
  }

  function commitRename(id: string): void {
    const title = draft.trim()
    setEditingId(null)
    if (title) onRename(id, title)
  }

  function handleDelete(conversation: ConversationSummary): void {
    setMenuId(null)
    if (window.confirm(`删除会话「${conversation.title}」？此操作不可恢复。`)) {
      onDelete(conversation.id)
    }
  }

  return (
    <aside
      aria-label="会话列表"
      className="flex shrink-0 flex-col border-r border-line bg-sidebar transition-[width] duration-150"
      style={{ width: collapsed ? 64 : 264 }}
    >
      <div className="flex h-12 items-center px-3">
        <button
          type="button"
          aria-label="新建对话"
          title="新建对话"
          onClick={onCreate}
          className="flex h-9 w-full items-center justify-center gap-2 rounded-md border border-line-strong bg-elevated text-sm text-ink-secondary hover:text-ink"
        >
          <span aria-hidden="true">＋</span>
          {!collapsed && <span>新建对话</span>}
        </button>
      </div>

      <nav className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        <ul className="space-y-1">
          {conversations.map((conversation) => {
            const selected = conversation.id === currentId

            return (
              <li key={conversation.id} className="relative">
                {editingId === conversation.id ? (
                  <input
                    ref={inputRef}
                    aria-label="重命名会话"
                    value={draft}
                    onChange={(event) => setDraft(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') commitRename(conversation.id)
                      if (event.key === 'Escape') setEditingId(null)
                    }}
                    className="w-full rounded-md border border-line-strong bg-elevated px-2 py-1.5 text-sm outline-none focus:border-accent"
                  />
                ) : (
                  <div className="flex items-center">
                    <button
                      type="button"
                      onClick={() => onSelect(conversation.id)}
                      aria-current={selected ? 'page' : undefined}
                      title={conversation.title}
                      className={`flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm ${
                        selected
                          ? 'bg-accent-soft text-ink'
                          : 'text-ink-secondary hover:bg-accent-soft/60'
                      } ${collapsed ? 'justify-center' : ''}`}
                    >
                      <span
                        aria-hidden="true"
                        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-elevated text-xs text-ink-secondary"
                      >
                        {Array.from(conversation.title)[0] ?? '新'}
                      </span>
                      {!collapsed && <span className="truncate">{conversation.title}</span>}
                    </button>

                    {!collapsed && (
                      <button
                        type="button"
                        aria-label={`会话操作：${conversation.title}`}
                        onClick={() =>
                          setMenuId(menuId === conversation.id ? null : conversation.id)
                        }
                        className="ml-1 rounded px-1 text-ink-tertiary hover:text-ink"
                      >
                        <span aria-hidden="true">⋯</span>
                      </button>
                    )}
                  </div>
                )}

                {!collapsed && menuId === conversation.id && (
                  <div className="absolute right-0 top-full z-10 mt-1 w-28 rounded-md border border-line bg-elevated py-1 shadow-sm">
                    <button
                      type="button"
                      onClick={() => startRename(conversation)}
                      className="block w-full px-3 py-1.5 text-left text-sm hover:bg-accent-soft"
                    >
                      重命名
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(conversation)}
                      className="block w-full px-3 py-1.5 text-left text-sm text-danger hover:bg-accent-soft"
                    >
                      删除
                    </button>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      </nav>

      <div className="border-t border-line p-2">
        <button
          type="button"
          aria-label="打开设置"
          title="设置"
          onClick={onOpenSettings}
          className="flex h-9 w-full items-center justify-center gap-2 rounded-md text-sm text-ink-secondary hover:bg-accent-soft/60 hover:text-ink"
        >
          <span aria-hidden="true">⚙</span>
          {!collapsed && <span>设置</span>}
        </button>
      </div>
    </aside>
  )
}
```

`src/renderer/src/components/ChatHeader.tsx`：

```tsx
import type { ModelProfileView } from '@shared/types'

export interface ChatHeaderProps {
  collapsed: boolean
  title: string
  profiles: ModelProfileView[]
  activeProfileId: string | null
  onToggleSidebar: () => void
  onChangeProfile: (id: string) => void
  onOpenSettings: () => void
}

export default function ChatHeader({
  collapsed,
  title,
  profiles,
  activeProfileId,
  onToggleSidebar,
  onChangeProfile,
  onOpenSettings
}: ChatHeaderProps): JSX.Element {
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
          className="max-w-[220px] rounded-md border border-line-strong bg-elevated px-2 py-1 text-xs"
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

`src/renderer/src/components/EmptyState.tsx`：

```tsx
export interface EmptyStateProps {
  hasProfile: boolean
  onPick: (prompt: string) => void
  onOpenSettings: () => void
}

const EXAMPLES = [
  '帮我写一份本周工作周报',
  '解释这段代码的作用',
  '把下面这段文字翻译成英文'
]

export default function EmptyState({
  hasProfile,
  onPick,
  onOpenSettings
}: EmptyStateProps): JSX.Element {
  return (
    <div className="flex h-full flex-col items-center justify-center px-6 text-center">
      <p className="serif text-2xl">今天想聊点什么？</p>
      <p className="mt-2 text-sm text-ink-secondary">所有对话都保存在本机。</p>

      <div className="mt-8 grid w-full max-w-[560px] gap-2">
        {EXAMPLES.map((example) => (
          <button
            key={example}
            type="button"
            onClick={() => onPick(example)}
            className="rounded-md border border-line bg-elevated px-4 py-2 text-left text-sm text-ink-secondary hover:border-line-strong hover:text-ink"
          >
            {example}
          </button>
        ))}
      </div>

      {!hasProfile && (
        <button
          type="button"
          onClick={onOpenSettings}
          className="mt-6 text-sm text-accent underline"
        >
          先添加模型配置
        </button>
      )}
    </div>
  )
}
```

`src/renderer/src/App.tsx`（整体替换）：

```tsx
import { useEffect } from 'react'
import ChatHeader from './components/ChatHeader'
import EmptyState from './components/EmptyState'
import Sidebar from './components/Sidebar'
import { useChatStore } from './stores/chatStore'

export default function App(): JSX.Element {
  const store = useChatStore()

  useEffect(() => {
    void store.init()
  }, [store.init])

  const current = store.current
  const profiles = store.config?.profiles ?? []

  return (
    <div className="flex h-screen overflow-hidden bg-bg text-ink">
      <Sidebar
        collapsed={store.sidebarCollapsed}
        conversations={store.conversations}
        currentId={current?.id ?? null}
        onCreate={() => void store.createConversation()}
        onSelect={(id) => void store.selectConversation(id)}
        onRename={(id, value) => void store.renameConversation(id, value)}
        onDelete={(id) => void store.deleteConversation(id)}
        onOpenSettings={store.openSettings}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <ChatHeader
          collapsed={store.sidebarCollapsed}
          title={current?.title ?? '新对话'}
          profiles={profiles}
          activeProfileId={current?.profileId ?? store.activeProfile?.id ?? null}
          onToggleSidebar={() => void store.toggleSidebar()}
          onChangeProfile={(id) => void store.setProfile(id)}
          onOpenSettings={store.openSettings}
        />

        <main aria-label="消息区" className="min-h-0 flex-1 overflow-y-auto">
          {current && current.messages.length > 0 ? (
            <div className="mx-auto max-w-[760px] px-6 py-6 text-sm text-ink-secondary">
              已载入 {current.messages.length} 条消息
            </div>
          ) : (
            <EmptyState
              hasProfile={Boolean(store.activeProfile)}
              onPick={store.setDraft}
              onOpenSettings={store.openSettings}
            />
          )}
        </main>

        <div className="border-t border-line px-6 py-3 text-sm text-ink-tertiary">
          输入区加载中…
        </div>
      </div>

      {store.settingsOpen && (
        <div
          role="dialog"
          aria-label="设置"
          className="fixed inset-0 z-20 flex items-center justify-center bg-black/20"
        >
          <div className="w-[520px] rounded-lg border border-line bg-elevated p-6 shadow-lg">
            <h2 className="serif text-lg">设置</h2>
            <p className="mt-2 text-sm text-ink-secondary">设置面板加载中…</p>
            <div className="mt-6 flex justify-end">
              <button
                type="button"
                onClick={store.closeSettings}
                className="rounded-md border border-line-strong px-3 py-1.5 text-sm"
              >
                关闭
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
```

- [ ] **Step 4: 运行确认通过**

Run: `npx vitest run tests/component/sidebar.test.tsx tests/component/chat-header.test.tsx`

Expected: PASS，11 个用例全部通过。

Run: `npm run typecheck`

Expected: 无类型错误。

- [ ] **Step 5: 提交**

```powershell
git add vitest.config.ts tsconfig.web.json src/renderer/src/lib/id.ts src/renderer/src/stores/chatStore.ts src/renderer/src/components/Sidebar.tsx src/renderer/src/components/ChatHeader.tsx src/renderer/src/components/EmptyState.tsx src/renderer/src/App.tsx tests/component/sidebar.test.tsx tests/component/chat-header.test.tsx
git commit -m "feat: add renderer state and layout shell"
```

---

## Task 11: 消息渲染与 Markdown

**Files:**
- Create: `src/renderer/src/lib/highlight.ts`、`src/renderer/src/components/Markdown.tsx`、`src/renderer/src/components/MessageItem.tsx`、`src/renderer/src/components/MessageList.tsx`
- Modify: `src/renderer/src/App.tsx`（只替换消息区占位）、`src/renderer/src/styles/tokens.css`（追加 Markdown 排版）
- Test: `tests/component/markdown.test.tsx`、`tests/component/message-item.test.tsx`、`tests/component/message-list.test.tsx`

本任务只负责「把消息正确画出来」：Markdown、代码块、流式光标、已停止、错误提示、贴底滚动与 500ms 合并播报。复制、重新生成、编辑重发、存入记忆等消息级操作在 Task 12 添加；图片、表情包分支在 Plan B 添加。

- [ ] **Step 1: 写失败测试**

`tests/component/markdown.test.tsx`：

```tsx
// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import Markdown from '@renderer/components/Markdown'

describe('Markdown', () => {
  it('渲染 GFM 表格', () => {
    render(<Markdown content={'| 名称 | 数量 |\n| --- | --- |\n| 苹果 | 3 |'} />)

    expect(screen.getByRole('table')).not.toBeNull()
    expect(screen.getByText('苹果')).not.toBeNull()
  })

  it('渲染标题与链接', () => {
    render(<Markdown content={'# 标题\n\n[示例](https://example.com)'} />)

    expect(screen.getByRole('heading', { name: '标题' })).not.toBeNull()

    const link = screen.getByRole('link', { name: '示例' })
    expect(link.getAttribute('target')).toBe('_blank')
    expect(link.getAttribute('rel')).toBe('noreferrer')
  })

  it('代码块显示语言标签与复制按钮', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true
    })

    render(<Markdown content={'```ts\nconst a = 1\n```'} />)

    expect(screen.getByText('ts')).not.toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '复制代码' }))

    await vi.waitFor(() => {
      expect(writeText).toHaveBeenCalledWith('const a = 1')
    })
  })

  it('无语言的代码块显示 text 标签', () => {
    render(<Markdown content={'```\nhello\n```'} />)

    expect(screen.getByText('text')).not.toBeNull()
  })

  it('行内代码不显示复制按钮', () => {
    render(<Markdown content={'这是 `inline` 代码'} />)

    expect(screen.getByText('inline')).not.toBeNull()
    expect(screen.queryByRole('button', { name: '复制代码' })).toBeNull()
  })
})
```

`tests/component/message-item.test.tsx`：

```tsx
// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import MessageItem from '@renderer/components/MessageItem'
import type { ChatMessage } from '@shared/types'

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

describe('MessageItem', () => {
  it('用户消息右对齐并显示气泡内容', () => {
    const { container } = render(
      <MessageItem message={message({ role: 'user', content: '问题' })} streaming={false} />
    )

    const article = container.querySelector('[data-role="user"]')
    expect(article?.className).toContain('justify-end')
    expect(screen.getByText('问题')).not.toBeNull()
  })

  it('助手消息渲染 Markdown 且不使用气泡', () => {
    const { container } = render(
      <MessageItem message={message({ content: '## 小节' })} streaming={false} />
    )

    expect(screen.getByRole('heading', { name: '小节' })).not.toBeNull()
    expect(container.querySelector('.bg-accent-soft')).toBeNull()
  })

  it('流式时显示光标', () => {
    const { container } = render(
      <MessageItem message={message({ status: 'streaming', content: '你' })} streaming />
    )

    expect(container.querySelector('[data-testid="stream-cursor"]')).not.toBeNull()
  })

  it('停止后显示已停止', () => {
    render(<MessageItem message={message({ status: 'aborted', content: '半句话' })} streaming={false} />)

    expect(screen.getByText('已停止')).not.toBeNull()
  })

  it('失败时显示错误提示', () => {
    render(
      <MessageItem
        message={message({
          status: 'error',
          error: { code: 'network', message: '无法连接模型服务，请检查网络或 baseURL' }
        })}
        streaming={false}
      />
    )

    expect(screen.getByRole('alert').textContent).toContain('无法连接模型服务')
  })

  it('流式空内容时只显示光标', () => {
    const { container } = render(
      <MessageItem message={message({ status: 'streaming', content: '' })} streaming />
    )

    expect(container.textContent).toBe('')
    expect(container.querySelector('[data-testid="stream-cursor"]')).not.toBeNull()
  })
})
```

`tests/component/message-list.test.tsx`：

```tsx
// @vitest-environment jsdom
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import MessageList from '@renderer/components/MessageList'
import type { ChatMessage } from '@shared/types'

function message(
  id: string,
  content: string,
  status: ChatMessage['status'] = 'done'
): ChatMessage {
  return { id, role: 'assistant', kind: 'text', content, status, createdAt: 1 }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('MessageList', () => {
  it('渲染所有消息', () => {
    render(
      <MessageList messages={[message('a', '第一条'), message('b', '第二条')]} streamingMessageId={null} />
    )

    expect(screen.getByText('第一条')).not.toBeNull()
    expect(screen.getByText('第二条')).not.toBeNull()
  })

  it('贴底时不显示回到底部', () => {
    render(<MessageList messages={[message('a', '内容')]} streamingMessageId={null} />)

    expect(screen.queryByRole('button', { name: '回到底部' })).toBeNull()
  })

  it('上滑后显示回到底部，点击后隐藏', () => {
    render(<MessageList messages={[message('a', '内容')]} streamingMessageId={null} />)

    const log = screen.getByRole('log')

    Object.defineProperty(log, 'scrollHeight', { value: 1000, configurable: true })
    Object.defineProperty(log, 'clientHeight', { value: 400, configurable: true })
    Object.defineProperty(log, 'scrollTop', { value: 0, writable: true, configurable: true })

    fireEvent.scroll(log)

    const button = screen.getByRole('button', { name: '回到底部' })
    fireEvent.click(button)

    expect(screen.queryByRole('button', { name: '回到底部' })).toBeNull()
  })

  it('流式内容每 500ms 合并播报一次', () => {
    vi.useFakeTimers()

    render(<MessageList messages={[message('a', '正在生成', 'streaming')]} streamingMessageId="a" />)

    const live = document.querySelector('[aria-live="polite"]')
    expect(live?.textContent).toBe('')

    act(() => {
      vi.advanceTimersByTime(500)
    })

    expect(live?.textContent).toBe('正在生成')
  })
})
```

- [ ] **Step 2: 运行确认失败**

Run: `npx vitest run tests/component/markdown.test.tsx tests/component/message-item.test.tsx tests/component/message-list.test.tsx`

Expected: FAIL，报错无法解析 `@renderer/components/Markdown`（其余两个文件同理）。

- [ ] **Step 3: 实现组件**

`src/renderer/src/lib/highlight.ts`：

```ts
import type { Highlighter } from 'shiki'

export interface HighlightToken {
  content: string
  color?: string
}

const ALIASES: Record<string, string> = {
  ts: 'typescript',
  js: 'javascript',
  sh: 'bash',
  shell: 'bash',
  py: 'python',
  yml: 'yaml',
  md: 'markdown',
  plaintext: '',
  text: ''
}

let highlighterPromise: Promise<Highlighter> | null = null
const loadedLanguages = new Set<string>()

async function getHighlighter(): Promise<Highlighter> {
  if (!highlighterPromise) {
    highlighterPromise = import('shiki').then(({ createHighlighter }) =>
      createHighlighter({ themes: ['github-light'], langs: [] })
    )
  }
  return highlighterPromise
}

export async function highlightCode(
  code: string,
  language: string
): Promise<HighlightToken[][] | null> {
  // 测试环境跳过 Shiki，避免加载 wasm 与语言包
  if (import.meta.env.MODE === 'test') return null

  const lang = ALIASES[language] ?? language
  if (!lang) return null

  try {
    const highlighter = await getHighlighter()

    if (!loadedLanguages.has(lang)) {
      // shiki 的语言参数是字符串字面量联合类型，这里按字符串传入
      await highlighter.loadLanguage(
        lang as unknown as Parameters<Highlighter['loadLanguage']>[0]
      )
      loadedLanguages.add(lang)
    }

    type TokenizeOptions = NonNullable<Parameters<Highlighter['codeToTokensBase']>[1]>

    const lines = highlighter.codeToTokensBase(code, {
      lang: lang as TokenizeOptions['lang'],
      theme: 'github-light'
    })

    return lines.map((line) =>
      line.map((token) => ({ content: token.content, color: token.color }))
    )
  } catch {
    return null
  }
}
```

`src/renderer/src/components/Markdown.tsx`：

```tsx
import { useEffect, useState, type ComponentPropsWithoutRef, type ReactNode } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { highlightCode, type HighlightToken } from '../lib/highlight'

function childText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(childText).join('')
  return ''
}

interface CodeElementProps {
  className?: string
  children?: ReactNode
}

function asCodeProps(node: ReactNode): CodeElementProps | null {
  if (!node || typeof node !== 'object' || !('props' in node)) return null
  return (node as { props: CodeElementProps }).props
}

function CodeBlock({ children }: ComponentPropsWithoutRef<'pre'>): JSX.Element {
  const [copied, setCopied] = useState(false)
  const [lines, setLines] = useState<HighlightToken[][] | null>(null)

  const codeProps = asCodeProps(Array.isArray(children) ? children[0] : children)
  const className = codeProps?.className ?? ''
  const language = /language-([\w+#.-]+)/.exec(className)?.[1] ?? ''
  const source = childText(codeProps?.children ?? children).replace(/\n$/, '')

  useEffect(() => {
    let cancelled = false
    setLines(null)

    if (language) {
      void highlightCode(source, language).then((result) => {
        if (!cancelled) setLines(result)
      })
    }

    return () => {
      cancelled = true
    }
  }, [language, source])

  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(source)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      setCopied(false)
    }
  }

  return (
    <div className="my-3 overflow-hidden rounded-md border border-line bg-code">
      <div className="flex items-center justify-between border-b border-line px-3 py-1 text-xs text-ink-tertiary">
        <span className="mono">{language || 'text'}</span>
        <button
          type="button"
          onClick={() => void copy()}
          aria-label="复制代码"
          className="hover:text-ink"
        >
          {copied ? '已复制' : '复制'}
        </button>
      </div>

      <pre className="mono overflow-x-auto px-3 py-2 text-[13px] leading-6">
        <code className="whitespace-pre">
          {lines
            ? lines.map((line, lineIndex) => (
                <span key={lineIndex} className="block">
                  {line.map((token, tokenIndex) => (
                    <span
                      key={tokenIndex}
                      style={token.color ? { color: token.color } : undefined}
                    >
                      {token.content}
                    </span>
                  ))}
                </span>
              ))
            : source}
        </code>
      </pre>
    </div>
  )
}

export interface MarkdownProps {
  content: string
}

export default function Markdown({ content }: MarkdownProps): JSX.Element {
  return (
    <div className="markdown">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          pre: CodeBlock,
          a: ({ children, ...props }) => (
            <a {...props} target="_blank" rel="noreferrer">
              {children}
            </a>
          )
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  )
}
```

`src/renderer/src/components/MessageItem.tsx`：

```tsx
import type { ChatMessage } from '@shared/types'
import Markdown from './Markdown'

export interface MessageItemProps {
  message: ChatMessage
  streaming: boolean
}

export default function MessageItem({ message, streaming }: MessageItemProps): JSX.Element {
  if (message.role === 'user') {
    return (
      <article data-role="user" aria-label="我的消息" className="flex justify-end">
        <div className="max-w-[80%] whitespace-pre-wrap break-words rounded-lg bg-accent-soft px-3.5 py-2 text-sm leading-7">
          {message.content}
        </div>
      </article>
    )
  }

  return (
    <article data-role="assistant" aria-label="助手消息" className="serif text-sm leading-7">
      <Markdown content={message.content} />

      {streaming && (
        <span
          data-testid="stream-cursor"
          aria-hidden="true"
          className="stream-cursor"
        />
      )}

      {message.status === 'aborted' && (
        <p className="mt-1 text-xs text-ink-tertiary">已停止</p>
      )}

      {message.status === 'error' && message.error && (
        <p role="alert" className="mt-1 text-xs text-danger">
          {message.error.message}
        </p>
      )}
    </article>
  )
}
```

`src/renderer/src/components/MessageList.tsx`：

```tsx
import { useEffect, useRef, useState } from 'react'
import type { ChatMessage } from '@shared/types'
import MessageItem from './MessageItem'

export interface MessageListProps {
  messages: ChatMessage[]
  streamingMessageId: string | null
}

const BOTTOM_THRESHOLD = 80
const ANNOUNCE_INTERVAL = 500

export default function MessageList({
  messages,
  streamingMessageId
}: MessageListProps): JSX.Element {
  const scrollRef = useRef<HTMLDivElement>(null)
  const messagesRef = useRef(messages)
  messagesRef.current = messages

  const [nearBottom, setNearBottom] = useState(true)
  const [announcement, setAnnouncement] = useState('')

  useEffect(() => {
    const element = scrollRef.current
    if (element && nearBottom) element.scrollTop = element.scrollHeight
  }, [messages, nearBottom])

  useEffect(() => {
    if (!streamingMessageId) {
      setAnnouncement('')
      return
    }

    const timer = window.setInterval(() => {
      const message = messagesRef.current.find((item) => item.id === streamingMessageId)
      setAnnouncement(message ? message.content.slice(-160) : '')
    }, ANNOUNCE_INTERVAL)

    return () => window.clearInterval(timer)
  }, [streamingMessageId])

  function handleScroll(): void {
    const element = scrollRef.current
    if (!element) return

    const distance = element.scrollHeight - element.scrollTop - element.clientHeight
    setNearBottom(distance < BOTTOM_THRESHOLD)
  }

  function scrollToBottom(): void {
    const element = scrollRef.current
    if (!element) return

    element.scrollTop = element.scrollHeight
    setNearBottom(true)
  }

  return (
    <div className="relative h-full">
      <div
        ref={scrollRef}
        role="log"
        aria-label="对话消息"
        onScroll={handleScroll}
        className="h-full overflow-y-auto"
      >
        <div className="mx-auto flex max-w-[760px] flex-col gap-6 px-6 py-6">
          {messages.map((message) => (
            <MessageItem
              key={message.id}
              message={message}
              streaming={message.id === streamingMessageId}
            />
          ))}
        </div>
      </div>

      <div aria-live="polite" aria-atomic="false" className="sr-only">
        {announcement}
      </div>

      {!nearBottom && (
        <button
          type="button"
          onClick={scrollToBottom}
          className="absolute bottom-4 left-1/2 -translate-x-1/2 rounded-full border border-line bg-elevated px-3 py-1 text-xs text-ink-secondary shadow"
        >
          回到底部
        </button>
      )}
    </div>
  )
}
```

修改 `src/renderer/src/styles/tokens.css`，在 `@media (prefers-reduced-motion: reduce)` 之前追加：

```css
.markdown > :first-child {
  margin-top: 0;
}

.markdown > :last-child {
  margin-bottom: 0;
}

.markdown p {
  margin: 0.5rem 0;
}

.markdown h1,
.markdown h2,
.markdown h3 {
  margin: 1rem 0 0.5rem;
  font-weight: 600;
  line-height: 1.4;
}

.markdown h1 {
  font-size: 1.25rem;
}

.markdown h2 {
  font-size: 1.1rem;
}

.markdown h3 {
  font-size: 1rem;
}

.markdown ul,
.markdown ol {
  margin: 0.5rem 0;
  padding-left: 1.25rem;
}

.markdown ul {
  list-style: disc;
}

.markdown ol {
  list-style: decimal;
}

.markdown li {
  margin: 0.125rem 0;
}

.markdown blockquote {
  margin: 0.5rem 0;
  border-left: 2px solid var(--border-strong);
  padding-left: 0.75rem;
  color: var(--text-secondary);
}

.markdown table {
  margin: 0.75rem 0;
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
}

.markdown th,
.markdown td {
  border: 1px solid var(--border);
  padding: 0.25rem 0.5rem;
  text-align: left;
}

.markdown th {
  background: var(--bg-sidebar);
}

.markdown :not(pre) > code {
  background: var(--code-bg);
  border-radius: 4px;
  padding: 0.1rem 0.3rem;
  font-family: "Cascadia Code", Consolas, monospace;
  font-size: 0.9em;
}

.markdown a {
  color: var(--accent);
  text-decoration: underline;
}

.stream-cursor {
  display: inline-block;
  width: 2px;
  height: 1em;
  margin-left: 2px;
  vertical-align: text-bottom;
  background: var(--text-tertiary);
  animation: stream-blink 1s steps(2, start) infinite;
}

@keyframes stream-blink {
  to {
    visibility: hidden;
  }
}
```

修改 `src/renderer/src/App.tsx`：新增 import，并把消息区替换为 `MessageList`。

```tsx
import MessageList from './components/MessageList'
```

```tsx
        <main aria-label="消息区" className="min-h-0 flex-1">
          {current && current.messages.length > 0 ? (
            <MessageList
              messages={current.messages}
              streamingMessageId={store.streams[current.id]?.messageId ?? null}
            />
          ) : (
            <EmptyState
              hasProfile={Boolean(store.activeProfile)}
              onPick={store.setDraft}
              onOpenSettings={store.openSettings}
            />
          )}
        </main>
```

注意：`main` 不再自带 `overflow-y-auto`，滚动由 `MessageList` 内部的 `role="log"` 容器负责，避免双层滚动。

- [ ] **Step 4: 运行确认通过**

Run: `npx vitest run tests/component/markdown.test.tsx tests/component/message-item.test.tsx tests/component/message-list.test.tsx`

Expected: PASS，15 个用例全部通过。

Run: `npm run typecheck`

Expected: 无类型错误。

- [ ] **Step 5: 提交**

```powershell
git add src/renderer/src/lib/highlight.ts src/renderer/src/components/Markdown.tsx src/renderer/src/components/MessageItem.tsx src/renderer/src/components/MessageList.tsx src/renderer/src/App.tsx src/renderer/src/styles/tokens.css tests/component/markdown.test.tsx tests/component/message-item.test.tsx tests/component/message-list.test.tsx
git commit -m "feat: render messages with markdown"
```

---

## Task 12: 输入区与消息操作

**Files:**
- Create: `src/renderer/src/components/Composer.tsx`
- Modify: `src/renderer/src/stores/chatStore.ts`（新增 `regenerate`、`editAndResend`，并抽出共享的 `runTurn`）
- Modify: `src/renderer/src/components/MessageItem.tsx`（悬停操作：复制、重新生成、编辑并重发）
- Modify: `src/renderer/src/components/MessageList.tsx`（透传操作回调）
- Modify: `src/renderer/src/App.tsx`（用 `Composer` 替换输入区占位）
- Test: `tests/component/composer.test.tsx`、`tests/component/message-actions.test.tsx`；修改 `tests/component/message-item.test.tsx`、`tests/component/message-list.test.tsx`（补齐新增必填 props）

本任务实现设计文档 8.3 的输入区与 8.2 的消息悬停操作。表情面板、`/image ` 前缀、表情包消息在 Plan B；「存入记忆」操作在 Plan C。

关键语义：重新生成与编辑重发都复用主进程 `chat:send` 的 `applyUserMessage`——传入已存在的 `userMessageId` 时，主进程会把该消息之后的内容全部截断、更新其内容，再追加新的助手占位。因此两者都只需要「复用用户消息 id + 新助手消息 id」。

- [ ] **Step 1: 写失败测试**

`tests/component/composer.test.tsx`：

```tsx
// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { describe, expect, it, vi } from 'vitest'
import Composer from '@renderer/components/Composer'

function setup(overrides: Partial<ComponentProps<typeof Composer>> = {}): {
  onSend: ReturnType<typeof vi.fn>
  onStop: ReturnType<typeof vi.fn>
  onChange: ReturnType<typeof vi.fn>
} {
  const onSend = vi.fn()
  const onStop = vi.fn()
  const onChange = vi.fn()

  render(
    <Composer
      value=""
      disabled={false}
      streaming={false}
      onChange={onChange}
      onSend={onSend}
      onStop={onStop}
      {...overrides}
    />
  )

  return { onSend, onStop, onChange }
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
})
```

`tests/component/message-actions.test.tsx`：

```tsx
// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import MessageItem from '@renderer/components/MessageItem'
import type { ChatMessage } from '@shared/types'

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

describe('消息操作', () => {
  it('助手消息可以重新生成', () => {
    const onRegenerate = vi.fn()

    render(
      <MessageItem
        message={message()}
        streaming={false}
        onRegenerate={onRegenerate}
        onEditAndResend={noop}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: '重新生成' }))

    expect(onRegenerate).toHaveBeenCalledWith('m1')
  })

  it('流式消息不显示操作', () => {
    render(
      <MessageItem
        message={message({ status: 'streaming', content: '生成中' })}
        streaming
        onRegenerate={noop}
        onEditAndResend={noop}
      />
    )

    expect(screen.queryByRole('button', { name: '重新生成' })).toBeNull()
    expect(screen.queryByRole('button', { name: '复制消息' })).toBeNull()
  })

  it('用户消息可以编辑并重发', () => {
    const onEditAndResend = vi.fn()

    render(
      <MessageItem
        message={message({ role: 'user', content: '旧内容' })}
        streaming={false}
        onRegenerate={noop}
        onEditAndResend={onEditAndResend}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: '编辑并重发' }))
    fireEvent.change(screen.getByRole('textbox', { name: '编辑消息' }), {
      target: { value: '新内容' }
    })
    fireEvent.click(screen.getByRole('button', { name: '重发' }))

    expect(onEditAndResend).toHaveBeenCalledWith('m1', '新内容')
  })

  it('编辑后取消恢复原文', () => {
    render(
      <MessageItem
        message={message({ role: 'user', content: '旧内容' })}
        streaming={false}
        onRegenerate={noop}
        onEditAndResend={noop}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: '编辑并重发' }))
    fireEvent.change(screen.getByRole('textbox', { name: '编辑消息' }), {
      target: { value: '改了' }
    })
    fireEvent.click(screen.getByRole('button', { name: '取消' }))

    expect(screen.getByText('旧内容')).not.toBeNull()
    expect(screen.queryByRole('textbox', { name: '编辑消息' })).toBeNull()
  })

  it('复制消息写入剪贴板', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true
    })

    render(
      <MessageItem
        message={message()}
        streaming={false}
        onRegenerate={noop}
        onEditAndResend={noop}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: '复制消息' }))

    await vi.waitFor(() => {
      expect(writeText).toHaveBeenCalledWith('你好')
    })
  })

  it('助手消息不显示编辑并重发', () => {
    render(
      <MessageItem
        message={message()}
        streaming={false}
        onRegenerate={noop}
        onEditAndResend={noop}
      />
    )

    expect(screen.queryByRole('button', { name: '编辑并重发' })).toBeNull()
  })
})
```

同时修改既有测试，补上新增的必填 props：

- `tests/component/message-item.test.tsx`：在文件顶部 `describe` 之前加 `const noop = (): void => {}`；为每一个 `<MessageItem ... />` 追加 `onRegenerate={noop}` 与 `onEditAndResend={noop}`（包括 `streaming` 简写的那两处）。
- `tests/component/message-list.test.tsx`：同样加 `const noop = (): void => {}`，并为每一个 `<MessageList ... />` 追加 `onRegenerate={noop}` 与 `onEditAndResend={noop}`。

- [ ] **Step 2: 运行确认失败**

Run: `npx vitest run tests/component/composer.test.tsx tests/component/message-actions.test.tsx`

Expected: FAIL，报错无法解析 `@renderer/components/Composer` 与 `@renderer/components/MessageItem` 新增的 props 类型错误。

- [ ] **Step 3: 实现输入区与消息操作**

`src/renderer/src/components/Composer.tsx`：

```tsx
import { useEffect, useRef, type KeyboardEvent } from 'react'

export interface ComposerProps {
  value: string
  disabled: boolean
  streaming: boolean
  onChange: (value: string) => void
  onSend: () => void
  onStop: () => void
}

const LINE_HEIGHT = 28
const MAX_ROWS = 6
const MAX_HEIGHT = LINE_HEIGHT * MAX_ROWS

export default function Composer({
  value,
  disabled,
  streaming,
  onChange,
  onSend,
  onStop
}: ComposerProps): JSX.Element {
  const textareaRef = useRef<HTMLTextAreaElement>(null)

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

  return (
    <div className="border-t border-line px-6 py-3">
      <div className="mx-auto flex max-w-[760px] items-end gap-2 rounded-lg border border-line-strong bg-elevated px-3 py-2">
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
  )
}
```

修改 `src/renderer/src/stores/chatStore.ts`。

第一步，在 `ChatState` 接口的 `sendMessage` 之后追加两个方法声明：

```ts
  regenerate: (assistantMessageId: string) => Promise<void>
  editAndResend: (userMessageId: string, content: string) => Promise<void>
```

第二步，把 `sendMessage` 的实现整体替换为：

```ts
  sendMessage: async (content) => {
    const text = content.trim()
    const state = get()

    if (!text) return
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

  regenerate: async (assistantMessageId) => {
    const { current, activeProfile, streams } = get()
    if (!current || !activeProfile || streams[current.id]) return

    const assistantIndex = current.messages.findIndex(
      (message) => message.id === assistantMessageId
    )
    if (assistantIndex === -1) return

    let userIndex = -1
    for (let index = assistantIndex - 1; index >= 0; index -= 1) {
      if (current.messages[index].role === 'user') {
        userIndex = index
        break
      }
    }
    if (userIndex === -1) return

    const userMessage = current.messages[userIndex]

    await runTurn({
      conversation: current,
      userMessage,
      content: userMessage.content,
      truncateAt: userIndex
    })
  },

  editAndResend: async (userMessageId, content) => {
    const text = content.trim()
    const { current, activeProfile, streams } = get()

    if (!text || !current) return
    if (!activeProfile) {
      set({ settingsOpen: true })
      return
    }
    if (streams[current.id]) return

    const userIndex = current.messages.findIndex(
      (message) => message.id === userMessageId
    )
    if (userIndex === -1) return

    await runTurn({
      conversation: current,
      userMessage: current.messages[userIndex],
      content: text,
      truncateAt: userIndex
    })
  },
```

第三步，在 `stopGenerating` 之后、store 定义结束的 `}))` 之后追加共享的 `runTurn`：

```ts
interface TurnInput {
  conversation: Conversation
  userMessage: ChatMessage
  content: string
  truncateAt: number
}

/**
 * 统一处理「一轮发送」：
 * 1. 本地截断到 truncateAt，重新放入用户消息，追加助手占位；
 * 2. 复用已存在的 userMessageId 调用 chat:send，主进程会做同样的截断；
 * 3. 同步调用失败时把助手消息标记为 error。
 */
async function runTurn({
  conversation,
  userMessage,
  content,
  truncateAt
}: TurnInput): Promise<void> {
  const assistantMessageId = newId()

  useChatStore.setState((state) => {
    if (state.current?.id !== conversation.id) return {}

    const messages = state.current.messages.slice(0, truncateAt)
    messages.push({ ...userMessage, content, status: 'done' })
    messages.push({
      id: assistantMessageId,
      role: 'assistant',
      kind: 'text',
      content: '',
      personaId: state.current.personaId,
      status: 'streaming',
      createdAt: Date.now()
    })

    return {
      error: null,
      current: { ...state.current, messages },
      streams: {
        ...state.streams,
        [conversation.id]: { messageId: assistantMessageId, content: '' }
      }
    }
  })

  try {
    await window.api.sendChat({
      conversationId: conversation.id,
      userMessageId: userMessage.id,
      assistantMessageId,
      content
    })
    await useChatStore.getState().reloadConversations()
  } catch (error) {
    const message = errorText(error)

    useChatStore.setState((state) => {
      const streams = { ...state.streams }
      delete streams[conversation.id]

      return {
        streams,
        error: message,
        current:
          state.current?.id === conversation.id
            ? patchMessage(state.current, assistantMessageId, (item) => ({
                ...item,
                status: 'error',
                error: { code: 'server', message }
              }))
            : state.current
      }
    })
  }
}
```

注意：`runTurn` 用函数声明写在 `useChatStore` 之后，`sendMessage` 在运行时调用它，函数声明会被提升；不要改成 `const runTurn = ...`，否则 `sendMessage` 首次调用时会命中暂时性死区。

修改 `src/renderer/src/components/MessageItem.tsx`（整体替换）：

```tsx
import { useState } from 'react'
import type { ChatMessage } from '@shared/types'
import Markdown from './Markdown'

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

  if (message.role === 'user') {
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

  return (
    <article data-role="assistant" aria-label="助手消息" className="group serif text-sm leading-7">
      <Markdown content={message.content} />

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
    </article>
  )
}
```

修改 `src/renderer/src/components/MessageList.tsx`：扩展 props 并把回调透传给 `MessageItem`。

```tsx
export interface MessageListProps {
  messages: ChatMessage[]
  streamingMessageId: string | null
  onRegenerate: (messageId: string) => void
  onEditAndResend: (messageId: string, content: string) => void
}
```

```tsx
export default function MessageList({
  messages,
  streamingMessageId,
  onRegenerate,
  onEditAndResend
}: MessageListProps): JSX.Element {
```

```tsx
            <MessageItem
              key={message.id}
              message={message}
              streaming={message.id === streamingMessageId}
              onRegenerate={onRegenerate}
              onEditAndResend={onEditAndResend}
            />
```

修改 `src/renderer/src/App.tsx`：新增 import，给 `MessageList` 传操作回调，并用 `Composer` 替换输入区占位。

```tsx
import Composer from './components/Composer'
```

```tsx
            <MessageList
              messages={current.messages}
              streamingMessageId={store.streams[current.id]?.messageId ?? null}
              onRegenerate={(id) => void store.regenerate(id)}
              onEditAndResend={(id, content) => void store.editAndResend(id, content)}
            />
```

```tsx
        <Composer
          value={store.draft}
          disabled={!store.activeProfile}
          streaming={Boolean(current && store.streams[current.id])}
          onChange={store.setDraft}
          onSend={() => void store.sendMessage(store.draft)}
          onStop={() => void store.stopGenerating()}
        />
```

删除原来的：

```tsx
        <div className="border-t border-line px-6 py-3 text-sm text-ink-tertiary">
          输入区加载中…
        </div>
```

- [ ] **Step 4: 运行确认通过**

Run: `npx vitest run tests/component`

Expected: PASS，全部组件用例通过（Task 11 的 15 例 + 本任务 13 例）。

Run: `npm run typecheck`

Expected: 无类型错误。

- [ ] **Step 5: 提交**

```powershell
git add src/renderer/src/components/Composer.tsx src/renderer/src/components/MessageItem.tsx src/renderer/src/components/MessageList.tsx src/renderer/src/stores/chatStore.ts src/renderer/src/App.tsx tests/component/composer.test.tsx tests/component/message-actions.test.tsx tests/component/message-item.test.tsx tests/component/message-list.test.tsx
git commit -m "feat: add composer and message actions"
```

---

## Task 13: 设置弹窗（对话模型页）

**Files:**
- Create: `src/renderer/src/components/SettingsDialog.tsx`
- Modify: `src/renderer/src/stores/chatStore.ts`（新增配置相关动作）
- Modify: `src/renderer/src/App.tsx`（用 `SettingsDialog` 替换占位浮层）
- Test: `tests/component/settings-dialog.test.tsx`

**说明：** 本任务只实现「对话模型」页。顶部四个标签与整体骨架一次搭好，其余三页显示占位文案，由 Plan B 替换为真实内容。表单直接复用主进程 `config:saveProfile` 的语义：编辑时 API Key 留空即不修改；`apiKeyMasked` 只用于占位提示，不进入提交数据。

- [ ] **Step 1: 写失败测试**

`tests/component/settings-dialog.test.tsx`：

```tsx
// @vitest-environment jsdom
import type { ComponentProps } from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import SettingsDialog from '@renderer/components/SettingsDialog'
import type { ModelProfileView } from '@shared/types'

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

function setup(overrides: Partial<ComponentProps<typeof SettingsDialog>> = {}) {
  const props = {
    profiles,
    activeProfileId: 'p1',
    onSave: vi.fn().mockResolvedValue(profiles[0]),
    onDelete: vi.fn().mockResolvedValue(undefined),
    onSetDefault: vi.fn().mockResolvedValue(undefined),
    onTestConnection: vi.fn().mockResolvedValue({ ok: true, message: '连接成功' }),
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
    expect(screen.getByText('生图服务将在后续任务中实现。')).not.toBeNull()
  })
})
```

- [ ] **Step 2: 运行确认失败**

Run: `npx vitest run tests/component/settings-dialog.test.tsx`

Expected: FAIL，提示无法解析 `@renderer/components/SettingsDialog`。

- [ ] **Step 3: 实现弹窗与配置动作**

`src/renderer/src/components/SettingsDialog.tsx`：

```tsx
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent
} from 'react'
import type { ModelProfileInput, ModelProfileView } from '@shared/types'

export interface SettingsDialogProps {
  profiles: ModelProfileView[]
  activeProfileId: string | null
  onSave: (input: ModelProfileInput) => Promise<ModelProfileView>
  onDelete: (id: string) => Promise<void>
  onSetDefault: (id: string) => Promise<void>
  onTestConnection: (
    input: ModelProfileInput
  ) => Promise<{ ok: boolean; message: string }>
  onClose: () => void
}

type TabId = 'models' | 'image' | 'personas' | 'stickers'

const TABS: { id: TabId; label: string }[] = [
  { id: 'models', label: '对话模型' },
  { id: 'image', label: '生图服务' },
  { id: 'personas', label: '预设人格' },
  { id: 'stickers', label: '表情包' }
]

const PLACEHOLDERS: Record<Exclude<TabId, 'models'>, string> = {
  image: '生图服务将在后续任务中实现。',
  personas: '预设人格将在后续任务中实现。',
  stickers: '表情包将在后续任务中实现。'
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

interface Feedback {
  ok: boolean
  message: string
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

const IPC_PREFIX = /^Error invoking remote method '[^']+': (?:Error: )?/

function messageOf(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error)
  return raw.replace(IPC_PREFIX, '')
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

export default function SettingsDialog({
  profiles,
  activeProfileId,
  onSave,
  onDelete,
  onSetDefault,
  onTestConnection,
  onClose
}: SettingsDialogProps): JSX.Element {
  const [activeTab, setActiveTab] = useState<TabId>('models')
  const [form, setForm] = useState<FormState>(EMPTY_FORM)
  const [feedback, setFeedback] = useState<Feedback | null>(null)
  const [testing, setTesting] = useState(false)
  const dialogRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const first = dialogRef.current?.querySelector<HTMLElement>(
      'button, input, select, textarea'
    )
    first?.focus()
  }, [])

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
              onClick={() => {
                setActiveTab(tab.id)
                setFeedback(null)
              }}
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

        {activeTab === 'models' ? (
          <div className="flex min-h-0 flex-1">
            <aside className="w-[220px] shrink-0 border-r border-line p-3">
              <button
                type="button"
                onClick={() => {
                  setForm(EMPTY_FORM)
                  setFeedback(null)
                }}
                className="w-full rounded-md border border-line-strong px-3 py-1.5 text-sm hover:bg-accent-soft"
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
                    className="w-full rounded-md border border-line-strong bg-bg px-3 py-1.5 text-sm outline-none focus:border-accent"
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
                    className="w-full rounded-md border border-line-strong bg-bg px-3 py-1.5 text-sm outline-none focus:border-accent"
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
                    className="w-full rounded-md border border-line-strong bg-bg px-3 py-1.5 text-sm outline-none focus:border-accent"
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
                    className="w-full rounded-md border border-line-strong bg-bg px-3 py-1.5 text-sm outline-none focus:border-accent"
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
                    className="w-full rounded-md border border-line-strong bg-bg px-3 py-1.5 text-sm outline-none focus:border-accent"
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
                <button
                  type="submit"
                  className="rounded-md bg-accent px-4 py-1.5 text-sm text-white hover:opacity-90"
                >
                  保存配置
                </button>
                <button
                  type="button"
                  onClick={() => void handleTest()}
                  disabled={testing}
                  className="rounded-md border border-line-strong px-3 py-1.5 text-sm text-ink-secondary hover:text-ink disabled:opacity-50"
                >
                  {testing ? '测试中…' : '测试连接'}
                </button>
                {form.id && (
                  <>
                    <button
                      type="button"
                      onClick={() => void handleSetDefault()}
                      disabled={form.id === activeProfileId}
                      className="rounded-md border border-line-strong px-3 py-1.5 text-sm text-ink-secondary hover:text-ink disabled:opacity-50"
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
        ) : (
          <p className="flex-1 p-5 text-sm text-ink-tertiary">
            {PLACEHOLDERS[activeTab]}
          </p>
        )}
      </div>
    </div>
  )
}
```

修改 `src/renderer/src/stores/chatStore.ts`：在类型导入中加入 `ModelProfileInput`。

```ts
import type {
  AppConfigView,
  ChatMessage,
  Conversation,
  ConversationSummary,
  ModelProfileInput,
  ModelProfileView,
  Persona
} from '@shared/types'
```

在 `ChatState` 的 `setProfile` 之后新增：

```ts
  saveProfile: (input: ModelProfileInput) => Promise<ModelProfileView>
  deleteProfile: (id: string) => Promise<void>
  setDefaultProfile: (id: string) => Promise<void>
  testConnection: (
    input: ModelProfileInput
  ) => Promise<{ ok: boolean; message: string }>
```

在 `setProfile` 的实现之后新增：

```ts
  saveProfile: async (input) => {
    const profile = await window.api.saveProfile(input)
    await get().reloadConfig()
    return profile
  },

  deleteProfile: async (id) => {
    await window.api.deleteProfile(id)
    await get().reloadConfig()
  },

  setDefaultProfile: async (id) => {
    await window.api.setActiveProfile(id)
    await get().reloadConfig()
  },

  testConnection: (input) => window.api.testConnection(input),
```

修改 `src/renderer/src/App.tsx`：新增 import。

```tsx
import SettingsDialog from './components/SettingsDialog'
```

把设置占位浮层整体替换为：

```tsx
      {store.settingsOpen && (
        <SettingsDialog
          profiles={profiles}
          activeProfileId={store.activeProfile?.id ?? null}
          onSave={store.saveProfile}
          onDelete={store.deleteProfile}
          onSetDefault={store.setDefaultProfile}
          onTestConnection={store.testConnection}
          onClose={store.closeSettings}
        />
      )}
```

删除原来的：

```tsx
      {store.settingsOpen && (
        <div
          role="dialog"
          aria-label="设置"
          className="fixed inset-0 z-20 flex items-center justify-center bg-black/20"
        >
          <div className="w-[520px] rounded-lg border border-line bg-elevated p-6 shadow-lg">
            <h2 className="serif text-lg">设置</h2>
            <p className="mt-2 text-sm text-ink-secondary">设置面板加载中…</p>
            <div className="mt-6 flex justify-end">
              <button
                type="button"
                onClick={store.closeSettings}
                className="rounded-md border border-line-strong px-3 py-1.5 text-sm"
              >
                关闭
              </button>
            </div>
          </div>
        </div>
      )}
```

- [ ] **Step 4: 运行确认通过**

Run: `npx vitest run tests/component`

Expected: PASS，既有 39 例与本任务 8 例全部通过。

Run: `npm run typecheck`

Expected: 无类型错误。

- [ ] **Step 5: 提交**

```powershell
git add src/renderer/src/components/SettingsDialog.tsx src/renderer/src/stores/chatStore.ts src/renderer/src/App.tsx tests/component/settings-dialog.test.tsx
git commit -m "feat: add settings dialog for model profiles"
```

---

## Task 14: 端到端测试（假模型服务）

**Files:**

- Create: `tests/e2e/helpers.ts`
- Create: `tests/e2e/fake-model.ts`
- Create: `tests/e2e/app.spec.ts`

**说明：** 端到端测试不依赖真实模型服务。`tests/e2e/fake-model.ts` 启动一个监听随机端口的本地 HTTP 服务，实现 `GET /v1/models` 与 `POST /v1/chat/completions`（SSE）。每次测试用 `AI_CHAT_DATA_DIR` 指向独立的临时目录，互不干扰。Playwright 的 Electron 驱动不需要额外下载浏览器。

`playwright.config.ts` 已配置 `testDir: './tests/e2e'`、`workers: 1`、`fullyParallel: false`，测试顺序执行。

- [ ] **Step 1: 写失败的端到端测试**

`tests/e2e/app.spec.ts`：

```ts
import { expect, test } from '@playwright/test'
import { mkdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { startFakeModel, type FakeModel } from './fake-model'
import {
  closeApp,
  configureModel,
  launchApp,
  readConversations,
  waitForConversation,
  type LaunchedApp
} from './helpers'

let fake: FakeModel | null = null
let launched: LaunchedApp | null = null

test.afterEach(async () => {
  if (launched) await closeApp(launched.app, launched.dataDir)
  if (fake) await fake.close()
  launched = null
  fake = null
})

test('首次启动引导配置模型', async () => {
  fake = await startFakeModel()
  launched = await launchApp()

  const dialog = launched.page.getByRole('dialog', { name: '设置' })
  await expect(dialog).toBeVisible()

  await dialog.getByLabel('配置名称').fill('本地假模型')
  await dialog.getByLabel('Base URL').fill(fake.baseUrl)
  await dialog.getByLabel('模型 ID').fill('fake-model')
  await dialog.getByLabel('API Key', { exact: true }).fill('sk-test')
  await dialog.getByRole('button', { name: '保存配置' }).click()

  await expect(dialog.getByText('已保存')).toBeVisible()
  await expect(dialog.getByText('默认')).toBeVisible()

  await dialog.getByRole('button', { name: '关闭设置' }).click()
  await expect(dialog).toBeHidden()
  await expect(launched.page.getByLabel('选择模型')).not.toHaveValue('')
})

test('流式输出并落盘', async () => {
  fake = await startFakeModel({
    chunks: ['第一段。', '第二段。', '第三段。'],
    delayMs: 150
  })
  launched = await launchApp()
  await configureModel(launched.page, fake.baseUrl)

  await launched.page.getByLabel('新建对话').click()
  await launched.page.getByLabel('消息输入').fill('你好')
  await launched.page.getByLabel('消息输入').press('Enter')

  await expect(launched.page.getByLabel('我的消息')).toContainText('你好')
  await expect(launched.page.getByLabel('助手消息')).toContainText('第一段。')
  await expect(launched.page.getByLabel('助手消息')).toContainText('第三段。', {
    timeout: 15_000
  })

  const conversation = await waitForConversation(
    launched.dataDir,
    (item) =>
      item.messages.some(
        (message) =>
          message.role === 'assistant' &&
          message.status === 'done' &&
          message.content === '第一段。第二段。第三段。'
      )
  )

  expect(conversation.messages[0]).toMatchObject({
    role: 'user',
    content: '你好'
  })
})

test('停止生成保留已输出内容', async () => {
  fake = await startFakeModel({
    chunks: Array.from({ length: 50 }, (_, index) => `${index} `),
    delayMs: 80
  })
  launched = await launchApp()
  await configureModel(launched.page, fake.baseUrl)

  await launched.page.getByLabel('新建对话').click()
  await launched.page.getByLabel('消息输入').fill('写长一点')
  await launched.page.getByLabel('消息输入').press('Enter')

  await expect(launched.page.getByLabel('助手消息')).not.toHaveText('')
  await launched.page.getByRole('button', { name: '停止生成' }).click()

  await expect(launched.page.getByText('已停止')).toBeVisible()

  const conversation = await waitForConversation(
    launched.dataDir,
    (item) =>
      item.messages.some(
        (message) => message.role === 'assistant' && message.status === 'aborted'
      )
  )

  const assistant = conversation.messages.find((message) => message.role === 'assistant')
  expect(assistant?.content.length ?? 0).toBeGreaterThan(0)
})

test('重启后会话仍在', async () => {
  fake = await startFakeModel({ chunks: ['收到。'], delayMs: 10 })
  launched = await launchApp()
  const dataDir = launched.dataDir
  await configureModel(launched.page, fake.baseUrl)

  await launched.page.getByLabel('新建对话').click()
  await launched.page.getByLabel('消息输入').fill('重启测试')
  await launched.page.getByLabel('消息输入').press('Enter')

  await expect(launched.page.getByLabel('助手消息')).toContainText('收到。')
  await waitForConversation(dataDir, (item) =>
    item.messages.some(
      (message) => message.role === 'assistant' && message.status === 'done'
    )
  )

  await launched.app.close()
  launched = await launchApp(dataDir)

  await expect(launched.page.getByTitle('重启测试')).toBeVisible()
  await expect(launched.page.getByLabel('我的消息')).toContainText('重启测试')
  await expect(launched.page.getByLabel('助手消息')).toContainText('收到。')
})

test('重命名与删除会话', async () => {
  fake = await startFakeModel()
  launched = await launchApp()
  const dataDir = launched.dataDir
  await configureModel(launched.page, fake.baseUrl)

  await launched.page.getByLabel('新建对话').click()
  await launched.page.getByLabel('会话操作：新对话').click()
  await launched.page.getByRole('button', { name: '重命名', exact: true }).click()
  await launched.page.getByLabel('重命名会话').fill('项目笔记')
  await launched.page.getByLabel('重命名会话').press('Enter')

  await expect(launched.page.getByLabel('会话操作：项目笔记')).toBeVisible()

  const conversation = await waitForConversation(dataDir, (item) => item.title === '项目笔记')
  await mkdir(join(dataDir, 'images', conversation.id), { recursive: true })

  launched.page.on('dialog', (dialog) => void dialog.accept())
  await launched.page.getByLabel('会话操作：项目笔记').click()
  await launched.page.getByRole('button', { name: '删除', exact: true }).click()

  await expect(launched.page.getByLabel('会话操作：项目笔记')).toHaveCount(0)

  await expect
    .poll(
      async () =>
        (await readConversations(dataDir)).some((item) => item.id === conversation.id),
      { timeout: 10_000 }
    )
    .toBe(false)

  await expect
    .poll(
      async () =>
        stat(join(dataDir, 'images', conversation.id)).then(
          () => true,
          () => false
        ),
      { timeout: 10_000 }
    )
    .toBe(false)
})
```

- [ ] **Step 2: 运行确认失败**

Run: `npx playwright test`

Expected: FAIL，提示无法解析 `./helpers` 或 `./fake-model`。

- [ ] **Step 3: 实现测试辅助与假模型服务**

`tests/e2e/fake-model.ts`：

```ts
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

export interface FakeModelOptions {
  chunks?: string[]
  delayMs?: number
}

export interface FakeModel {
  baseUrl: string
  close: () => Promise<void>
}

const DEFAULT_CHUNKS = ['你好', '，我是', '假模型。']

export async function startFakeModel(options: FakeModelOptions = {}): Promise<FakeModel> {
  const chunks = options.chunks ?? DEFAULT_CHUNKS
  const delayMs = options.delayMs ?? 20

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
        void raw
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
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      })
  }
}
```

`tests/e2e/helpers.ts`：

```ts
import { _electron as electron, expect, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { Conversation } from '../../src/shared/types'

export interface LaunchedApp {
  app: ElectronApplication
  page: Page
  dataDir: string
}

export async function launchApp(dataDir?: string): Promise<LaunchedApp> {
  const dir = dataDir ?? (await mkdtemp(join(tmpdir(), 'ai-chat-e2e-')))

  const app = await electron.launch({
    args: ['.'],
    env: {
      ...process.env,
      AI_CHAT_DATA_DIR: dir,
      ELECTRON_RENDERER_URL: ''
    } as Record<string, string>
  })

  const page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')

  return { app, page, dataDir: dir }
}

export async function closeApp(app: ElectronApplication, dataDir: string): Promise<void> {
  await app.close()
  await rm(dataDir, { recursive: true, force: true })
}

export async function configureModel(page: Page, baseUrl: string): Promise<void> {
  const dialog = page.getByRole('dialog', { name: '设置' })

  if (!(await dialog.isVisible())) {
    await page.getByLabel('打开设置').click()
  }

  await expect(dialog).toBeVisible()

  await dialog.getByLabel('配置名称').fill('假模型')
  await dialog.getByLabel('Base URL').fill(baseUrl)
  await dialog.getByLabel('模型 ID').fill('fake-model')
  await dialog.getByLabel('API Key', { exact: true }).fill('sk-test')
  await dialog.getByRole('button', { name: '保存配置' }).click()
  await expect(dialog.getByText('已保存')).toBeVisible()

  await dialog.getByRole('button', { name: '关闭设置' }).click()
  await expect(dialog).toBeHidden()
}

export async function readConversations(dataDir: string): Promise<Conversation[]> {
  const dir = join(dataDir, 'conversations')

  let names: string[]
  try {
    names = await readdir(dir)
  } catch {
    return []
  }

  const files = names.filter((name) => name.endsWith('.json'))
  return Promise.all(
    files.map(
      async (name) =>
        JSON.parse(await readFile(join(dir, name), 'utf8')) as Conversation
    )
  )
}

export async function waitForConversation(
  dataDir: string,
  predicate: (conversation: Conversation) => boolean,
  timeoutMs = 15_000
): Promise<Conversation> {
  const deadline = Date.now() + timeoutMs
  let latest: Conversation | null = null

  while (Date.now() < deadline) {
    const list = await readConversations(dataDir)
    const found = list.find(predicate)
    if (found) return found
    if (list.length > 0) latest = list[0]
    await delay(100)
  }

  throw new Error(`等待会话超时，最后状态：${JSON.stringify(latest)}`)
}
```

如果运行后发现选择器与实现不一致，只做最小改动修正选择器，不要为测试改动业务逻辑。

- [ ] **Step 4: 运行确认通过**

Run: `npm run test:e2e`

Expected: 先执行 `electron-vite build`，再运行 Playwright，5 个用例全部通过。

Run: `npm run typecheck`

Expected: 无类型错误。

- [ ] **Step 5: 提交**

```powershell
git add tests/e2e/helpers.ts tests/e2e/fake-model.ts tests/e2e/app.spec.ts
git commit -m "test: add end-to-end coverage for chat flow"
```

---

## Task 15: 第一份计划的交付验收

**Files:**

- 无新增源码；本任务只做验证、必要的小幅修正与文档提交。

- [ ] **Step 1: 全量自动化验证**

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
- `test:e2e` 5 个用例全部通过。

如果任何一步失败，先修复再继续，不要带着失败进入下一份计划。

- [ ] **Step 2: 手工冒烟清单**

用 `npm run dev` 启动开发模式，逐项确认：

1. 首次启动（删除 `%APPDATA%/AI Chat` 或指定新的 `AI_CHAT_DATA_DIR`）自动打开设置弹窗，未配置模型时输入区提示「请先在设置中添加模型」。
2. 新增模型配置：填写名称、Base URL、模型 ID、API Key，保存后列表出现该项并标记「默认」。
3. 编辑配置时 API Key 输入框显示掩码，留空保存不覆盖原密钥。
4. 「测试连接」对可用服务显示成功，对错误密钥显示 HTTP 状态提示。
5. 关闭设置后，标题栏模型下拉可切换配置；切换后新建会话使用新配置。
6. 新建对话、输入多行文本，Enter 发送、Shift+Enter 换行；流式输出逐字出现，结束后光标消失。
7. 生成中点击「停止生成」，消息保留已输出内容并显示「已停止」。
8. 助手消息的「复制」「重新生成」可用；用户消息的「编辑并重发」会截断其后消息并重新请求。
9. 侧栏可收起与展开；收起后图标按钮仍有 `aria-label`，悬浮可见标题。
10. 重命名会话后标题立即更新；删除会话需二次确认。
11. 完全退出应用再启动，会话列表、消息内容、侧栏折叠状态、默认模型均保留。
12. 把 Base URL 改为一个不可达地址后发送消息，错误提示落在助手消息内，应用不崩溃。
13. 删除当前默认配置后，默认项自动切换到剩余第一项；删除全部配置后设置弹窗保持打开并显示空态。

- [ ] **Step 3: 对照设计文档自审**

逐条核对，全部满足才进入 Plan B：

| 设计文档条目 | 本计划落点 | 结论 |
| --- | --- | --- |
| 2.1 技术栈 Electron + React + TypeScript | Task 1 | 覆盖 |
| 2.3 数据目录结构与原子写入 | Task 3、Task 4 | 覆盖 |
| 3 数据模型（Conversation / ChatMessage / ModelProfile） | Task 1 共享类型、Task 3、Task 4 | 覆盖 |
| 4.2 会话 CRUD 与删除联动 | Task 4、Task 9、Task 10 | 覆盖（记忆目录联动在 Task 4 已按目录删除实现） |
| 5 流式请求、错误映射与超时 | Task 5、Task 6 | 覆盖 |
| 5 上下文裁剪 12,000 预算 | Task 7 | 覆盖（记忆段在 Plan C 接入） |
| 6.1 自定义 media:// 协议 | Task 8、Task 9 | 覆盖 |
| 7.1 渲染层状态（多会话流式隔离） | Task 10、Task 12 | 覆盖 |
| 8.1 布局与侧栏 | Task 10 | 覆盖 |
| 8.2 消息渲染与消息级操作 | Task 11、Task 12 | 覆盖（图片、表情包分支在 Plan B） |
| 8.3 输入区（发送、换行、停止、无配置提示） | Task 12 | 覆盖（Emoji 浮层、`/image ` 前缀在 Plan B） |
| 8.4 设置弹窗（对话模型页） | Task 13 | 覆盖（生图/人格/表情包页在 Plan B） |
| 8.6 视觉 token | Task 1、Task 10、Task 11 | 覆盖 |
| 8.7 无障碍（aria-label、焦点陷阱、Esc） | Task 10、Task 13 | 覆盖 |
| 9 测试策略 | Task 2–14 | 覆盖（记忆与打包测试在 Plan C） |
| 12 验收标准中与对话相关部分 | Task 14、本任务 Step 2 | 覆盖 |

同时确认以下一致性约束仍然成立：

- 主进程是唯一写盘方，渲染层不直接访问文件系统。
- 渲染层只拿 `apiKeyMasked`，明文密钥不进入渲染进程。
- 全局同时只允许一个生成任务，文本与生图共用该锁。
- 事件通道名为 `chat:delta` / `chat:done` / `chat:error`，与 Plan B、Plan C 保持一致。

- [ ] **Step 4: 提交计划文档**

```powershell
git add docs/superpowers/plans/2026-10-18-ai-chat-foundation-and-chat.md
git commit -m "docs: add foundation and chat implementation plan"
```

Plan A 到此结束。下一步执行 `2026-10-18-ai-chat-persona-sticker-image.md`。
