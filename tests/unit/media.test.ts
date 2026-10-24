import { describe, expect, it } from 'vitest'
import { join, resolve } from 'node:path'
import { resolveMediaPath } from '../../src/main/media'

const dataDir = resolve('C:/data/ai-chat')
const roots = {
  images: join(dataDir, 'images'),
  stickers: join(dataDir, 'stickers'),
  builtinStickers: resolve('C:/app/resources/stickers/builtin'),
  wallpapers: join(dataDir, 'wallpapers')
}

describe('resolveMediaPath', () => {
  it('解析 images 下的图片', () => {
    expect(resolveMediaPath('media://images/conv-1/a.png', roots)).toBe(
      join(roots.images, 'conv-1', 'a.png')
    )
  })

  it('解析用户表情包', () => {
    expect(resolveMediaPath('media://stickers/user/s1.png', roots)).toBe(
      join(roots.stickers, 's1.png')
    )
  })

  it('解析内置表情包', () => {
    expect(resolveMediaPath('media://stickers/builtin/smile.png', roots)).toBe(
      join(roots.builtinStickers, 'smile.png')
    )
  })

  it('解析壁纸目录下的图片', () => {
    expect(resolveMediaPath('media://wallpapers/a.png', roots)).toBe(
      join(roots.wallpapers, 'a.png')
    )
    expect(resolveMediaPath('media://wallpapers/%E6%9A%96.png', roots)).toBe(
      join(roots.wallpapers, '暖.png')
    )
  })

  it('拒绝壁纸路径中的编码穿越与空路径', () => {
    expect(
      resolveMediaPath('media://wallpapers/%2e%2e/%2e%2e/config.json', roots)
    ).toBeNull()
    expect(resolveMediaPath('media://wallpapers/', roots)).toBeNull()
  })

  it('拒绝未知 host', () => {
    expect(resolveMediaPath('media://config/config.json', roots)).toBeNull()
  })

  it('拒绝未知的表情包分组', () => {
    expect(resolveMediaPath('media://stickers/other/a.png', roots)).toBeNull()
  })

  it('拒绝缺少分组或文件名的表情包路径', () => {
    expect(resolveMediaPath('media://stickers/', roots)).toBeNull()
    expect(resolveMediaPath('media://stickers/builtin', roots)).toBeNull()
    expect(resolveMediaPath('media://stickers/builtin/', roots)).toBeNull()
  })

  it('拒绝表情包路径中的编码穿越', () => {
    expect(
      resolveMediaPath('media://stickers/builtin/%2e%2e/%2e%2e/config.json', roots)
    ).toBeNull()
    expect(
      resolveMediaPath('media://stickers/user/%2e%2e/%2e%2e/config.json', roots)
    ).toBeNull()
  })

  it('拒绝非 media 协议', () => {
    expect(resolveMediaPath('file:///C:/data/a.png', roots)).toBeNull()
  })

  it('拒绝编码后的路径穿越', () => {
    expect(
      resolveMediaPath('media://images/%2e%2e/%2e%2e/config.json', roots)
    ).toBeNull()
  })

  it('拒绝反斜杠与控制字符', () => {
    expect(resolveMediaPath('media://images/a%5Cb.png', roots)).toBeNull()
    expect(resolveMediaPath('media://images/a%00.png', roots)).toBeNull()
  })

  it('拒绝空路径段', () => {
    expect(resolveMediaPath('media://images//a.png', roots)).toBeNull()
    expect(resolveMediaPath('media://images/', roots)).toBeNull()
  })

  it('拒绝非法 URL 与非法转义', () => {
    expect(resolveMediaPath('not a url', roots)).toBeNull()
    expect(resolveMediaPath('media://images/%E0%A4%A.png', roots)).toBeNull()
  })
})
