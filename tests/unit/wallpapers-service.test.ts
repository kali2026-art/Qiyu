import { existsSync } from 'node:fs'
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type {
  WallpaperAsset,
  WallpaperConfig,
  WallpaperSelection
} from '../../src/shared/types'
import {
  DEFAULT_WALLPAPER_SETTINGS,
  WALLPAPER_IMPORT_MAX_BYTES,
  WALLPAPER_NAME_MAX
} from '../../src/shared/types'
import {
  WallpaperService,
  type WallpaperImageCodec,
  type WallpaperUsageRepo
} from '../../src/main/wallpaper/service'

const PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
)

class MemoryConfig {
  assets: WallpaperAsset[] = []
  defaultSelection: WallpaperSelection | null = null

  getWallpaperConfig(): WallpaperConfig {
    return {
      defaultSelection: this.defaultSelection,
      settings: { ...DEFAULT_WALLPAPER_SETTINGS },
      assets: this.assets.map((asset) => ({ ...asset }))
    }
  }

  async saveWallpaperAssets(assets: WallpaperAsset[]): Promise<void> {
    this.assets = assets.map((asset) => ({ ...asset }))
  }
}

class MemoryRepo implements WallpaperUsageRepo {
  counts = new Map<string, number>()

  async countWallpaperUsage(assetId: string): Promise<number> {
    return this.counts.get(assetId) ?? 0
  }
}

const codec: WallpaperImageCodec = {
  async normalize(file, maxEdge) {
    expect(maxEdge).toBe(2560)
    if (basename(file) === 'broken.png') return null
    return { data: PNG_BYTES, extension: '.webp' }
  }
}

let root: string
let userDir: string
let sourceDir: string
let config: MemoryConfig
let repo: MemoryRepo
let service: WallpaperService

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'ai-chat-wallpapers-'))
  userDir = join(root, 'wallpapers')
  sourceDir = join(root, 'source')
  await mkdir(userDir, { recursive: true })
  await mkdir(sourceDir, { recursive: true })
  config = new MemoryConfig()
  repo = new MemoryRepo()
  service = new WallpaperService(userDir, config, repo, codec)
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

async function writeSource(name: string, bytes: Buffer = PNG_BYTES): Promise<string> {
  const file = join(sourceDir, name)
  await writeFile(file, bytes)
  return file
}

async function importOne(name: string): Promise<WallpaperAsset> {
  const result = await service.import([await writeSource(name)])
  expect(result.errors).toEqual([])
  return result.imported[0]
}

