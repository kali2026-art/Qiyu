# 语音朗读（TTS）功能设计

日期：2026-10-26
状态：已实现（2026-10-28 修订：新增音色设计模型、修正风格控制写法、补充音色试听）

## 1. 背景与目标

当前 AI 回复只有文字与表情包两个通道。桌面端与 QQ 端都缺少「听得见」的反馈，人格的表达力被限制在文本里。

本功能接入小米 MiMo TTS，为每条 AI 回复补一条语音：

- **桌面端**：文字下方渲染 QQ 同款语音条（播放键 + 波形 + 时长），点击才播放，不自动播
- **QQ 端**：先发文字（含表情包），再追加一条语音消息
- **长回复**：超过阈值（默认 120 字）只发文字，不发语音
- **音色与语气挂在人格上**：音色和风格提示是人格的一部分，在人格设置里配置，切人格即换声音；未配置的人格回落到 `mimo_default`
- **两种音色来源**：`mimo-v2.5-tts` 用官方预置音色；`mimo-v2.5-tts-voicedesign` 用一段文字描述生成音色（适用于预置音色表达不出来的声线，如幼女声）

## 2. 非目标

- 不做用户语音输入（STT）
- 不做语音克隆（`mimo-v2.5-tts-voiceclone` 需要音频样本上传，暂不接入）
- 不做流式边播（一次合成完整 wav 再播放）
- 不做自动连播、播放列表
- 不改变现有对话、记忆、日记、表情包链路
- 不做语音导出/下载按钮

## 3. 数据模型

### 3.1 配置

```ts
export interface VoiceConfig {
  enabled: boolean          // 总开关，false 时桌面与 QQ 都不合成
  baseUrl: string           // 默认 https://api.xiaomimimo.com/v1
  model: string             // 默认 mimo-v2.5-tts
  apiKeyEnc?: string        // safeStorage 加密后的 base64
  qqEnabled: boolean        // 默认 true，QQ 是否追加语音
  maxChars: number          // 默认 120，超过只发文字
}

export interface VoiceConfigView extends Omit<VoiceConfig, 'apiKeyEnc'> {
  apiKeyMasked: string
  configured: boolean
}

export interface VoiceConfigInput extends Omit<VoiceConfig, 'apiKeyEnc'> {
  apiKey?: string           // 留空表示不修改已存密钥
}

export interface PersonaVoice {
  voice: string             // 预置音色；空串表示回落到 FALLBACK_VOICE；voicedesign 模型下不生效
  styleHint: string         // 风格提示（预置音色）/ 音色描述（voicedesign），空串表示不传
}

export interface Persona {
  id: string
  name: string
  description: string
  systemPrompt: string
  builtin: boolean
  voice?: PersonaVoice      // 人格音色，随人格走
}

export const VOICE_PRESETS = ['mimo_default', '冰糖', '茉莉', '苏打', '白桦', 'Mia', 'Chloe', 'Milo', 'Dean'] as const
export const FALLBACK_VOICE = 'mimo_default'
// 官方可用的语音模型；模型 ID 仍是自由文本，可按需填自定义模型
export const VOICE_MODELS = [
  { id: 'mimo-v2.5-tts', label: '预置音色' },
  { id: 'mimo-v2.5-tts-voicedesign', label: '音色设计' }
] as const
export function isVoiceDesignModel(model: string): boolean {
  return model.trim().toLowerCase().includes('voicedesign')
}
// voicedesign 未填写描述时的兜底描述，避免整条语音链路静默失败
export const DEFAULT_VOICE_DESIGN = '温柔亲切的年轻女声，吐字清晰，语速适中'
// 「音色预设」= 受支持的音色 + 风格提示 的组合（官方音色表里没有风格类音色）
export interface VoiceStylePreset {
  id: string
  label: string
  voice: string
  styleHint: string
}
export const VOICE_STYLE_PRESETS: VoiceStylePreset[] = [
  { id: 'loli', label: '萝莉音', voice: '茉莉', styleHint: '清脆、灵动、带点顽皮的幼年女声' }
]
export const DEFAULT_VOICE_CONFIG: VoiceConfig = {
  enabled: false,
  baseUrl: 'https://api.xiaomimimo.com/v1',
  model: 'mimo-v2.5-tts',
  qqEnabled: true,
  maxChars: 120
}
```

