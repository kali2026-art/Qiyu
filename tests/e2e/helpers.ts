import {
  _electron as electron,
  expect,
  type ElectronApplication,
  type Page
} from '@playwright/test'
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