describe('WallpaperService', () => {
  it('导入图片时写入缩放后的副本并登记资产', async () => {
    const result = await service.import([await writeSource('暖色.png')])

    expect(result.errors).toEqual([])
    expect(result.imported).toHaveLength(1)
    const asset = result.imported[0]
    expect(asset.name).toBe('暖色')
    expect(asset.file.endsWith('.webp')).toBe(true)
    const target = join(userDir, asset.file)
    expect(existsSync(target)).toBe(true)
    expect((await readFile(target)).equals(PNG_BYTES)).toBe(true)
    expect(config.getWallpaperConfig().assets).toEqual([asset])
    expect((await readdir(userDir)).some((name) => name.endsWith('.tmp'))).toBe(false)
  })

  it('从文件名派生名称并压缩空白', async () => {
    const asset = await importOne('我的  壁纸.png')
    expect(asset.name).toBe('我的 壁纸')
  })

  it('把过长的名称截断到 24 个字符', async () => {
    const asset = await importOne('一二三四五六七八九十一二三四五六七八九十一二三四五六七八九十.png')
    expect(Array.from(asset.name)).toHaveLength(WALLPAPER_NAME_MAX)
  })

  it('重名时自动追加序号', async () => {
    const first = join(sourceDir, 'one')
    const second = join(sourceDir, 'two')
    await mkdir(first)
    await mkdir(second)
    await copyFile(await writeSource('暖色.png'), join(first, '暖色.png'))
    await copyFile(join(first, '暖色.png'), join(second, '暖色.png'))

    const result = await service.import([
      join(first, '暖色.png'),
      join(second, '暖色.png')
    ])

    expect(result.errors).toEqual([])
    expect(result.imported.map((asset) => asset.name)).toEqual(['暖色', '暖色2'])
  })

  it('接受大写扩展名', async () => {
    const result = await service.import([await writeSource('暖色.PNG')])
    expect(result.errors).toEqual([])
    expect(result.imported[0].name).toBe('暖色')
  })

  it('拒绝超过 20MB 的文件', async () => {
    const file = await writeSource(
      'big.png',
      Buffer.alloc(WALLPAPER_IMPORT_MAX_BYTES + 1)
    )
    const result = await service.import([file])

    expect(result.imported).toEqual([])
    expect(result.errors).toEqual([
      { file: 'big.png', message: '文件超过 20MB 限制' }
    ])
    expect(config.getWallpaperConfig().assets).toEqual([])
  })

  it('拒绝不支持的扩展名', async () => {
    const result = await service.import([await writeSource('a.bmp')])

    expect(result.imported).toEqual([])
    expect(result.errors).toEqual([
      { file: 'a.bmp', message: '仅支持 PNG、JPG、WebP 格式' }
    ])
  })

  it('缺失文件时记录错误并继续处理其余文件', async () => {
    const ok = await writeSource('ok.png')
    const result = await service.import([join(sourceDir, 'missing.png'), ok])

    expect(result.imported.map((asset) => asset.name)).toEqual(['ok'])
    expect(result.errors).toEqual([
      { file: 'missing.png', message: '文件不存在' }
    ])
  })

  it('图片无法解析时记录错误', async () => {
    const result = await service.import([await writeSource('broken.png')])

    expect(result.imported).toEqual([])
    expect(result.errors).toEqual([
      { file: 'broken.png', message: '无法解析该图片' }
    ])
    expect(config.getWallpaperConfig().assets).toEqual([])
  })

  it('删除未被引用的壁纸时同时删除文件', async () => {
    const asset = await importOne('暖色.png')

    await service.delete(asset.id)

    expect(config.getWallpaperConfig().assets).toEqual([])
    expect(existsSync(join(userDir, asset.file))).toBe(false)
    expect(service.resolve(asset.id)).toBeNull()
  })

  it('默认壁纸引用时拒绝删除', async () => {
    const asset = await importOne('暖色.png')
    config.defaultSelection = { source: 'file', ref: asset.id }

    await expect(service.delete(asset.id)).rejects.toThrow(
      '该壁纸正被 1 个对话使用，请先解除引用'
    )
    expect(config.getWallpaperConfig().assets).toHaveLength(1)
    expect(existsSync(join(userDir, asset.file))).toBe(true)
  })

  it('统计默认选择与会话引用后拒绝删除', async () => {
    const asset = await importOne('暖色.png')
    config.defaultSelection = { source: 'file', ref: asset.id }
    repo.counts.set(asset.id, 2)

    await expect(service.delete(asset.id)).rejects.toThrow(
      '该壁纸正被 3 个对话使用，请先解除引用'
    )
  })

  it('预设默认壁纸不影响文件壁纸的删除', async () => {
    const asset = await importOne('暖色.png')
    config.defaultSelection = { source: 'preset', ref: 'dawn' }

    await service.delete(asset.id)
    expect(service.list()).toEqual([])
  })

  it('删除不存在的壁纸时报错', async () => {
    await expect(service.delete('missing')).rejects.toThrow('壁纸不存在')
  })

  it('resolveFileById 返回绝对路径', async () => {
    const asset = await importOne('暖色.png')

    expect(service.resolveFileById(asset.id)).toBe(join(userDir, asset.file))
    expect(service.resolveFileById('missing')).toBeNull()
  })

  it('重命名时压缩空白并保留文件信息', async () => {
    const asset = await importOne('暖色.png')

    const updated = await service.rename(asset.id, '  海边  日落  ')

    expect(updated.name).toBe('海边 日落')
    expect(updated.file).toBe(asset.file)
    expect(updated.createdAt).toBe(asset.createdAt)
    expect(service.resolve(asset.id)?.name).toBe('海边 日落')
  })

  it('重命名时去掉方括号与换行并截断过长名称', async () => {
    const asset = await importOne('暖色.png')

    expect((await service.rename(asset.id, '[新]\n名字')).name).toBe('新名字')
    const long = await service.rename(
      asset.id,
      '一二三四五六七八九十一二三四五六七八九十一二三四五六七八九十'
    )
    expect(Array.from(long.name)).toHaveLength(WALLPAPER_NAME_MAX)
  })

  it('重命名保持原名不追加序号，重名时追加序号', async () => {
    const first = await importOne('暖色.png')
    const second = await importOne('海边.png')

    expect((await service.rename(first.id, '暖色')).name).toBe('暖色')
    expect((await service.rename(second.id, '暖色')).name).toBe('暖色2')
  })

  it('重命名拒绝空名称', async () => {
    const asset = await importOne('暖色.png')

    await expect(service.rename(asset.id, '   ')).rejects.toThrow('名称不能为空')
  })

  it('重命名不存在的壁纸时报错', async () => {
    await expect(service.rename('missing', '名字')).rejects.toThrow('壁纸不存在')
  })

  it('usage 汇总默认选择与会话引用', async () => {
    const first = await importOne('暖色.png')
    const second = await importOne('海边.png')
    config.defaultSelection = { source: 'file', ref: first.id }
    repo.counts.set(second.id, 2)

    await expect(service.usage()).resolves.toEqual({
      [first.id]: 1,
      [second.id]: 2
    })
  })
})
