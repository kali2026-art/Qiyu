import { describe, expect, it } from 'vitest'
import {
  normalizeWallpaperSelection,
  normalizeWallpaperSettings
} from '../../src/main/storage/config'
import type { WallpaperAsset } from '../../src/shared/types'
import { DEFAULT_WALLPAPER_SETTINGS } from '../../src/shared/types'

const assets: WallpaperAsset[] = [
  { id: 'asset-1', name: '暖色', file: 'a.png', createdAt: 1 }
]

describe('normalizeWallpaperSelection', () => {
  it('保留合法的内置预设选择', () => {
    expect(normalizeWallpaperSelection({ source: 'preset', ref: 'dawn' }, assets)).toEqual({
      source: 'preset',
      ref: 'dawn'
    })
  })

  it('丢弃不存在的预设', () => {
    expect(normalizeWallpaperSelection({ source: 'preset', ref: 'nope' }, assets)).toBeNull()
  })

  it('保留仍存在的文件壁纸', () => {
    expect(normalizeWallpaperSelection({ source: 'file', ref: 'asset-1' }, assets)).toEqual({
      source: 'file',
      ref: 'asset-1'
    })
  })

  it('丢弃已被删除的文件壁纸', () => {
    expect(normalizeWallpaperSelection({ source: 'file', ref: 'gone' }, assets)).toBeNull()
  })

  it('丢弃非法结构', () => {
    expect(normalizeWallpaperSelection(null, assets)).toBeNull()
    expect(normalizeWallpaperSelection('dawn', assets)).toBeNull()
    expect(normalizeWallpaperSelection({ source: 'preset' }, assets)).toBeNull()
    expect(normalizeWallpaperSelection({ source: 'remote', ref: 'x' }, assets)).toBeNull()
  })
})

describe('normalizeWallpaperSettings', () => {
  it('缺失时回落到默认值（兼容老配置）', () => {
    expect(normalizeWallpaperSettings(undefined)).toEqual(DEFAULT_WALLPAPER_SETTINGS)
    expect(normalizeWallpaperSettings(null)).toEqual(DEFAULT_WALLPAPER_SETTINGS)
  })

  it('把模糊与遮罩限制在允许区间', () => {
    expect(normalizeWallpaperSettings({ blur: 99, scrim: 9 }).blur).toBe(24)
    expect(normalizeWallpaperSettings({ blur: -5, scrim: 0 }).scrim).toBe(0.18)
    expect(normalizeWallpaperSettings({ scrim: 1 }).scrim).toBe(0.7)
  })

  it('归一化填充与焦点', () => {
    expect(normalizeWallpaperSettings({ fit: 'contain' }).fit).toBe('contain')
    expect(normalizeWallpaperSettings({ fit: 'stretch' as never }).fit).toBe('cover')
    expect(normalizeWallpaperSettings({ position: 'top-left' }).position).toBe('top-left')
    expect(normalizeWallpaperSettings({ position: 'left' as never }).position).toBe('center')
  })
})
