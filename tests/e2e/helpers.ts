import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page
} from '@playwright/test'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { Conversation, ConversationMemory } from '../../src/shared/types'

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
  const info = test.info()
  if (info.status !== info.expectedStatus) {
    // Electron 窗口由手动启动的 context 创建，需要在关闭应用前主动收集失败截图。
    for (const [index, page] of app.windows().entries()) {
      try {
        await info.attach(`failure-window-${index + 1}`, {
          body: await page.screenshot({ timeout: 5000 }),
          contentType: 'image/png'
        })
      } catch (error) {
        console.warn('收集失败截图时出错：', error)
      }
    }
  }
  try {
    await app.close()
  } finally {
    await rm(dataDir, { recursive: true, force: true })
  }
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
  await form.getByLabel('服务类型').click()
  await page.getByRole('option', { name: 'SD WebUI', exact: true }).click()
  await form.getByLabel('Base URL').fill(baseUrl)
  await form.getByLabel('宽度').fill(String(width))
  await form.getByLabel('高度').fill(String(height))
  await form.getByRole('button', { name: '保存生图配置' }).click()
  await expect(form.getByRole('status')).toHaveText('已保存')

  await dialog.getByRole('button', { name: '关闭设置' }).click()
  await expect(dialog).toBeHidden()
}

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