- `PersonaInput` 增加可选 `voice`，自定义人格的音色随人格一起存进 `config.personas`
- `BUILTIN_PERSONAS` 每人一句编译期默认音色（`general: mimo_default`、`writer: 白桦`、`coder: 苏打`、`companion: 茉莉`、`brainstorm: Mia`），风格提示按人格语气预设
- 内置人格不可整体修改（`savePersona` 拒绝），因此新增 `AppConfig.personaVoices: Record<string, PersonaVoice>` **只存内置人格的音色覆盖**
- `getAllPersonas()` 返回时把音色合并进 `Persona.voice`：内置 = 覆盖表 ?? 内置默认；自定义 = 自身字段 ?? 内置空值
- 语音页不再维护一张人格列表，音色配置入口就在人格设置里

### 3.2 消息

```ts
export interface VoiceAttachment {
  file: string      // voice/ 下的文件名，如 '3f2a....wav'
  duration: number  // 秒，保留一位小数
  voice: string     // 实际使用的音色
  text: string      // 实际朗读的清洗后文本
}
```

`ChatMessage` 新增可选 `voice?: VoiceAttachment`。历史消息不带该字段，保持兼容。

## 4. 主进程

### 4.1 `src/main/voice/service.ts`

```ts
interface VoiceServiceDeps {
  config: ConfigStore
  voiceDir: string
  cacheLimit?: number   // 默认 200
}

class VoiceService {
  isReady(): boolean
  resolveProfile(personaId: string | null): PersonaVoice   // 已合并覆盖、默认与空值回退
  async synthesize(input: { text: string; personaId: string | null }): Promise<VoiceAttachment>
  async preview(profile: PersonaVoice): Promise<VoiceAttachment>   // 人格页试听，不落消息
  async test(input?: VoiceConfigInput): Promise<{ ok: boolean; message: string; sampleUrl?: string }>
  async prune(): Promise<void>
}
```

`resolveProfile` 的结果只取决于 `configStore.getPersona(personaId)?.voice`：`voice` 为空串时用 `FALLBACK_VOICE`，`styleHint` 为空串时不传。`personaId` 为空（例如历史会话）时直接用 `FALLBACK_VOICE`。

`synthesize` / `preview` / `test` 都先经过 `effectiveVoice(model, voice)` 归一：`isVoiceDesignModel(model)` 为真时音色一律置空串（voicedesign 不接受 `voice` 字段，音色完全由描述决定），否则取 `voice.trim() || FALLBACK_VOICE`。

**文本清洗**（`src/main/voice/text.ts`，纯函数，便于单测）：

1. 删除 `[sticker:...]` 标记
2. 删除代码块与行内代码
3. Markdown 标题、加粗、斜体、链接、列表符号还原为纯文本
4. 折叠连续空白与换行
5. 去掉 URL 与孤立标点行
6. 结果为空 → 抛出 `AppError('voice_empty', '没有可朗读的文字')`

**请求**：

```
POST {baseUrl}/chat/completions
api-key: {apiKey}
```

预置音色（`mimo-v2.5-tts`）：

```json
{
  "model": "mimo-v2.5-tts",
  "messages": [
    { "role": "user", "content": "{styleHint}" },        // 有风格提示时才发送
    { "role": "assistant", "content": "{text}" }
  ],
  "audio": { "format": "wav", "voice": "{voice}" }
}
```

音色设计（`mimo-v2.5-tts-voicedesign`）：

```json
{
  "model": "mimo-v2.5-tts-voicedesign",
  "messages": [
    { "role": "user", "content": "{styleHint || DEFAULT_VOICE_DESIGN}" },   // 必填，即音色定义
    { "role": "assistant", "content": "{text}" }
  ],
  "audio": { "format": "wav" }                                              // 不能带 voice
}
```

