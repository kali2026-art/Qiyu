// @vitest-environment jsdom
import type { ComponentProps } from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import SettingsDialog from '@renderer/components/SettingsDialog'
import { DEFAULT_QQ_CONFIG, DEFAULT_WALLPAPER_SETTINGS } from '@shared/types'
import type {
  ImageProfileView,
  ModelProfileView,
  Persona,
  Sticker,
  StickerCaptionConfigView,
  VoiceConfigView
} from '@shared/types'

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

const stickers: Sticker[] = [
  { id: 'user-1', name: '微笑', source: 'user', file: 'smile.png' }
]

const captionConfig: StickerCaptionConfigView = {
  enabled: true,
  baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
  model: 'qwen3-vl-plus',
  apiKeyMasked: '',
  configured: false
}

function setup(overrides: Partial<ComponentProps<typeof SettingsDialog>> = {}) {
  const voiceConfig: VoiceConfigView = {
    enabled: false,
    baseUrl: 'https://api.xiaomimimo.com/v1',
    model: 'mimo-v2.5-tts',
    qqEnabled: true,
    maxChars: 120,
    apiKeyMasked: '',
    configured: false
  }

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
    onSavePersonaVoice: vi
      .fn()
      .mockImplementation(async (_id: string, voice) => ({ ...personas[1], voice })),
    voiceConfig,
    onSaveVoiceConfig: vi.fn().mockResolvedValue(voiceConfig),
    onTestVoice: vi.fn().mockResolvedValue({
      ok: true,
      message: '试听已生成',
      sampleUrl: 'media://voice/sample.wav'
    }),
    onPreviewVoice: vi.fn().mockResolvedValue({
      ok: true,
      message: '试听已生成',
      sampleUrl: 'media://voice/preview.wav'
    }),
    stickers,
    onImportStickers: vi.fn().mockResolvedValue({ imported: [], errors: [] }),
    onImportStickersFolder: vi.fn().mockResolvedValue({ imported: [], errors: [] }),
    onRenameSticker: vi.fn().mockResolvedValue(stickers[0]),
    onDeleteSticker: vi.fn().mockResolvedValue(undefined),
    stickerCaption: captionConfig,
    stickerCaptionProgress: null,
    onCaptionSticker: vi.fn().mockResolvedValue(stickers[0]),
    onCaptionAllStickers: vi
      .fn()
      .mockResolvedValue({ total: 0, done: 0, failed: 0, errors: [] }),
    onUpdateStickerCaption: vi.fn().mockResolvedValue(stickers[0]),
    onSaveStickerCaptionConfig: vi.fn().mockResolvedValue(captionConfig),
    onTestStickerCaption: vi.fn().mockResolvedValue({ ok: true, message: '连接成功' }),
    wallpaperAssets: [],
    wallpaperSettings: DEFAULT_WALLPAPER_SETTINGS,
    wallpaperDefault: null,
    wallpaperConversation: null,
    wallpaperUsage: {},
    hasConversation: true,
    onImportWallpapers: vi.fn().mockResolvedValue({ imported: [], errors: [] }),
    onRenameWallpaper: vi.fn().mockResolvedValue({
      id: 'w1',
      name: '暖色',
      file: 'a.png',
      createdAt: 1
    }),
    onDeleteWallpaper: vi.fn().mockResolvedValue(undefined),
    onApplyConversationWallpaper: vi.fn().mockResolvedValue(undefined),
    onSetDefaultWallpaper: vi.fn().mockResolvedValue(undefined),
    onChangeWallpaperSettings: vi.fn(),
    onResetWallpaperSettings: vi.fn(),
    qqConfig: DEFAULT_QQ_CONFIG,
    qqStatus: {
      running: false,
      port: null,
      lastError: null,
      lastMessageAt: null,
      handled: 0,
      failed: 0
    },
    onSaveQqConfig: vi.fn().mockResolvedValue({
      running: true,
      port: 6700,
      lastError: null,
      lastMessageAt: null,
      handled: 0,
      failed: 0
    }),
    initialTab: 'models' as const,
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
      maxTokens: 2048,
      vision: false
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

  it('顶部七个标签可切换', async () => {
    const user = userEvent.setup()
    setup()

    expect(screen.getAllByRole('tab')).toHaveLength(7)
    expect(
      screen.getByRole('tab', { name: '对话模型' }).getAttribute('aria-selected')
    ).toBe('true')

    await user.click(screen.getByRole('tab', { name: '生图服务' }))

    expect(
      screen.getByRole('tab', { name: '生图服务' }).getAttribute('aria-selected')
    ).toBe('true')
    expect(screen.getByLabelText('生图配置表单')).not.toBeNull()
    expect(screen.queryByText('生图服务将在后续任务中实现。')).toBeNull()

    await user.click(screen.getByRole('tab', { name: '外观壁纸' }))

    expect(
      screen.getByRole('tab', { name: '外观壁纸' }).getAttribute('aria-selected')
    ).toBe('true')
    expect(screen.getByText('背景壁纸')).not.toBeNull()
  })

  it('生图配置保存尺寸、步数与采样器', async () => {
    const user = userEvent.setup()
    const props = setup()

    await user.click(screen.getByRole('tab', { name: '生图服务' }))
    await user.click(screen.getByText('新增配置'))

    await user.type(screen.getByLabelText('生图配置名称'), '本地 SD')
    await user.click(screen.getByLabelText('服务类型'))
    await user.click(screen.getByRole('option', { name: 'SD WebUI' }))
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
    await user.click(screen.getByLabelText('服务类型'))
    await user.click(screen.getByRole('option', { name: 'ComfyUI' }))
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

  it('人格页按当前音色与风格试听', async () => {
    const user = userEvent.setup()
    const props = setup({
      voiceConfig: {
        enabled: true,
        baseUrl: 'https://api.xiaomimimo.com/v1',
        model: 'mimo-v2.5-tts',
        qqEnabled: false,
        maxChars: 120,
        apiKeyMasked: 'sk-***',
        configured: true
      }
    })

    await user.click(screen.getByRole('tab', { name: '预设人格' }))
    await user.click(screen.getByText('通用助手'))
    await user.click(screen.getByText('试听音色'))

    await waitFor(() =>
      expect(props.onPreviewVoice).toHaveBeenCalledWith({ voice: '', styleHint: '' })
    )
    expect(await screen.findByLabelText('播放语音，时长 3 秒')).not.toBeNull()
  })

  it('语音未配置时试听按钮禁用', async () => {
    const user = userEvent.setup()
    setup()

    await user.click(screen.getByRole('tab', { name: '预设人格' }))
    await user.click(screen.getByText('通用助手'))

    const button = screen.getByText('试听音色') as HTMLButtonElement
    expect(button.disabled).toBe(true)
  })

  it('萝莉音预设填充音色与风格提示', async () => {
    const user = userEvent.setup()
    const props = setup()

    await user.click(screen.getByRole('tab', { name: '预设人格' }))
    await user.click(screen.getByText('通用助手'))
    await user.click(screen.getByText('萝莉音'))

    await waitFor(() =>
      expect(props.onSavePersonaVoice).toHaveBeenCalledWith(
        'builtin:general',
        expect.objectContaining({ voice: '茉莉' })
      )
    )
    expect((screen.getByLabelText('人格音色') as HTMLSelectElement).value).toBe(
      '茉莉'
    )
    expect(
      (screen.getByLabelText('语音风格提示') as HTMLInputElement).value
    ).toContain('顽皮')
  })

  it('voicedesign 模型下音色由描述生成', async () => {
    const user = userEvent.setup()
    setup({
      voiceConfig: {
        enabled: true,
        baseUrl: 'https://api.xiaomimimo.com/v1',
        model: 'mimo-v2.5-tts-voicedesign',
        qqEnabled: false,
        maxChars: 120,
        apiKeyMasked: 'sk-***',
        configured: true
      }
    })

    await user.click(screen.getByRole('tab', { name: '预设人格' }))
    await user.click(screen.getByText('通用助手'))

    expect((screen.getByLabelText('人格音色') as HTMLSelectElement).disabled).toBe(
      true
    )
    expect(screen.getByLabelText('音色描述')).not.toBeNull()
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
      systemPrompt: '你是一名严谨的工程师。',
      voice: { voice: '', styleHint: '' }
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

  it('表情包标签展示我的表情', async () => {
    const user = userEvent.setup()
    setup()

    await user.click(screen.getByRole('tab', { name: '表情包' }))

    expect(screen.getByText('我的表情')).not.toBeNull()
    expect(screen.getByAltText('微笑')).not.toBeNull()
  })
})
