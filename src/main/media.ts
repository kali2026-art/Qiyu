import { resolve, sep } from 'node:path'

export interface MediaRoots {
  images: string
  stickers: string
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

  const root =
    url.hostname === 'images'
      ? roots.images
      : url.hostname === 'stickers'
        ? roots.stickers
        : null
  if (!root) return null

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

  if (!pathname.startsWith('/') || pathname.includes('\\') || pathname.includes('\0')) {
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

  const base = resolve(root)
  const target = resolve(base, ...segments)
  if (!target.startsWith(base + sep)) return null
  return target
}