- **朗读文本必须放 `assistant`，风格/音色描述放 `user`** —— 这是官方支持的写法。早期版本用的 `<style>…</style>` 包裹在官方文档中并不存在，已废弃（此前风格提示可能从未生效）。
- voicedesign 的描述建议 1–4 句，避免互相矛盾的特征与「加混响」这类后期处理词；描述为空时用 `DEFAULT_VOICE_DESIGN` 兜底。
- 解析 `choices[0].message.audio.data`（base64），失败抛 `AppError('voice', ...)`
- 超时 60s（TTS 比文字慢）
- 不做流式，`pcm16` 只在流式时需要

**缓存**：

- key = `sha1([model, voice, styleHint, text].join('\u0000'))`，其中 `voice` 是 `effectiveVoice` 归一后的值（voicedesign 恒为空串，避免同一描述因音色不同重复合成）
- 文件 `%APPDATA%\ai-chat\voice\<key>.wav`；命中直接返回，不重复计费
- 时长从 wav `fmt ` + `data` chunk 解析：`dataSize / byteRate`，保留一位小数；解析失败按 `48_000` 字节/秒估算
- `prune()`：按 mtime 保留最近 `cacheLimit` 个文件，启动时调用一次，失败只记日志

### 4.2 媒体协议

- `MediaRoots` 新增 `voice: voiceDir`
- `resolveMediaPath` 新增 `voice` host：只允许单段文件名，扩展名限 `.wav` / `.mp3`
- 渲染层新增 `voiceUrl(voice)` → `media://voice/<encodeURIComponent(file)>`
- **CSP 补充 `media-src 'self' media:`**（现在只有 `img-src`，`<audio>` 会被 `default-src 'self'` 拦下）

### 4.3 ConfigStore

沿用 `stickerCaption` 的写法新增：

- `normalizeVoiceConfig(raw)` / `normalizePersonaVoice(raw)` / `normalizePersonaVoices(raw)`
- `getVoiceSecret(): { baseUrl; model; apiKey } | null`
- `getVoiceView(): VoiceConfigView`
- `saveVoiceConfig(input): Promise<VoiceConfigView>`
- `savePersonaVoice(personaId, input: PersonaVoice)`：内置人格写 `config.personaVoices`；自定义人格直接改 `config.personas[i].voice`
- `savePersona()` 落库时保留 `input.voice`（归一化后）
- `duplicatePersona()` 复制音色

`defaultConfig()` 与 `normalizeConfig()` 都要补 `voice` 与 `personaVoices`，自定义人格补 `voice` 默认值，保证旧 `config.json` 反序列化后不丢配置。

### 4.4 启动接线

`bootstrap()` 创建 `voiceDir = join(dataDir, 'voice')`，`ensureDir`，构造 `VoiceService` 并注入 `registerIpc` 与 `QqService`；启动后 `void voiceService.prune()`。

## 5. IPC / preload / AppApi

| 通道 | 入参 | 返回 |
| --- | --- | --- |
| `voice:saveConfig` | `VoiceConfigInput` | `VoiceConfigView` |
| `voice:savePersonaVoice` | `{ personaId, voice, styleHint }` | `Persona`（带合并后的 `voice`） |
| `voice:test` | `VoiceConfigInput \| undefined` | `{ ok, message, sampleUrl? }` |
| `voice:preview` | `PersonaVoice` | `VoiceAttachment`（人格页试听，不写回消息） |
| `voice:synthesize` | `{ conversationId, messageId }` | `VoiceAttachment` |

`voice:synthesize` 在主进程内：读会话消息 → 校验 `role === 'assistant'`、`status === 'done'`、文本非空 → 取该消息的 `personaId`（回落到会话人格）→ 调 `VoiceService.synthesize` → 把 `voice` 写回消息并落库 → 返回 attachment。缓存命中时几乎无延迟。

`config:get` 返回的 `config.voice` 已是 `VoiceConfigView`，前端无需额外拉取。

## 6. 渲染层

### 6.1 触发时机

`chatStore` 在 `onChatDone` 里，文字落定后：

