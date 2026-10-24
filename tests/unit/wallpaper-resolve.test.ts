import { describe, expect, it } from 'vitest'
import type {
  AppConfigView,
  Conversation,
  WallpaperAsset
} from '@shared/types'
import { WALLPAPER_PRESETS } from '@shared/wallpapers'
import {
  effectiveWallpaperSelection,
  resolveWallpaper,
  wallpaperUrl
} from '@renderer/lib/wallpaper'

const assets: WallpaperAsset[] = [
  { id: 'asset-1', name: '暖色', file: 'abc.png', createdAt: 1 }
]

function conversation(wallpaper?: Conversation['wallpaper']): Conversation {
  return { wallpaper } as unknown as Conversation
}

function config(defaultSelection: AppConfigView['wallpaper']['defaultSelection']): AppConfigView {
  return { wallpaper: { defaultSelection } } as unknown as AppConfigView
}

describe('wallpaperUrl', () => {
  it('生成 media://wallpapers 地址并转义文件名', () => {
    expect(wallpaperUrl('abc.png')).toBe('media://wallpapers/abc.png')
    expect(wallpaperUrl('a b.png')).toBe('media://wallpapers/a%20b.png')
  })
})

describe('resolveWallpaper', () => {
  it('未选择时返回 null', () => {
    expect(resolveWallpaper(null, assets)).toBeNull()
    expect(resolveWallpaper(undefined, assets)).toBeNull()
  })

  it('解析内置渐变', () => {
    const preset = WALLPAPER_PRESETS[0]
    expect(resolveWallpaper({ source: 'preset', ref: preset.id }, assets)).toEqual({
      background: preset.css
    })
  })

  it('未知预设返回 null', () => {
    expect(resolveWallpaper({ source: 'preset', ref: 'nope' }, assets)).toBeNull()
  })

  it('解析已登记的图片壁纸', () => {
    expect(resolveWallpaper({ source: 'file', ref: 'asset-1' }, assets)).toEqual({
      background: 'url("media://wallpapers/abc.png")'
    })
  })

  it('图片已被删除时返回 null', () => {
    expect(resolveWallpaper({ source: 'file', ref: 'gone' }, assets)).toBeNull()
  })
})

describe('effectiveWallpaperSelection', () => {
  const preset = { source: 'preset', ref: 'dawn' } as const

  it('对话未设置时继承全局默认', () => {
    expect(effectiveWallpaperSelection(conversation(), config(preset))).toEqual(preset)
  })

  it('对话独立壁纸优先于全局默认', () => {
    expect(
      effectiveWallpaperSelection(
        conversation({ source: 'preset', ref: 'dusk' }),
        config(preset)
      )
    ).toEqual({ source: 'preset', ref: 'dusk' })
  })

  it('没有对话也没有默认时返回 null', () => {
    expect(effectiveWallpaperSelection(null, config(null))).toBeNull()
    expect(effectiveWallpaperSelection(null, null)).toBeNull()
    expect(effectiveWallpaperSelection(conversation(), config(null))).toBeNull()
  })
})
