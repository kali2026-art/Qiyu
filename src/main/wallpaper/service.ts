import { randomUUID } from 'node:crypto'
import { extname, join, basename } from 'node:path'
import { writeFile, rename, rm, stat } from 'node:fs/promises'
import type {
  WallpaperAsset,
  WallpaperConfig,
  WallpaperImportResult
} from '../../shared/types'
import {
  WALLPAPER_IMPORT_MAX_BYTES,
  WALLPAPER_MAX_EDGE,
  WALLPAPER_NAME_MAX
} from '../../shared/types'
import { KeyedQueue, ensureDir } from '../storage/fs'

const ALLOWED_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp'])

export interface WallpaperImageCodec {
  normalize(
    file: string,
    maxEdge: number
  ): Promise<{ data: Buffer; extension: string } | null>
}

export interface WallpaperConfigStore {
  getWallpaperConfig(): WallpaperConfig
  saveWallpaperAssets(assets: WallpaperAsset[]): Promise<void>
}

export interface WallpaperUsageRepo {
  countWallpaperUsage(assetId: string): Promise<number>
}

export class WallpaperService {
  private readonly queue = new KeyedQueue()

  constructor(
    private readonly userDir: string,
    private readonly config: WallpaperConfigStore,
    private readonly repo: WallpaperUsageRepo,
    private readonly codec: WallpaperImageCodec
  ) {}

  list(): WallpaperAsset[] {
    return this.config.getWallpaperConfig().assets
  }

  resolve(id: string): WallpaperAsset | null {
    return this.list().find((asset) => asset.id === id) ?? null
  }

  resolveFile(asset: WallpaperAsset): string {
    return join(this.userDir, asset.file)
  }

  resolveFileById(id: string): string | null {
    const asset = this.resolve(id)
    return asset ? this.resolveFile(asset) : null
  }

  async import(files: string[]): Promise<WallpaperImportResult> {
    await ensureDir(this.userDir)
    const imported: WallpaperAsset[] = []
    const errors: { file: string; message: string }[] = []

    for (const file of files) {
      const label = basename(file)
      try {
        const extension = extname(file).toLowerCase()
        if (!ALLOWED_EXTENSIONS.has(extension)) {
          throw new Error('仅支持 PNG、JPG、WebP 格式')
        }
        const info = await stat(file)
        if (!info.isFile()) throw new Error('不是有效的文件')
        if (info.size > WALLPAPER_IMPORT_MAX_BYTES) {
          throw new Error('文件超过 20MB 限制')
        }

        const normalized = await this.codec.normalize(file, WALLPAPER_MAX_EDGE)
        if (!normalized) throw new Error('无法解析该图片')

        const stored = `${randomUUID()}${normalized.extension}`
        const tmp = join(this.userDir, `${stored}.tmp`)
        await writeFile(tmp, normalized.data)
        await rename(tmp, join(this.userDir, stored))

        const asset: WallpaperAsset = {
          id: randomUUID(),
          name: this.uniqueName(this.deriveName(label)),
          file: stored,
          createdAt: Date.now()
        }
        await this.config.saveWallpaperAssets([...this.list(), asset])
        imported.push(asset)
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code
        const message =
          code === 'ENOENT'
            ? '文件不存在'
            : error instanceof Error
              ? error.message
              : '导入失败'
        errors.push({ file: label, message })
      }
    }

    return { imported, errors }
  }

  async rename(id: string, name: string): Promise<WallpaperAsset> {
    return this.queue.run('wallpapers', async () => {
      const asset = this.resolve(id)
      if (!asset) throw new Error('壁纸不存在')

      const cleaned = this.truncate(this.sanitizeName(name))
      if (!cleaned) throw new Error('名称不能为空')

      const next: WallpaperAsset = {
        ...asset,
        name: this.uniqueName(cleaned, id)
      }
      await this.config.saveWallpaperAssets(
        this.list().map((item) => (item.id === id ? next : item))
      )
      return next
    })
  }

  async usage(): Promise<Record<string, number>> {
    const entries = await Promise.all(
      this.list().map(
        async (asset) => [asset.id, await this.countUsage(asset.id)] as const
      )
    )
    return Object.fromEntries(entries)
  }

  async delete(id: string): Promise<void> {
    await this.queue.run('wallpapers', async () => {
      const asset = this.resolve(id)
      if (!asset) throw new Error('壁纸不存在')

      const usage = await this.countUsage(id)
      if (usage > 0) {
        throw new Error(`该壁纸正被 ${usage} 个对话使用，请先解除引用`)
      }

      await this.config.saveWallpaperAssets(
        this.list().filter((item) => item.id !== id)
      )
      await rm(this.resolveFile(asset), { force: true })
    })
  }

  private async countUsage(id: string): Promise<number> {
    const isDefault =
      this.config.getWallpaperConfig().defaultSelection?.source === 'file' &&
      this.config.getWallpaperConfig().defaultSelection?.ref === id
    return (isDefault ? 1 : 0) + (await this.repo.countWallpaperUsage(id))
  }

  private deriveName(fileName: string): string {
    const extension = extname(fileName)
    const base = fileName.slice(0, fileName.length - extension.length)
    return this.truncate(this.sanitizeName(base) || '壁纸')
  }

  private sanitizeName(value: string): string {
    return value
      .replace(/[[\]\r\n]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
  }

  private uniqueName(base: string, excludeId?: string): string {
    const taken = new Set(
      this.list()
        .filter((asset) => asset.id !== excludeId)
        .map((asset) => asset.name.toLowerCase())
    )
    if (!taken.has(base.toLowerCase())) return base

    for (let index = 2; index < 1000; index += 1) {
      const suffix = String(index)
      const head = this.truncate(base, WALLPAPER_NAME_MAX - suffix.length)
      const candidate = `${head}${suffix}`
      if (!taken.has(candidate.toLowerCase())) return candidate
    }

    return `${this.truncate(base, WALLPAPER_NAME_MAX - 4)}${Date.now() % 10000}`
  }

  private truncate(value: string, limit = WALLPAPER_NAME_MAX): string {
    return Array.from(value).slice(0, limit).join('')
  }
}
