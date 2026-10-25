import { randomUUID } from 'node:crypto'
import { copyFile, rename, rm, stat } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import type {
  Sticker,
  StickerCaption,
  StickerCaptionInput,
  StickerImportResult
} from '../../shared/types'
import {
  STICKER_IMPORT_MAX_BYTES,
  STICKER_NAME_MAX
} from '../../shared/types'
import { KeyedQueue, ensureDir } from '../storage/fs'
import { BUILTIN_STICKERS } from './builtin'

const ALLOWED_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp'])
const INVALID_NAME = /[[\]\r\n]/

function withCaption(sticker: Sticker, caption: StickerCaption): Sticker {
  return {
    ...sticker,
    description: caption.description,
    emotion: [...caption.emotion],
    scene: caption.scene,
    captionedAt: caption.captionedAt
  }
}

export interface StickerConfig {
  getStickers(): Sticker[]
  saveStickers(stickers: Sticker[]): Promise<void>
  getStickerCaptions(): Record<string, StickerCaption>
  getStickerCaption(id: string): StickerCaption | null
  saveStickerCaption(id: string, caption: StickerCaption): Promise<void>
  deleteStickerCaption(id: string): Promise<void>
}

export class StickerService {
  private readonly queue = new KeyedQueue()

  constructor(
    private readonly userDir: string,
    private readonly builtinDir: string,
    private readonly config: StickerConfig
  ) {}

  list(): Sticker[] {
    const captions = this.config.getStickerCaptions()
    return [...BUILTIN_STICKERS, ...this.config.getStickers()].map((sticker) => {
      const caption = captions[sticker.id]
      return caption ? withCaption(sticker, caption) : { ...sticker }
    })
  }

  resolve(id: string): Sticker | null {
    return this.list().find((sticker) => sticker.id === id) ?? null
  }

  resolveFile(sticker: Sticker): string {
    return sticker.source === 'builtin'
      ? join(this.builtinDir, sticker.file)
      : join(this.userDir, sticker.file)
  }

  hasCaption(id: string): boolean {
    return this.config.getStickerCaption(id) !== null
  }

  async saveCaption(id: string, input: StickerCaptionInput): Promise<Sticker> {
    const sticker = this.resolve(id)
    if (!sticker) throw new Error('表情包不存在')
    const caption: StickerCaption = {
      description: input.description,
      emotion: [...input.emotion],
      scene: input.scene,
      captionedAt: Date.now()
    }
    await this.queue.run('stickers', () =>
      this.config.saveStickerCaption(id, caption)
    )
    return withCaption(sticker, caption)
  }

  async import(files: string[]): Promise<StickerImportResult> {
    await ensureDir(this.userDir)
    const imported: Sticker[] = []
    const errors: { file: string; message: string }[] = []

    for (const file of files) {
      const label = basename(file)
      try {
        const extension = extname(file).toLowerCase()
        if (!ALLOWED_EXTENSIONS.has(extension)) {
          throw new Error('仅支持 PNG、JPG、GIF、WebP 格式')
        }
        const info = await stat(file)
        if (!info.isFile()) throw new Error('不是有效的文件')
        if (info.size > STICKER_IMPORT_MAX_BYTES) {
          throw new Error('文件超过 5MB 限制')
        }

        const stored = `${randomUUID()}${extension}`
        const tmp = join(this.userDir, `${stored}.tmp`)
        await copyFile(file, tmp)
        await rename(tmp, join(this.userDir, stored))

        const sticker: Sticker = {
          id: randomUUID(),
          name: this.uniqueName(this.deriveName(label)),
          source: 'user',
          file: stored
        }
        await this.config.saveStickers([...this.config.getStickers(), sticker])
        imported.push(sticker)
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

  async rename(id: string, rawName: string): Promise<Sticker> {
    return this.queue.run('stickers', async () => {
      const sticker = this.requireUserSticker(id)
      const name = rawName.trim()
      if (Array.from(name).length < 1 || Array.from(name).length > STICKER_NAME_MAX) {
        throw new Error('表情包名称需为 1–12 个字符')
      }
      if (INVALID_NAME.test(name)) {
        throw new Error('表情包名称不能包含 [ ] 或换行')
      }
      if (this.nameTaken(name, id)) {
        throw new Error('名称已存在')
      }

      const stickers = this.config
        .getStickers()
        .map((item) => (item.id === id ? { ...item, name } : item))
      await this.config.saveStickers(stickers)
      return { ...sticker, name }
    })
  }

  async delete(id: string): Promise<void> {
    await this.queue.run('stickers', async () => {
      const sticker = this.requireUserSticker(id)
      await this.config.saveStickers(
        this.config.getStickers().filter((item) => item.id !== id)
      )
      await this.config.deleteStickerCaption(id)
      await rm(this.resolveFile(sticker), { force: true })
    })
  }

  private requireUserSticker(id: string): Sticker {
    if (BUILTIN_STICKERS.some((sticker) => sticker.id === id)) {
      throw new Error('内置表情包不能修改或删除')
    }
    const sticker = this.config.getStickers().find((item) => item.id === id)
    if (!sticker) throw new Error('表情包不存在')
    return sticker
  }

  private deriveName(fileName: string): string {
    const extension = extname(fileName)
    const base = fileName.slice(0, fileName.length - extension.length)
    const cleaned = base
      .replace(/[[\]\r\n]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
    return this.truncate(cleaned || '表情')
  }

  private uniqueName(base: string): string {
    const taken = new Set(
      this.list().map((sticker) => sticker.name.toLowerCase())
    )
    if (!taken.has(base.toLowerCase())) return base

    for (let index = 2; index < 1000; index += 1) {
      const suffix = String(index)
      const head = this.truncate(base, STICKER_NAME_MAX - suffix.length)
      const candidate = `${head}${suffix}`
      if (!taken.has(candidate.toLowerCase())) return candidate
    }

    return `${this.truncate(base, STICKER_NAME_MAX - 4)}${Date.now() % 10000}`
  }

  private nameTaken(name: string, exceptId: string): boolean {
    return this.list().some(
      (sticker) =>
        sticker.id !== exceptId &&
        sticker.name.toLowerCase() === name.toLowerCase()
    )
  }

  private truncate(value: string, limit = STICKER_NAME_MAX): string {
    return Array.from(value).slice(0, limit).join('')
  }
}
