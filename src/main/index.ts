import { app, BrowserWindow, Menu, protocol, net, session, shell, safeStorage } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { ChatService } from './chat/service'
import { DiaryService } from './diary/service'
import { DiaryStore } from './diary/store'
import { registerIpc } from './ipc'
import { resolveMediaPath } from './media'
import { exportMemoryArchive } from './memory/archive'
import { MemoryExtractor } from './memory/extractor'
import { rebuildMemoryIndex } from './memory/rebuild'
import { MemoryStore } from './memory/store'
import type { MemoryArchiveResult, MemoryRebuildResult } from '../shared/types'
import { cleanupStaleTmp, ensureDir } from './storage/fs'
import { ConfigStore } from './storage/config'
import { ConversationRepo } from './storage/conversations'
import { StickerService } from './stickers/service'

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
  const builtinStickersDir = app.isPackaged
    ? join(process.resourcesPath, 'resources', 'stickers', 'builtin')
    : join(app.getAppPath(), 'resources', 'stickers', 'builtin')

  await ensureDir(dataDir)
  await ensureDir(stickersDir)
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
      builtinStickers: builtinStickersDir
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
    chatService,
    stickerService: new StickerService(stickersDir, builtinStickersDir, configStore),
    memoryStore,
    diaryService,
    imagesRoot: imagesDir,
    getWindow: () => mainWindow,
    exportArchive,
    rebuildIndex,
    onTurnComplete: (conversationId, personaId) => {
      memoryExtractor.schedule(conversationId, personaId)
    }
  })

  createWindow()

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

  mainWindow.on('ready-to-show', () => {
    mainWindow?.show()
    // 从集成终端（VS Code / Trae）等带隐藏启动信息的进程启动时，
    // 系统会忽略首次 ShowWindow，这里补一次，避免窗口一直不出现
    setTimeout(() => {
      if (!mainWindow) return
      mainWindow.show()
      mainWindow.focus()
    }, 150)
  })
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
