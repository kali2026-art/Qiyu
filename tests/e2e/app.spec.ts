import { expect, test } from '@playwright/test'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { makePng, startFakeImage, type FakeImage } from './fake-image'
import { startFakeModel, type FakeModel } from './fake-model'
import {
  closeApp,
  configureImageProfile,
  configureModel,
  launchApp,
  readConversations,
  readMemoryFiles,
  waitForConversation,
  waitForMemoryItems,
  type LaunchedApp
} from './helpers'

let fake: FakeModel | null = null
let image: FakeImage | null = null
let launched: LaunchedApp | null = null
let stickerDir: string | null = null

test.afterEach(async () => {
  if (launched) await closeApp(launched.app, launched.dataDir)
  if (fake) await fake.close()
  if (image) await image.close()
  if (stickerDir) await rm(stickerDir, { recursive: true, force: true })
  launched = null
  fake = null
  image = null
  stickerDir = null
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
  await expect(launched.page.getByLabel('选择模型')).toContainText('本地假模型')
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

test('生图完整流程并落盘', async () => {
  const fakeModel = await startFakeModel({ chunks: ['收到。'], delayMs: 10 })
  fake = fakeModel
  const fakeImage = await startFakeImage({ delayMs: 3000 })
  image = fakeImage

  launched = await launchApp()
  const { page, dataDir } = launched
  await configureModel(page, fakeModel.baseUrl)
  await configureImageProfile(page, fakeImage.baseUrl)

  await page.getByLabel('新建对话').click()
  const imageModeButton = page.getByRole('button', { name: '生图', exact: true })
  await imageModeButton.click()
  await expect(imageModeButton).toHaveAttribute('aria-pressed', 'true')

  await page.getByLabel('消息输入').fill('一只白猫')
  await page.getByLabel('消息输入').press('Enter')

  await expect(page.getByTestId('image-skeleton')).toBeVisible()
  await expect(page.getByRole('progressbar', { name: '生图进度' })).toBeVisible()

  const trigger = page.getByRole('button', { name: '查看图片 一只白猫' })
  await expect(trigger).toBeVisible({ timeout: 20_000 })
  await expect(page.getByText('sdwebui · 512×512')).toBeVisible()

  const picture = page.getByRole('img', { name: '一只白猫' })
  expect(
    await picture.evaluate((node) => (node as HTMLImageElement).naturalWidth)
  ).toBe(512)

  const conversation = await waitForConversation(
    dataDir,
    (item) =>
      item.messages.some(
        (message) =>
          message.role === 'assistant' &&
          message.kind === 'image' &&
          message.status === 'done'
      )
  )

  const assistant = conversation.messages.find((message) => message.role === 'assistant')
  expect(assistant?.kind).toBe('image')

  const attachment = assistant?.images?.[0]
  expect(attachment).toMatchObject({ provider: 'sdwebui', width: 512, height: 512 })
  expect(attachment?.file).toBeTruthy()
  expect(
    (await stat(join(dataDir, 'images', conversation.id, attachment!.file))).isFile()
  ).toBe(true)
})

test('停止生图保留停止状态', async () => {
  const fakeModel = await startFakeModel({ chunks: ['收到。'], delayMs: 10 })
  fake = fakeModel
  const fakeImage = await startFakeImage({ delayMs: 8000 })
  image = fakeImage

  launched = await launchApp()
  const { page, dataDir } = launched
  await configureModel(page, fakeModel.baseUrl)
  await configureImageProfile(page, fakeImage.baseUrl)

  await page.getByLabel('新建对话').click()
  await page.getByRole('button', { name: '生图', exact: true }).click()
  await page.getByLabel('消息输入').fill('一只白猫')
  await page.getByLabel('消息输入').press('Enter')

  const skeleton = page.getByTestId('image-skeleton')
  await expect(skeleton).toBeVisible()
  await skeleton.getByRole('button', { name: '停止生成' }).click()

  await expect(page.getByText('已停止')).toBeVisible({ timeout: 15_000 })
  await expect(page.getByRole('button', { name: '重试' })).toBeVisible()
  await expect(page.getByRole('button', { name: /查看图片/ })).toHaveCount(0)
  await expect.poll(() => fakeImage.interrupted(), { timeout: 10_000 }).toBe(true)

  const conversation = await waitForConversation(
    dataDir,
    (item) =>
      item.messages.some(
        (message) =>
          message.role === 'assistant' &&
          message.kind === 'image' &&
          message.status === 'aborted'
      )
  )

  const assistant = conversation.messages.find((message) => message.role === 'assistant')
  expect(assistant?.images).toEqual([])
})

test('/image 前缀按生图处理', async () => {
  const fakeModel = await startFakeModel({ chunks: ['收到。'], delayMs: 10 })
  fake = fakeModel
  const fakeImage = await startFakeImage({ delayMs: 2000 })
  image = fakeImage

  launched = await launchApp()
  const { page, dataDir } = launched
  await configureModel(page, fakeModel.baseUrl)
  await configureImageProfile(page, fakeImage.baseUrl)

  await page.getByLabel('新建对话').click()
  const chatModeButton = page.getByRole('button', { name: '对话', exact: true })
  await expect(chatModeButton).toHaveAttribute('aria-pressed', 'true')

  await page.getByLabel('消息输入').fill('/image 小雨中的街道')
  await page.getByLabel('消息输入').press('Enter')

  await expect(page.getByLabel('我的消息')).toContainText('小雨中的街道')
  await expect(page.getByLabel('我的消息')).not.toContainText('/image')
  await expect(
    page.getByLabel('我的消息').getByText('生图', { exact: true })
  ).toBeVisible()
  await expect.poll(() => fakeImage.requests[0]?.prompt).toBe('小雨中的街道')

  await expect(
    page.getByRole('button', { name: '查看图片 小雨中的街道' })
  ).toBeVisible({ timeout: 20_000 })

  const conversation = await waitForConversation(
    dataDir,
    (item) =>
      item.messages.some(
        (message) =>
          message.role === 'assistant' &&
          message.kind === 'image' &&
          message.status === 'done'
      )
  )

  const userMessage = conversation.messages.find((message) => message.role === 'user')
  expect(userMessage).toMatchObject({ kind: 'image', content: '小雨中的街道' })
})

test('切换人格后注入系统提示', async () => {
  const fakeModel = await startFakeModel({ chunks: ['你好。'], delayMs: 10 })
  fake = fakeModel
  launched = await launchApp()
  const { page, dataDir } = launched
  await configureModel(page, fakeModel.baseUrl)
  await page.getByLabel('新建对话').click()

  const personaSelect = page.getByLabel('选择人格')
  await personaSelect.click()
  await page.getByRole('option', { name: '编程搭子', exact: true }).click()
  await expect(personaSelect).toContainText('编程搭子')

  await page.getByLabel('消息输入').fill('你好')
  await page.getByLabel('消息输入').press('Enter')
  await expect(page.getByLabel('助手消息')).toContainText('你好。')

  const conversation = await waitForConversation(
    dataDir,
    (item) =>
      item.personaId === 'builtin:coder' &&
      item.messages.some(
        (message) => message.role === 'assistant' && message.status === 'done'
      )
  )

  expect(conversation.messages.map((message) => message.role)).not.toContain('system')

  const chatRequest = fakeModel.requests.find((request) => request.stream !== false)
  expect(chatRequest?.messages[0]?.role).toBe('system')
  expect(chatRequest?.messages[0]?.content).toContain('软件工程师')
})

test('导入并发送表情包', async () => {
  const fakeModel = await startFakeModel({ chunks: ['收到。'], delayMs: 10 })
  fake = fakeModel

  const dir = await mkdtemp(join(tmpdir(), 'ai-chat-sticker-'))
  stickerDir = dir
  const stickerPath = join(dir, '开心.png')
  await writeFile(stickerPath, makePng(64, 64))

  launched = await launchApp()
  const { page, dataDir, app } = launched
  await configureModel(page, fakeModel.baseUrl)

  await app.evaluate(
    ({ dialog }, filePath) => {
      ;(dialog as unknown as { showOpenDialog: () => Promise<unknown> }).showOpenDialog =
        async () => ({ canceled: false, filePaths: [filePath] })
    },
    stickerPath
  )

  await page.getByLabel('打开设置').click()
  const dialog = page.getByRole('dialog', { name: '设置' })
  await dialog.getByRole('tab', { name: '表情包' }).click()
  await dialog.getByRole('button', { name: '导入表情包' }).click()

  await expect(dialog.getByText('已导入 1 个表情包')).toBeVisible()
  await expect(dialog.getByRole('button', { name: '删除 开心' })).toBeVisible()
  await dialog.getByRole('button', { name: '关闭设置' }).click()

  await page.getByLabel('新建对话').click()
  await page.getByRole('button', { name: '表情与表情包' }).click()
  await page.getByRole('tab', { name: '表情包' }).click()
  await page.getByRole('button', { name: '发送表情包 开心' }).click()

  await expect(page.getByLabel('我的消息').getByRole('img', { name: '开心' })).toBeVisible()

  const conversation = await waitForConversation(
    dataDir,
    (item) =>
      item.messages.some((message) => message.role === 'user' && message.kind === 'sticker')
  )

  const userMessage = conversation.messages.find((message) => message.kind === 'sticker')
  expect(userMessage).toMatchObject({ content: '开心' })
  expect(userMessage?.sticker).toMatchObject({ name: '开心', source: 'user' })
})

test('助手回复中的表情标记渲染为图片', async () => {
  const fakeModel = await startFakeModel({
    chunks: ['收到 ', '[sticker:微笑]'],
    delayMs: 20
  })
  fake = fakeModel
  launched = await launchApp()
  const { page } = launched
  await configureModel(page, fakeModel.baseUrl)
  stickerDir = await mkdtemp(join(tmpdir(), 'ai-chat-sticker-reply-'))
  const stickerPath = join(stickerDir, '微笑.png')
  await writeFile(stickerPath, makePng(64, 64))
  await launched.app.evaluate(({ dialog }, filePath) => {
    ;(dialog as unknown as { showOpenDialog: () => Promise<unknown> }).showOpenDialog =
      async () => ({ canceled: false, filePaths: [filePath] })
  }, stickerPath)
  await page.getByLabel('打开设置').click()
  const settings = page.getByRole('dialog', { name: '设置' })
  await settings.getByRole('tab', { name: '表情包' }).click()
  await settings.getByRole('button', { name: '导入表情包' }).click()
  await expect(settings.getByText('已导入 1 个表情包')).toBeVisible()
  await settings.getByRole('button', { name: '关闭设置' }).click()

  await page.getByLabel('新建对话').click()
  await page.getByLabel('消息输入').fill('发个表情')
  await page.getByLabel('消息输入').press('Enter')

  const assistant = page.getByLabel('助手消息')
  await expect(assistant).toContainText('收到')
  await expect(assistant.getByRole('img', { name: '表情包 微笑' })).toHaveCount(1)
  await expect(assistant).not.toContainText('[sticker:')
})

test('对话结束后自动抽取记忆并注入下一轮', async () => {
  const fakeModel = await startFakeModel({
    chunks: ['记住了。'],
    delayMs: 10,
    completion: JSON.stringify([
      { kind: 'core', content: '用户叫小林' },
      { kind: 'detail', content: '正在学习 React' }
    ])
  })
  fake = fakeModel
  launched = await launchApp()
  const { page, dataDir } = launched
  await configureModel(page, fakeModel.baseUrl)

  await page.getByLabel('新建对话').click()
  await page
    .getByLabel('消息输入')
    .fill('我叫小林，最近正在学习 React，想请你帮我制定一份学习计划，最好能从基础概念开始详细讲解。')
  await page.getByLabel('消息输入').press('Enter')
  await expect(page.getByLabel('助手消息')).toContainText('记住了。')

  const file = await waitForMemoryItems(
    dataDir,
    (item) => item.personaKey === '__none__' && item.data.items.length === 2
  )

  expect(file.data).toMatchObject({ personaId: null })
  expect(file.data.items).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ kind: 'core', content: '用户叫小林', source: 'auto' }),
      expect.objectContaining({ kind: 'detail', content: '正在学习 React', source: 'auto' })
    ])
  )
  expect(file.data.items.every((item) => item.enabled)).toBe(true)

  await page.getByLabel('消息输入').fill('接着讲')
  await page.getByLabel('消息输入').press('Enter')

  await expect
    .poll(() => fakeModel.requests.filter((request) => request.stream !== false).length)
    .toBeGreaterThanOrEqual(2)

  const chatRequests = fakeModel.requests.filter((request) => request.stream !== false)
  const second = chatRequests[1]
  expect(second.messages[0]?.role).toBe('system')
  expect(second.messages[0]?.content).toContain('用户叫小林')
  expect(second.messages[0]?.content).toContain('正在学习 React')

  await launched.app.close()
  launched = await launchApp(dataDir)

  await launched.page.getByLabel('打开记忆', { exact: true }).click()
  const drawer = launched.page.getByRole('dialog', {
    name: '本会话当前人格的记忆'
  })
  await expect(drawer.getByText('用户叫小林', { exact: true })).toBeVisible()
  await expect(drawer.getByText('正在学习 React', { exact: true })).toBeVisible()
})