```
if (config.voice.enabled && plainLength(content) > 0 && plainLength(content) <= config.voice.maxChars)
  → voicePending[messageId] = true
  → window.api.synthesizeVoice(conversationId, messageId)
  → 成功：patchMessage({ voice })
  → 失败：静默清除 pending，不弹错
```

- `plainLength` 复用文本清洗（共享函数放 `src/shared/voice.ts`，主进程与渲染层共用）
- `aborted` / `error` 的消息不合成
- 「重新生成」生成新的 assistant 消息 id，天然重新合成
- 切换会话不影响进行中的合成：完成后按 `messageId` 精确 patch

### 6.2 语音条 `src/renderer/src/components/VoiceBar.tsx`

- 外观：胶囊形，左侧三角播放/暂停键，中间 3 根波形柱（播放时依次起伏），右侧时长 `3″`
- 宽度随时长增长：`min(220, 96 + duration * 6)px`
- 交互：点击播放/暂停；同一时刻只允许一条语音在播（模块级 `activeAudio`，切换时暂停上一条）；`ended` 后复位
- 无障碍：`aria-label="播放语音，时长 3 秒"`，播放中改为「暂停语音」
- 位置：`MessageItem` 助手文本块之后、操作按钮之前
- 生成中：显示灰色小胶囊「语音生成中…」，不可点击
- 只有 `message.voice` 存在时才渲染播放器；语音关闭或超长时不显示任何语音元素

### 6.3 设置页

`SettingsTab` 新增 `'voice'`，Tab 列表加「语音朗读」，列在「外观壁纸」之前。

`src/renderer/src/components/settings/VoiceTab.tsx`：

- **服务配置**：启用开关、Base URL、模型（自由文本输入 + 「模型预设」两个按钮：`预置音色` / `音色设计`，下方文案随模型切换）、API Key（密码框 + 掩码占位）
- **试听**：调 `voice:test`，成功后用 `VoiceBar` 同款播放器播放返回的 URL；失败显示错误文案
- **QQ**：追加语音开关、字数阈值（数字输入，30–500）
- 底部「保存」按钮：`saveVoiceConfig` 后 `reloadConfig()`
- 不再放人格列表；音色配置移到人格设置

`src/renderer/src/components/settings/PersonasTab.tsx`：

- 自定义人格编辑弹窗新增「语音」分组：音色下拉（`VOICE_PRESETS`，首项「默认（mimo_default）」映射空串）+ 风格提示输入，随 `savePersona` 一起提交
- 内置人格卡片新增可编辑的「音色」行：下拉 + 风格输入，改动即时调 `voice:savePersonaVoice`（名称与人格设定仍保持只读）
- 人格列表每行显示当前音色，便于一眼看出谁是什么声音
- **音色预设**：一排按钮（来自 `VOICE_STYLE_PRESETS`，目前是「萝莉音」），点击同时写入 `voice` 与 `styleHint`，用于快速套用「受支持音色 + 风格提示」的组合
- **试听音色**：调 `voice:preview` 合成当前表单的音色，返回后直接播放；未启用语音或未配置密钥时按钮禁用并提示原因
- **音色设计模型下的语义切换**（`isVoiceDesignModel(config.voice.model)` 为真时）：
  - 音色下拉禁用并提示「当前模型由描述生成音色，这里的选择不生效」
  - 「风格提示」标签改为「音色描述」，placeholder 改为描述式示例
  - 人格侧栏副标题优先展示描述文本，没有描述时显示「默认音色」

## 7. QQ 端

`QqServiceDeps` 增加 `voiceService`。`runTurn()` 在文字发送成功之后：

