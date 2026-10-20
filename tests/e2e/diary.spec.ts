import { expect, test } from '@playwright/test'
import { startFakeModel, type FakeModel } from './fake-model'
import { closeApp, configureModel, launchApp, type LaunchedApp } from './helpers'

let fake: FakeModel | null = null
let launched: LaunchedApp | null = null

test.afterEach(async () => {
  if (launched) await closeApp(launched.app, launched.dataDir)
  if (fake) await fake.close()
  launched = null
  fake = null
})

test('打开日记查看空状态并返回对话', async () => {
  fake = await startFakeModel()
  launched = await launchApp()
  const { page } = launched
  await configureModel(page, fake.baseUrl)

  await page.getByLabel('打开日记').click()

  await expect(page.getByRole('heading', { name: '日记' })).toBeVisible()
  await expect(
    page.getByText('还没有日记。聊过天后，这里会出现属于这个人格的日记。')
  ).toBeVisible()
  await expect(page.getByLabel('选择日记所属人格')).toHaveValue('__none__')

  await page.getByRole('button', { name: '返回对话' }).click()

  await expect(page.getByLabel('消息输入')).toBeVisible()
  await expect(page.getByRole('heading', { name: '日记' })).toHaveCount(0)
})