test('记忆按人格隔离', async () => {
  const fakeModel = await startFakeModel({
    chunks: ['好的。'],
    delayMs: 10,
    completion: JSON.stringify([{ kind: 'core', content: '偏好 TypeScript' }])
  })
  fake = fakeModel
  launched = await launchApp()
  const { page, dataDir } = launched
  await configureModel(page, fakeModel.baseUrl)

  await page.getByLabel('新建对话').click()
  await page.getByLabel('选择人格').click()
  await page.getByRole('option', { name: '编程搭子', exact: true }).click()
  await expect(page.getByLabel('选择人格')).toContainText('编程搭子')

  await page
    .getByLabel('消息输入')
    .fill('我在项目里只用 TypeScript，请记住这个偏好，后面都用 TS 回答我。')
  await page.getByLabel('消息输入').press('Enter')
  await expect(page.getByLabel('助手消息')).toContainText('好的。')

  await waitForMemoryItems(
    dataDir,
    (item) => item.personaKey === 'builtin_3a_coder' && item.data.items.length === 1
  )

  await page.getByLabel('选择人格').click()
  await page.getByRole('option', { name: '文字编辑', exact: true }).click()
  await expect(page.getByLabel('选择人格')).toContainText('文字编辑')

  await page.getByLabel('打开记忆', { exact: true }).click()
  const drawer = page.getByRole('dialog', { name: '本会话当前人格的记忆' })
  await expect(
    drawer.getByText('每轮对话结束后，值得留下的内容会自动整理到这里。')
  ).toBeVisible()
  await drawer.getByLabel('关闭记忆').click()

  await page
    .getByLabel('消息输入')
    .fill('请帮我把这段话改得更简洁一些，原文是：今天天气非常好，我们一起去公园散步吧，希望改完之后更通顺。')
  await page.getByLabel('消息输入').press('Enter')
  await expect(page.getByLabel('助手消息').last()).toContainText('好的。')

  await waitForMemoryItems(
    dataDir,
    (item) => item.personaKey === 'builtin_3a_writer' && item.data.items.length === 1
  )

  const files = await readMemoryFiles(dataDir)
  const coder = files.find((item) => item.personaKey === 'builtin_3a_coder')
  expect(coder?.data.items).toHaveLength(1)
  expect(files.every((item) => item.conversationId)).toBe(true)
})

