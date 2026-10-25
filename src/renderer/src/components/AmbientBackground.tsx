import type { WallpaperSettings } from '@shared/types'
import { WALLPAPER_POSITION_CSS, type ResolvedWallpaper } from '../lib/wallpaper'

interface AmbientBackgroundProps {
  wallpaper: ResolvedWallpaper | null
  settings: WallpaperSettings
}

export default function AmbientBackground({
  wallpaper,
  settings
}: AmbientBackgroundProps): JSX.Element {
  return (
    <div
      className={`ambient${wallpaper ? ' ambient-wallpaper' : ''}`}
      aria-hidden="true"
    >
      {wallpaper && (
        <div className="wallpaper-layer">
          <div
            key={wallpaper.background}
            className="wallpaper-media"
            style={{
              backgroundImage: wallpaper.background,
              ['--wp-fit' as string]: settings.fit,
              ['--wp-position' as string]: WALLPAPER_POSITION_CSS[settings.position],
              ['--wp-blur' as string]: `${settings.blur}px`
            }}
          />
        </div>
      )}
      {wallpaper && (
        <div
          className="wallpaper-scrim"
          style={{ ['--wp-scrim' as string]: String(settings.scrim) }}
        />
      )}
      <span className="ambient-blob blob-peach" />
      <span className="ambient-blob blob-rose" />
      <span className="ambient-blob blob-butter" />
      <span className="ambient-blob blob-sage" />
      <span className="ambient-grain" />
    </div>
  )
}
