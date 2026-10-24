import type {
  AppConfigView,
  Conversation,
  WallpaperAsset,
  WallpaperPosition,
  WallpaperSelection
} from '@shared/types'
import { findWallpaperPreset } from '@shared/wallpapers'

export interface ResolvedWallpaper {
  background: string
}

export const WALLPAPER_POSITION_CSS: Record<WallpaperPosition, string> = {
  'top-left': 'left top',
  top: 'center top',
  'top-right': 'right top',
  center: 'center',
  bottom: 'center bottom'
}

export function wallpaperUrl(file: string): string {
  return `media://wallpapers/${encodeURIComponent(file)}`
}

export function resolveWallpaper(
  selection: WallpaperSelection | null | undefined,
  assets: WallpaperAsset[]
): ResolvedWallpaper | null {
  if (!selection) return null
  if (selection.source === 'preset') {
    const preset = findWallpaperPreset(selection.ref)
    return preset ? { background: preset.css } : null
  }
  const asset = assets.find((item) => item.id === selection.ref)
  return asset ? { background: `url("${wallpaperUrl(asset.file)}")` } : null
}

export function effectiveWallpaperSelection(
  conversation: Conversation | null,
  config: AppConfigView | null
): WallpaperSelection | null {
  return conversation?.wallpaper ?? config?.wallpaper.defaultSelection ?? null
}