test('手动添加、编辑、停用、删除与清空记忆', async () => {
  const fakeModel = await startFakeModel({ chunks: ['收到。'], delayMs: 10 })
  fake = fakeModel
  launched = await launchApp()
  const { page } = launched
  await configureModel(page, fakeModel.baseUrl)

  await page.getByLabel('新建对话').click()
  await page.getByLabel('打开记忆', { exact: true }).click()
  const drawer = page.getByRole('dialog', { name: '本会话当前人格的记忆' })
  await expect(drawer).toBeVisible()

  await drawer.getByLabel('添加一条记忆').fill('我住在杭州')
  await drawer.getByRole('button', { name: '添加', exact: true }).click()
  await expect(drawer.getByText('我住在杭州', { exact: true })).toBeVisible()
  await expect(drawer.getByText('手动添加', { exact: true })).toBeVisible()

  await drawer.getByLabel('编辑记忆：我住在杭州').click()
  await drawer.getByLabel('编辑记忆内容').fill('我住在杭州西湖区')
  await drawer.getByRole('button', { name: '保存', exact: true }).click()
  await expect(drawer.getByText('我住在杭州西湖区', { exact: true })).toBeVisible()

  await drawer.getByLabel('停用记忆：我住在杭州西湖区').click()
  await expect(drawer.getByLabel('启用记忆：我住在杭州西湖区')).toBeVisible()

  await drawer.getByLabel('删除记忆：我住在杭州西湖区').click()
  await expect(drawer.getByText('我住在杭州西湖区', { exact: true })).toHaveCount(0)

  await drawer.getByLabel('添加一条记忆').fill('第二条记忆')
  await drawer.getByRole('button', { name: '添加', exact: true }).click()
  await expect(drawer.getByText('第二条记忆', { exact: true })).toBeVisible()

  await drawer.getByRole('button', { name: '清空记忆' }).click()
  await drawer.getByRole('button', { name: '确认清空' }).click()
  await expect(
    drawer.getByText('每轮对话结束后，值得留下的内容会自动整理到这里。')
  ).toBeVisible()
})

