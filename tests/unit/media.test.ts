import { describe, expect, it } from 'vitest'
import { join, resolve } from 'node:path'
import { resolveMediaPath } from '../../src/main/media'

const dataDir = resolve('C:/data/ai-chat')
const roots = {
  images: join(dataDir, 'images'),
  stickers: join(dataDir, 'stickers')
}

describe('resolveMediaPath', () => {
  it('解析 images 下的图片', () => {
    expect(resolveMediaPath('media://images/conv-1/a.png', roots)).toBe(
      join(roots.images, 'conv-1', 'a.png')
    )
  })

  it('解析 stickers 下的文件', () => {
    expect(resolveMediaPath('media://stickers/s1.png', roots)).toBe(
      join(roots.stickers, 's1.png')
    )
  })

  it('拒绝未知 host', () => {
    expect(resolveMediaPath('media://config/config.json', roots)).toBeNull()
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
