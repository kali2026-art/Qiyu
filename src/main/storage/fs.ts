import { readdir, readFile, rename, rm, stat, writeFile, mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'

export async function ensureDir(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true })
}

export async function readJson<T>(file: string): Promise<T | null> {
  let text: string
  try {
    text = await readFile(file, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
  return JSON.parse(text) as T
}

export async function atomicWriteJson(
  file: string,
  data: unknown
): Promise<void> {
  await ensureDir(dirname(file))
  const tmp = `${file}.tmp`
  await writeFile(tmp, JSON.stringify(data, null, 2), 'utf8')
  await rename(tmp, file)
}

export async function removeIfExists(target: string): Promise<void> {
  await rm(target, { recursive: true, force: true })
}

export async function cleanupStaleTmp(
  root: string,
  maxAgeMs: number
): Promise<void> {
  let entries
  try {
    entries = await readdir(root, { withFileTypes: true })
  } catch {
    return
  }
  const now = Date.now()
  for (const entry of entries) {
    const full = join(root, entry.name)
    if (entry.isDirectory()) {
      await cleanupStaleTmp(full, maxAgeMs)
      continue
    }
    if (!entry.name.endsWith('.tmp')) continue
    try {
      const info = await stat(full)
      if (now - info.mtimeMs > maxAgeMs) await rm(full, { force: true })
    } catch {
      // 清理失败不影响启动
    }
  }
}

export class KeyedQueue {
  private readonly tails = new Map<string, Promise<unknown>>()

  run<T>(key: string, task: () => Promise<T>): Promise<T> {
    const previous = this.tails.get(key) ?? Promise.resolve()
    const next = previous.then(
      () => task(),
      () => task()
    )
    const tracked = next.catch(() => undefined)
    this.tails.set(key, tracked)
    void tracked.then(() => {
      if (this.tails.get(key) === tracked) this.tails.delete(key)
    })
    return next
  }
}