test('记忆抽屉导出 Markdown 档案', async () => {
  const fakeModel = await startFakeModel({ chunks: ['收到。'], delayMs: 10 })
  fake = fakeModel
  launched = await launchApp()
  const { page, dataDir } = launched
  await configureModel(page, fakeModel.baseUrl)

  await page.getByLabel('新建对话').click()
  await page.getByLabel('打开记忆', { exact: true }).click()
  const drawer = page.getByRole('dialog', { name: '本会话当前人格的记忆' })
  await drawer.getByLabel('添加一条记忆').fill('我住在杭州')
  await drawer.getByRole('button', { name: '添加', exact: true }).click()
  await expect(drawer.getByText('我住在杭州', { exact: true })).toBeVisible()

  await drawer.getByRole('button', { name: '导出档案' }).click()
  await expect(drawer.getByText(/已导出 \d+ 条记忆到/)).toBeVisible()

  const archive = join(dataDir, 'memory-archive')
  const meta = JSON.parse(
    await readFile(join(archive, '_meta.json'), 'utf8')
  ) as { itemCount: number }
  expect(meta.itemCount).toBe(1)

  const categorized = await readFile(
    join(archive, '未分类', '未分类.md'),
    'utf8'
  )
  expect(categorized).toContain('我住在杭州')

  const readme = await readFile(join(archive, 'README.md'), 'utf8')
  expect(readme).toContain('记忆条目：1 条')
})

test('删除会话同时删除记忆目录', async () => {
  const fakeModel = await startFakeModel({ chunks: ['收到。'], delayMs: 10 })
  fake = fakeModel
  launched = await launchApp()
  const { page, dataDir } = launched
  await configureModel(page, fakeModel.baseUrl)

  await page.getByLabel('新建对话').click()
  await page.getByLabel('消息输入').fill('记忆目录测试')
  await page.getByLabel('消息输入').press('Enter')
  await expect(page.getByLabel('助手消息')).toContainText('收到。')

  const conversation = await waitForConversation(dataDir, (item) =>
    item.messages.some((message) => message.role === 'user' && message.content === '记忆目录测试')
  )
  await mkdir(join(dataDir, 'memories', conversation.id), { recursive: true })

  page.on('dialog', (dialog) => void dialog.accept())
  await page.getByLabel('会话操作：记忆目录测试').click()
  await page.getByRole('button', { name: '删除', exact: true }).click()

  await expect
    .poll(
      async () =>
        stat(join(dataDir, 'memories', conversation.id)).then(
          () => true,
          () => false
        ),
      { timeout: 10_000 }
    )
    .toBe(false)
})