```
if (config.voice.enabled && config.voice.qqEnabled && plainLength(turn.content) <= config.voice.maxChars) {
  try {
    const voice = await voiceService.synthesize({ text: turn.content, personaId })
    const bytes = await readFile(join(voiceDir, voice.file))
    await client.sendPrivate / sendGroup(id, [{ type: 'record', data: { file: `base64://${bytes}` } }])
  } catch (error) {
    log('QQ 语音发送失败，已跳过', error)
  }
}
```

- 语音用 base64 传递，避免本地中文路径在 NapCat 侧解析失败；NapCat 会自动转 silk
- 语音在文字之后发送，顺序稳定；`enqueue` 已按目标串行
- 任一步失败只记日志，不影响 `handled` 计数
- `personaId` 取会话的人格（`repo.get(conversationId).personaId`）

## 8. 错误与降级

| 场景 | 桌面 | QQ |
| --- | --- | --- |
| 未配置 API Key / 未启用 | 不显示语音元素 | 只发文字 |
| 回复超过阈值 | 不显示语音元素 | 只发文字 |
| TTS 请求失败 | 静默，文字正常 | 只发文字，记日志 |
| wav 写入失败 | 静默 | 只发文字，记日志 |
| 消息已中止/失败 | 不合成 | 不合成 |

不弹全局错误条，不重试。

## 9. 测试

新增单测：

- `voice/text.test.ts`：sticker 标记、代码块、Markdown、URL、空白、超长截断
- `voice/wav.test.ts`：正常 wav 头解析、异常头回退估算
- `storage/config.voice.test.ts`：旧配置归一化补默认值、密钥掩码、非法 Base URL 拒绝、内置音色覆盖与自定义人格音色的读写
- `voice/profile.test.ts`：内置人格取覆盖值、无覆盖取内置默认、自定义人格取自身音色、空音色回落 `FALLBACK_VOICE`
- `voice-preview.test.ts`：试听请求体（user 承载风格 / assistant 承载朗读文本）、voicedesign 用 user 承载音色描述且不传 `voice`、描述为空时用 `DEFAULT_VOICE_DESIGN`、缓存命中不重复请求
- `personas/validate.test.ts` 补充：`voice` 归一化、非法值丢弃
- `media.test.ts` 补充：`voice` host 合法文件名、子目录与非法扩展名拒绝
- `settings-dialog.test.tsx` 补充：音色预设填充、试听按钮禁用条件、voicedesign 下音色下拉禁用且出现「音色描述」

验证命令：`npm run typecheck`、`npm run test`、`npm run build`。完成后需完全重启应用，因为运行的是 `out/main/index.js`。

## 10. 影响范围

新增：

- `src/main/voice/{service,text,wav,profile}.ts`
- `src/shared/voice.ts`（清洗与长度判定，主进程/渲染层共用）
- `src/renderer/src/components/VoiceBar.tsx`
- `src/renderer/src/components/settings/VoiceTab.tsx`
- `src/renderer/src/lib/voiceUrl.ts`

修改：

- `src/shared/types.ts`
- `src/main/storage/config.ts`
- `src/main/media.ts`
- `src/main/ipc.ts`
- `src/preload/index.ts`
- `src/main/index.ts`（voiceDir、CSP、注入）
- `src/main/qq/service.ts`
- `src/renderer/src/stores/chatStore.ts`
- `src/renderer/src/components/MessageItem.tsx`
- `src/main/personas/builtin.ts`（每个内置人格补默认音色）
- `src/main/personas/validate.ts`（`voice` 归一化）
- `src/renderer/src/components/settings/PersonasTab.tsx`
- `src/renderer/src/components/SettingsDialog.tsx`
- `tests/unit/voice-preview.test.ts`（新增：试听请求体与 voicedesign 分流）
- `tests/component/settings-dialog.test.tsx`（补充：音色预设、试听按钮、voicedesign 语义）
- `App.tsx`（透传 voice 相关 props）

## 11. 变更记录

- 2026-10-26：初版（仅 `mimo-v2.5-tts` 预置音色）
- 2026-10-28：
  - 接入 `mimo-v2.5-tts-voicedesign`，`PersonaVoice.voice` 在该模型下失效，音色完全由 `styleHint` 描述决定
  - 风格控制写法由自拟的 `<style>…</style>` 改为官方支持的「`user` 消息承载风格/音色描述 + `assistant` 消息承载朗读文本」
  - 新增 `VOICE_MODELS` / `isVoiceDesignModel` / `DEFAULT_VOICE_DESIGN` / `VOICE_STYLE_PRESETS`（「萝莉音」= 茉莉 + 幼女声描述）
  - 新增 `VoiceService.preview` 与 `voice:preview` 通道，人格页可试听当前音色
