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
  await expect(dialog.getByText('默认', { exact: true })).toBeVisible()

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
