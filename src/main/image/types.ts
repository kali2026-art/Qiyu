import type { ImageProfileSecret } from '../../shared/types'

export interface ImageAdapterGenerateParams {
  profile: ImageProfileSecret
  prompt: string
  negativePrompt?: string
  signal: AbortSignal
  onProgress?: (progress: number, phase: string) => void
}

export interface ImageAdapterResult {
  png: Buffer
  width: number
  height: number
}

export interface ImageAdapter {
  generate(params: ImageAdapterGenerateParams): Promise<ImageAdapterResult>
  testConnection(
    profile: ImageProfileSecret
  ): Promise<{ ok: boolean; message: string }>
  interrupt(profile: ImageProfileSecret): Promise<void>
  listCheckpoints?(profile: ImageProfileSecret): Promise<string[]>
}

export interface AdapterDeps {
  fetchImpl?: typeof fetch
  delay?: (ms: number) => Promise<void>
  now?: () => number
  toPng?: (buffer: Buffer) => Buffer | Promise<Buffer>
}
