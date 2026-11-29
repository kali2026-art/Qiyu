import { expect, test } from '@playwright/test'
import { closeApp, configureModel, launchApp, readMemoryFiles, type LaunchedApp } from './helpers'
import { startFakeModel, type FakeModel } from './fake-model'

let launched: LaunchedApp | null = null
let fake: FakeModel | null = null

test.afterEach(async () => {
  if (launched) await closeApp(launched.app, launched.dataDir)
  if (fake) await fake.close()
  launched = null
  fake = null
})

test('图谱从空会话新增记忆、筛选、切换布局与时间模拟', async () => {
  fake = await startFakeModel({ chunks: ['你好'] })
  launched = await launchApp()
  const { page, dataDir } = launched
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await configureModel(page, fake.baseUrl)
  await page.getByLabel('新建对话').click()
  await page.getByRole('button', { name: '打开记忆图谱' }).click()
  await expect(page.getByText('还没有可展示的记忆。')).toBeVisible()
  await page.getByRole('button', { name: '新增记忆', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '新增记忆' })
  await dialog.getByLabel('记忆内容').fill('我喜欢雨天喝咖啡')
  await dialog.getByRole('button', { name: '保存', exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(page.locator('.graph-map-stats')).toContainText('记忆 1')
  const files = await readMemoryFiles(dataDir)
  expect(files.some(file => file.data.items.some(item => item.content === '我喜欢雨天喝咖啡'))).toBe(true)

  await page.getByLabel('搜索记忆', { exact: true }).fill('不存在的内容')
  await expect(page.getByText('没有符合筛选条件的记忆。')).toBeVisible()
  await page.getByLabel('搜索记忆', { exact: true }).fill('咖啡')
  await expect(page.getByText('没有符合筛选条件的记忆。')).toBeHidden()
  await expect(page.locator('.graph-map-stats')).toContainText('可见 2')
  await page.getByRole('button', { name: '力导向布局' }).click()
  await expect(page.getByText('布局计算中…')).toBeHidden({ timeout: 15000 })
  await page.getByLabel('模拟时间（天）').fill('365')
  await expect(page.getByText('+365 天', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '重置时间' }).click()
  await expect(page.getByLabel('模拟时间（天）')).toHaveValue('0')
  await page.getByRole('button', { name: '清除筛选', exact: true }).click()
  await page.screenshot({ path: '.screenshots/review-memory-graph-real.png' })

  await page.getByRole('button', { name: '加载 1000+ 节点的演示数据' }).click()
  await expect(page.getByRole('button', { name: '新增记忆', exact: true })).toBeDisabled()
  await expect(page.getByText('布局计算中…')).toBeHidden({ timeout: 15000 })
  await page.screenshot({ path: '.screenshots/review-memory-graph-demo.png' })
  await page.getByRole('button', { name: '退出演示数据' }).click()
  await expect(page.locator('.graph-map-stats')).toContainText('记忆 1')
  await page.getByRole('button', { name: '关闭记忆图谱' }).click()
  await expect(page.getByRole('button', { name: '打开记忆', exact: true })).toContainText('记忆 1')
  expect(errors).toEqual([])
})

test('大图拖拽惯性、平滑缩放与减少动态效果', async () => {
  launched = await launchApp()
  const { page } = launched
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.getByRole('button', { name: '关闭设置' }).click()
  await page.getByRole('button', { name: '打开记忆图谱' }).click()
  await page.getByRole('button', { name: '加载 1000+ 节点的演示数据' }).click()
  await expect(page.locator('.graph-map-stats')).toContainText('1429')
  const canvas = page.getByLabel('记忆图谱画布')
  const bounds = await canvas.boundingBox()
  if (!bounds) throw new Error('画布没有尺寸')
  const snapshot = () => canvas.evaluate(element => {
    const pixels = (element as HTMLCanvasElement).toDataURL()
    // 只返回像素签名，失败报告不输出整张图片的 base64。
    let hash = 2166136261
    for (let index = 0; index < pixels.length; index++) {
      hash = Math.imul(hash ^ pixels.charCodeAt(index), 16777619)
    }
    return hash >>> 0
  })
  const expectSettled = async (): Promise<void> => {
    let previous = await snapshot()
    let stable = 0
    await expect.poll(async () => {
      const next = await snapshot()
      stable = next === previous ? stable + 1 : 0
      previous = next
      return stable
    }, { timeout: 5000, intervals: [150] }).toBeGreaterThanOrEqual(3)
  }
  // 等待首次适应视图完成，避免把入场过渡当成惯性。
  await page.waitForTimeout(500)
  const timing = page.evaluate(async () => {
    const samples: number[] = []
    const work: number[] = []
    const originalRaf = window.requestAnimationFrame.bind(window)
    window.requestAnimationFrame = callback => originalRaf(time => {
      const before = performance.now()
      callback(time)
      const cost = performance.now() - before
      if (cost > 0.5) work.push(cost)
    })
    const start = performance.now()
    let last = start
    await new Promise<void>(resolve => {
      const tick = (now: number): void => {
        samples.push(now - last)
        last = now
        if (now - start > 700) resolve()
        else requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    })
    window.requestAnimationFrame = originalRaf
    return { intervals: samples.sort((a, b) => a - b), work: work.sort((a, b) => a - b) }
  })
  await page.mouse.move(bounds.x + 35, bounds.y + bounds.height - 100)
  await page.mouse.down()
  for (let step = 1; step <= 36; step++) {
    await page.mouse.move(bounds.x + 35 + step * 4, bounds.y + bounds.height - 100 - step)
    await page.waitForTimeout(24)
  }
  await page.mouse.up()
  const release = await snapshot()
  await page.waitForTimeout(100)
  expect(await snapshot()).not.toBe(release)
  await expectSettled()
  const { intervals, work } = await timing
  console.log(`图谱拖拽：RAF P95 ${intervals[Math.floor(intervals.length * .95)].toFixed(1)}ms；绘制/动画回调 P95 ${(work[Math.floor(work.length * .95)] ?? 0).toFixed(1)}ms`)


  await page.mouse.wheel(0, -160)
  await page.waitForTimeout(90)
  const zooming = await snapshot()
  await page.waitForTimeout(300)
  expect(await snapshot()).not.toBe(zooming)
  await page.getByRole('button', { name: '适应视图' }).click()
  await page.waitForTimeout(450)
  await page.screenshot({ path: '.screenshots/graph-polished-cluster.png' })
  await page.getByRole('button', { name: '力导向布局' }).click()
  await expect(page.getByText('布局计算中…')).toBeHidden({ timeout: 15000 })
  await page.waitForTimeout(550)
  await page.screenshot({ path: '.screenshots/graph-polished-force.png' })

  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.mouse.move(bounds.x + 35, bounds.y + bounds.height - 100)
  await page.mouse.down({ button: 'middle' })
  await page.mouse.move(bounds.x + 100, bounds.y + bounds.height - 120, { steps: 8 })
  await page.mouse.up({ button: 'middle' })
  await page.waitForTimeout(100)
  const reduced = await snapshot()
  await page.waitForTimeout(150)
  expect(await snapshot()).toBe(reduced)
  expect(errors).toEqual([])
})
