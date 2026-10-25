import {
  app,
  BrowserWindow,
  Menu,
  nativeImage,
  protocol,
  net,
  session,
  shell,
  safeStorage
} from 'electron'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { ChatService } from './chat/service'
import { TurnService } from './chat/turn'
import { DiaryService } from './diary/service'
import { DiaryStore } from './diary/store'
import { registerIpc } from './ipc'
import { resolveMediaPath } from './media'
import { exportMemoryArchive } from './memory/archive'
import { MemoryExtractor } from './memory/extractor'
import { rebuildMemoryIndex } from './memory/rebuild'
import { MemoryStore } from './memory/store'
import { QqService } from './qq/service'
import type {
  MemoryArchiveResult,
  MemoryRebuildResult,
  WallpaperSelection
} from '../shared/types'
import { findWallpaperPreset } from '../shared/wallpapers'
import { cleanupStaleTmp, ensureDir } from './storage/fs'
import { ConfigStore } from './storage/config'
import { ConversationRepo } from './storage/conversations'
import { StickerService } from './stickers/service'
import { WallpaperService, type WallpaperImageCodec } from './wallpaper/service'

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

  // 去掉 Windows/Linux 的原生菜单栏，改用渲染层自定义标题条
  if (process.platform !== 'darwin') Menu.setApplicationMenu(null)

  const dataDir = process.env.AI_CHAT_DATA_DIR ?? app.getPath('userData')
  const imagesDir = join(dataDir, 'images')
  const stickersDir = join(dataDir, 'stickers')
  const wallpapersDir = join(dataDir, 'wallpapers')
  // 内置表情目录：dev / 打包两种布局不同，按顺序取第一个真实存在的
  const builtinStickerCandidates = [
    // dev：out/main → 项目根目录
    join(__dirname, '../../resources/stickers/builtin'),
    join(app.getAppPath(), 'resources', 'stickers', 'builtin'),
    // 打包：extraResources 把 resources 复制到 process.resourcesPath/resources
    join(process.resourcesPath, 'resources', 'stickers', 'builtin'),
    join(process.resourcesPath, 'stickers', 'builtin')
  ]
  const builtinStickersDir =
    builtinStickerCandidates.find((dir) => existsSync(dir)) ??
    builtinStickerCandidates[0]

  await ensureDir(dataDir)
  await ensureDir(stickersDir)
  await ensureDir(wallpapersDir)
  await cleanupStaleTmp(dataDir, 24 * 60 * 60 * 1000)

  const configStore = new ConfigStore(dataDir, {
    isEncryptionAvailable: () => safeStorage.isEncryptionAvailable(),
    encryptString: (text) => safeStorage.encryptString(text),
    decryptString: (buffer) => safeStorage.decryptString(buffer)
  })
  await configStore.load()

  const repo = new ConversationRepo(dataDir)
  await repo.init()

  const memoryStore = new MemoryStore(dataDir)
  const chatService = new ChatService()
  const diaryStore = new DiaryStore(dataDir)
  const exportArchive = (): Promise<MemoryArchiveResult> =>
    exportMemoryArchive({ dataDir, memoryStore, repo, configStore })
  const rebuildIndex = (): Promise<MemoryRebuildResult> =>
    rebuildMemoryIndex({ dataDir, memoryStore, repo, configStore })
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
    onArchive: exportArchive,
    onError: (error) => {
      console.error('记忆抽取失败', error)
    }
  })

  const diaryService = new DiaryService({
    store: diaryStore,
    repo,
    configStore,
    chatService,
    onUpdated: (personaId) => {
      mainWindow?.webContents.send('diary:updated', { personaId })
    },
    onError: (error) => {
      console.error('日记生成失败', error)
    }
  })

  void exportArchive().catch((error) => {
    console.error('记忆档案导出失败', error)
  })

  protocol.handle('media', async (request) => {
    const filePath = resolveMediaPath(request.url, {
      images: imagesDir,
      stickers: stickersDir,
      builtinStickers: builtinStickersDir,
      wallpapers: wallpapersDir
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

  const wallpaperService = new WallpaperService(
    wallpapersDir,
    configStore,
    repo,
    nativeWallpaperCodec
  )

  const tintTitleBar = (selection: WallpaperSelection | null): void => {
    if (process.platform !== 'win32' || !mainWindow) return
    mainWindow.setTitleBarOverlay({
      color: resolveTitleBarColor(selection, wallpaperService, configStore),
      symbolColor: '#4a4137',
      height: 40
    })
  }

  const stickerService = new StickerService(
    stickersDir,
    builtinStickersDir,
    configStore
  )

  const emit = (channel: string, payload: unknown): void => {
    mainWindow?.webContents.send(channel, payload)
  }

  const turnService = new TurnService({
    configStore,
    repo,
    chatService,
    stickerService,
    memoryStore,
    diaryService,
    emit,
    onTurnComplete: (conversationId, personaId) => {
      memoryExtractor.schedule(conversationId, personaId)
    }
  })

  const qqService = new QqService({
    dataDir,
    configStore,
    repo,
    turnService,
    stickerService,
    emit,
    onStatus: (status) => emit('qq:status', status),
    log: (message, error) => {
      console.error(message, error)
    }
  })

  registerIpc({
    configStore,
    repo,
    turnService,
    qqService,
    stickerService,
    wallpaperService,
    tintTitleBar,
    memoryStore,
    diaryService,
    imagesRoot: imagesDir,
    getWindow: () => mainWindow,
    exportArchive,
    rebuildIndex
  })

  createWindow()

  // 配置启用时启动 QQ 通道；失败只记录状态，不影响主窗口使用
  void qqService.restart()

  app.on('will-quit', () => {
    void qqService.stop(false)
  })

  // 启动后补写缺失的日记，失败只记录日志，不阻塞使用
  void diaryService.backfill().then(
    ({ generated, failed }) => {
      if (generated > 0 || failed > 0) {
        console.log(`日记补写完成：生成 ${generated} 篇，失败 ${failed} 篇`)
      }
    },
    (error) => {
      console.error('日记补写失败', error)
    }
  )

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
}

function createWindow(): void {
  const isMac = process.platform === 'darwin'

  mainWindow = new BrowserWindow({
    width: 1100,
    height: 760,
    minWidth: 900,
    minHeight: 600,
    show: false,
    backgroundColor: '#ece2d1',
    titleBarStyle: 'hidden',
    ...(isMac
      ? { trafficLightPosition: { x: 14, y: 13 } }
      : {
          titleBarOverlay: {
            // 与标题条右上角环境光底色对齐（暖粉），避免系统按钮区出现色块
            color: '#f3d4ca',
            symbolColor: '#4a4137',
            height: 40
          }
        }),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  // 从集成终端（VS Code / Trae）等带隐藏启动信息的进程启动时，
  // 系统会忽略首次 ShowWindow，且 ready-to-show 在 dev 模式下可能不触发，
  // 这里多加几个兜底时机，确保窗口一定会显示出来
  const revealWindow = (): void => {
    if (!mainWindow || mainWindow.isDestroyed() || mainWindow.isVisible()) return
    mainWindow.show()
    mainWindow.focus()
  }

  mainWindow.on('ready-to-show', () => {
    revealWindow()
    setTimeout(revealWindow, 150)
  })
  mainWindow.webContents.on('did-finish-load', revealWindow)
  setTimeout(revealWindow, 3000)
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

const WARM_TITLEBAR = { r: 243, g: 212, b: 202 }
const FALLBACK_TITLEBAR = '#f3d4ca'

const nativeWallpaperCodec: WallpaperImageCodec = {
  async normalize(file, maxEdge) {
    const image = nativeImage.createFromPath(file)
    if (image.isEmpty()) return null

    let target = image
    const { width, height } = image.getSize()
    const longest = Math.max(width, height)
    if (longest > maxEdge) {
      const ratio = maxEdge / longest
      target = image.resize({
        width: Math.max(1, Math.round(width * ratio)),
        height: Math.max(1, Math.round(height * ratio)),
        quality: 'good'
      })
    }

    return hasAlphaChannel(target)
      ? { data: target.toPNG(), extension: '.png' }
      : { data: target.toJPEG(90), extension: '.jpg' }
  }
}

function hasAlphaChannel(image: Electron.NativeImage): boolean {
  const bitmap = image.toBitmap()
  for (let index = 3; index < bitmap.length; index += 4 * 37) {
    if (bitmap[index] < 255) return true
  }
  return false
}

function resolveTitleBarColor(
  selection: WallpaperSelection | null,
  service: WallpaperService,
  config: ConfigStore
): string {
  if (!selection) return FALLBACK_TITLEBAR

  let sampled: { r: number; g: number; b: number } | null = null
  if (selection.source === 'preset') {
    const preset = findWallpaperPreset(selection.ref)
    sampled = preset ? hexToRgb(preset.overlay) : null
  } else {
    const file = service.resolveFileById(selection.ref)
    sampled = file ? sampleImageColor(file) : null
  }
  if (!sampled) return FALLBACK_TITLEBAR

  const scrim = config.getWallpaperConfig().settings.scrim
  return rgbToHex(mixColor(sampled, WARM_TITLEBAR, scrim + 0.3))
}

function sampleImageColor(file: string): { r: number; g: number; b: number } | null {
  const image = nativeImage.createFromPath(file)
  if (image.isEmpty()) return null
  const bitmap = image.resize({ width: 8, height: 8, quality: 'good' }).toBitmap()
  let r = 0
  let g = 0
  let b = 0
  const pixels = Math.floor(bitmap.length / 4)
  if (pixels === 0) return null
  for (let index = 0; index < pixels; index += 1) {
    const offset = index * 4
    b += bitmap[offset]
    g += bitmap[offset + 1]
    r += bitmap[offset + 2]
  }
  return {
    r: Math.round(r / pixels),
    g: Math.round(g / pixels),
    b: Math.round(b / pixels)
  }
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const value = hex.replace('#', '')
  return {
    r: parseInt(value.slice(0, 2), 16),
    g: parseInt(value.slice(2, 4), 16),
    b: parseInt(value.slice(4, 6), 16)
  }
}

function mixColor(
  from: { r: number; g: number; b: number },
  to: { r: number; g: number; b: number },
  weight: number
): { r: number; g: number; b: number } {
  const ratio = Math.min(1, Math.max(0, weight))
  return {
    r: Math.round(from.r + (to.r - from.r) * ratio),
    g: Math.round(from.g + (to.g - from.g) * ratio),
    b: Math.round(from.b + (to.b - from.b) * ratio)
  }
}

function rgbToHex(color: { r: number; g: number; b: number }): string {
  const toHex = (value: number): string => value.toString(16).padStart(2, '0')
  return `#${toHex(color.r)}${toHex(color.g)}${toHex(color.b)}`
}
