import { resolve, sep } from 'node:path'

export interface MediaRoots {
  images: string
  stickers: string
  wallpapers: string
  voice: string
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
    if (scope !== 'user') return null
    root = roots.stickers
    parts = remaining
    if (parts.length === 0) return null
  } else if (url.hostname === 'voice') {
    if (segments.length !== 1 || !/\.(wav|mp3)$/i.test(segments[0])) return null
    root = roots.voice
  } else {
    return null
  }

  const base = resolve(root)
  const target = resolve(base, ...parts)
  if (!target.startsWith(base + sep)) return null
  return target
}
