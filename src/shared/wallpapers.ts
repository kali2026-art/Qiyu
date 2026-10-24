export interface WallpaperPreset {
  id: string
  name: string
  css: string
  overlay: string
}

export const WALLPAPER_PRESETS: WallpaperPreset[] = [
  {
    id: 'dawn',
    name: '晨曦',
    css: 'linear-gradient(135deg, #fde6d3 0%, #f8c9b6 45%, #f3b6a8 100%)',
    overlay: '#f8d3c2'
  },
  {
    id: 'dusk',
    name: '暮色',
    css: 'linear-gradient(150deg, #f6c9c0 0%, #e8a9a4 50%, #c98f96 100%)',
    overlay: '#eab3ae'
  },
  {
    id: 'latte',
    name: '拿铁',
    css: 'linear-gradient(160deg, #f1e2cd 0%, #e2cbb0 55%, #cfae91 100%)',
    overlay: '#e6d1b8'
  },
  {
    id: 'moss',
    name: '苔绿',
    css: 'linear-gradient(140deg, #e2e8d5 0%, #c6d2b6 52%, #a8b79c 100%)',
    overlay: '#d3ddc6'
  },
  {
    id: 'sakura',
    name: '绯樱',
    css: 'linear-gradient(135deg, #fbe0e4 0%, #f3c3ce 50%, #e3a7bb 100%)',
    overlay: '#f4ccd6'
  },
  {
    id: 'mist',
    name: '雾蓝',
    css: 'linear-gradient(155deg, #e0e7ee 0%, #c5d2de 55%, #a9bccd 100%)',
    overlay: '#d5e0e9'
  }
]

export function findWallpaperPreset(id: string): WallpaperPreset | undefined {
  return WALLPAPER_PRESETS.find((preset) => preset.id === id)
}
