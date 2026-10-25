import { existsSync } from 'node:fs'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Sticker, StickerCaption } from '../../src/shared/types'
import { STICKER_IMPORT_MAX_BYTES } from '../../src/shared/types'
import { StickerService } from '../../src/main/stickers/service'

const PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
)

class MemoryConfig {
  private stickers: Sticker[] = []
  private captions: Record<string, StickerCaption> = {}

  getStickers(): Sticker[] {
    return this.stickers.map((sticker) => ({ ...sticker }))
  }

  async saveStickers(stickers: Sticker[]): Promise<void> {
    this.stickers = stickers.map((sticker) => ({ ...sticker }))
  }

  getStickerCaptions(): Record<string, StickerCaption> {
    return Object.fromEntries(
      Object.entries(this.captions).map(([id, caption]) => [
        id,
        { ...caption, emotion: [...caption.emotion] }
      ])
    )
  }

  getStickerCaption(id: string): StickerCaption | null {
    const caption = this.captions[id]
    return caption ? { ...caption, emotion: [...caption.emotion] } : null
  }

  async saveStickerCaption(id: string, caption: StickerCaption): Promise<void> {
    this.captions[id] = { ...caption, emotion: [...caption.emotion] }
  }

  async deleteStickerCaption(id: string): Promise<void> {
    delete this.captions[id]
  }
}

let root: string
let userDir: string
let sourceDir: string
let config: MemoryConfig
let service: StickerService

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'ai-chat-stickers-'))
  userDir = join(root, 'stickers')
  sourceDir = join(root, 'source')
  await mkdir(userDir, { recursive: true })
  await mkdir(sourceDir, { recursive: true })
  config = new MemoryConfig()
  service = new StickerService(userDir, config)
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

async function writeSource(name: string, bytes: Buffer = PNG_BYTES): Promise<string> {
  const file = join(sourceDir, name)
  await writeFile(file, bytes)
  return file
}

async function importOne(name: string): Promise<Sticker> {
  const result = await service.import([await writeSource(name)])
  expect(result.errors).toEqual([])
  return result.imported[0]
}

