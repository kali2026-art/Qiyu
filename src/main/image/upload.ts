import { randomUUID } from 'node:crypto'
import { rename, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { nativeImage } from 'electron'
import type { ChatImageImportResult, ImageAttachment } from '../../shared/types'
import { ensureDir, removeIfExists } from '../storage/fs'

/** 图片对话的单张长边上限：过大图片会让请求体超限，也会拖慢首字 */
const MAX_EDGE = 1280
/** 单次最多导入几张，避免一次把上下文塞满 */
const MAX_FILES = 4
const JPEG_QUALITY = 84

function hasAlphaChannel(image: Electron.NativeImage): boolean {
  const bitmap = image.toBitmap()
  for (let index = 3; index < bitmap.length; index += 4 * 37) {
    if (bitmap[index] < 255) return true
  }
  return false
}

/**
 * 把用户选择的图片规范化后复制进会话图片目录，返回可直接用于图片对话的附件。
 * 统一缩到 1280 长边并用 JPEG（带透明通道时用 PNG），避免不同模型对超大图/格式的限制。
 */
export async function importChatImages(
  files: string[],
  imagesRoot: string,
  conversationId: string
): Promise<ChatImageImportResult> {
  const imported: ImageAttachment[] = []
  const errors: ChatImageImportResult['errors'] = []
  const dir = join(imagesRoot, conversationId)
  await ensureDir(dir)

  for (const source of files.slice(0, MAX_FILES)) {
    const image = nativeImage.createFromPath(source)
    if (image.isEmpty()) {
      errors.push({ file: basename(source), message: '无法读取图片' })
      continue
    }

    const { width, height } = image.getSize()
    const longest = Math.max(width, height)
    const scaled =
      longest > MAX_EDGE
        ? image.resize({
            width: Math.max(1, Math.round((width * MAX_EDGE) / longest)),
            height: Math.max(1, Math.round((height * MAX_EDGE) / longest)),
            quality: 'good'
          })
        : image
    const alpha = hasAlphaChannel(scaled)
    const data = alpha ? scaled.toPNG() : scaled.toJPEG(JPEG_QUALITY)
    const extension = alpha ? '.png' : '.jpg'
    const id = randomUUID()
    const fileName = `${id}${extension}`
    const target = join(dir, fileName)
    const tmp = `${target}.tmp`

    try {
      await writeFile(tmp, data)
      await rename(tmp, target)
    } catch {
      await removeIfExists(tmp).catch(() => undefined)
      errors.push({ file: basename(source), message: '图片保存失败，请检查磁盘空间' })
      continue
    }

    const size = scaled.getSize()
    imported.push({
      id,
      file: fileName,
      width: size.width,
      height: size.height,
      source: 'upload'
    })
  }

  return { imported, errors }
}
