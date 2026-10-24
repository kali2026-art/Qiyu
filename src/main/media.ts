import { resolve, sep } from 'node:path'

export interface MediaRoots {
  images: string
  stickers: string
  builtinStickers: string
  wallpapers: string
}

export function resolveMediaPath(
  rawUrl: string,
  roots: MediaRoots
): string | null {
  let url: URL
  try {
    url = new URL(rawUrl)
  } catch {
    return null
  }

  if (url.protocol !== 'media:') return null

  // URL 解析会先把 %2e%2e 归一化掉，因此这里回到原始字符串校验路径段
  const rest = rawUrl.slice(rawUrl.indexOf('://') + 3)
  const slashIndex = rest.indexOf('/')
  const rawPath = slashIndex === -1 ? '/' : rest.slice(slashIndex).split(/[?#]/)[0]

  let pathname: string
  try {
    pathname = decodeURIComponent(rawPath)
  } catch {
    return null
  }

  if (
    !pathname.startsWith('/') ||
    pathname.includes('\\') ||
    pathname.includes('\0')
  ) {
    return null
  }

  const segments = pathname.slice(1).split('/')
  if (
    segments.some(
      (segment) => segment === '' || segment === '.' || segment === '..'
    )
  ) {
    return null
  }

  let root: string | null = null
  let parts = segments

  if (url.hostname === 'images') {
    root = roots.images
  } else if (url.hostname === 'wallpapers') {
    root = roots.wallpapers
  } else if (url.hostname === 'stickers') {
    const [scope, ...remaining] = segments
    if (scope === 'builtin') {
      root = roots.builtinStickers
    } else if (scope === 'user') {
      root = roots.stickers
    } else {
      return null
    }
    parts = remaining
    if (parts.length === 0) return null
  } else {
    return null
  }

  const base = resolve(root)
  const target = resolve(base, ...parts)
  if (!target.startsWith(base + sep)) return null
  return target
}