describe('StickerService', () => {
  it('初始没有任何表情包', () => {
    expect(service.list()).toEqual([])
  })

  it('导入图片并复制到用户目录', async () => {
    const result = await service.import([await writeSource('开心.png')])

    expect(result.errors).toEqual([])
    expect(result.imported).toHaveLength(1)
    const sticker = result.imported[0]
    expect(sticker.name).toBe('开心')
    expect(sticker.source).toBe('user')
    const target = join(userDir, sticker.file)
    expect(existsSync(target)).toBe(true)
    expect((await readFile(target)).equals(PNG_BYTES)).toBe(true)
    expect(config.getStickers()).toEqual([sticker])
  })

  it('同名时自动追加序号', async () => {
    const first = join(sourceDir, 'one')
    const second = join(sourceDir, 'two')
    await mkdir(first)
    await mkdir(second)
    await copyFile(await writeSource('开心.png'), join(first, '开心.png'))
    await copyFile(join(first, '开心.png'), join(second, '开心.png'))

    const result = await service.import([
      join(first, '开心.png'),
      join(second, '开心.png'),
      await writeSource('微笑.png')
    ])

    expect(result.errors).toEqual([])
    expect(result.imported.map((sticker) => sticker.name)).toEqual([
      '开心',
      '开心2',
      '微笑'
    ])
  })

  it('把过长的文件名截断到 12 个字符', async () => {
    const sticker = await importOne('这是一个非常非常长的表情包名字.png')
    expect(Array.from(sticker.name)).toHaveLength(12)
  })

  it('拒绝超过 5MB 的文件', async () => {
    const file = await writeSource(
      'big.png',
      Buffer.alloc(STICKER_IMPORT_MAX_BYTES + 1)
    )
    const result = await service.import([file])

    expect(result.imported).toEqual([])
    expect(result.errors).toEqual([
      { file: 'big.png', message: '文件超过 5MB 限制' }
    ])
    expect(config.getStickers()).toEqual([])
  })

  it('拒绝不支持的扩展名', async () => {
    const result = await service.import([await writeSource('a.bmp')])

    expect(result.imported).toEqual([])
    expect(result.errors[0].message).toContain('仅支持')
  })

  it('缺失文件时记录错误并继续处理其余文件', async () => {
    const ok = await writeSource('ok.png')
    const result = await service.import([join(sourceDir, 'missing.png'), ok])

    expect(result.imported.map((sticker) => sticker.name)).toEqual(['ok'])
    expect(result.errors).toEqual([
      { file: 'missing.png', message: '文件不存在' }
    ])
  })

  it('重命名用户表情包', async () => {
    const sticker = await importOne('开心.png')
    const updated = await service.rename(sticker.id, ' 快乐 ')

    expect(updated.name).toBe('快乐')
    expect(config.getStickers()[0].name).toBe('快乐')
    expect(service.resolve(sticker.id)?.name).toBe('快乐')
  })

  it('重命名时校验长度与非法字符', async () => {
    const sticker = await importOne('开心.png')

    await expect(service.rename(sticker.id, '')).rejects.toThrow('1–12')
    await expect(service.rename(sticker.id, '一二三四五六七八九十一二三')).rejects.toThrow(
      '1–12'
    )
    await expect(service.rename(sticker.id, 'a[b]')).rejects.toThrow('不能包含')
    await expect(service.rename(sticker.id, 'a\nb')).rejects.toThrow('不能包含')
  })

  it('重命名时不能与其他表情重名', async () => {
    const first = await importOne('开心.png')
    const second = await importOne('快乐.png')

    await expect(service.rename(second.id, '开心')).rejects.toThrow('已存在')
    await expect(service.rename(first.id, '开心')).resolves.toMatchObject({
      name: '开心'
    })
  })

  it('删除用户表情包时同时删除文件', async () => {
    const sticker = await importOne('开心.png')

    await service.delete(sticker.id)

    expect(config.getStickers()).toEqual([])
    expect(existsSync(join(userDir, sticker.file))).toBe(false)
    expect(service.resolve(sticker.id)).toBeNull()
  })

  it('删除不存在的表情包时报错', async () => {
    await expect(service.delete('missing')).rejects.toThrow('不存在')
    expect(service.list()).toEqual([])
  })

  it('保存语义卡后列表与解析结果都带出描述', async () => {
    const sticker = await importOne('开心.png')
    expect(service.hasCaption(sticker.id)).toBe(false)

    const updated = await service.saveCaption(sticker.id, {
      description: '小猫竖起大拇指',
      emotion: ['开心', '赞同'],
      scene: '对方说得对时'
    })

    expect(updated).toMatchObject({
      description: '小猫竖起大拇指',
      emotion: ['开心', '赞同'],
      scene: '对方说得对时'
    })
    expect(service.hasCaption(sticker.id)).toBe(true)
    expect(service.resolve(sticker.id)).toMatchObject({
      description: '小猫竖起大拇指'
    })
    expect(
      service.list().find((item) => item.id === sticker.id)?.emotion
    ).toEqual(['开心', '赞同'])
  })

  it('给不存在的表情包保存语义卡时报错', async () => {
    await expect(
      service.saveCaption('missing', {
        description: '不存在',
        emotion: [],
        scene: ''
      })
    ).rejects.toThrow('不存在')
  })

  it('删除表情包时一并清理语义卡', async () => {
    const sticker = await importOne('开心.png')
    await service.saveCaption(sticker.id, {
      description: '开心',
      emotion: ['开心'],
      scene: ''
    })

    await service.delete(sticker.id)

    expect(config.getStickerCaption(sticker.id)).toBeNull()
    expect(service.hasCaption(sticker.id)).toBe(false)
  })

  it('resolveFile 返回用户文件的绝对路径', async () => {
    const sticker = await importOne('开心.png')
    expect(service.resolveFile(sticker)).toBe(join(userDir, sticker.file))
  })
})
