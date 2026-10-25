import type {
  Sticker,
  StickerCaptionBatchResult,
  StickerCaptionProgress
} from '../../shared/types'
import { captionStickerImage, type StickerCaptionProfile } from './caption'
import type { StickerService } from './service'

export interface StickerCaptionerDeps {
  stickers: StickerService
  getProfile: () => StickerCaptionProfile | null
  encode: (file: string) => Promise<string>
  fetchImpl?: typeof fetch
  onProgress: (progress: StickerCaptionProgress) => void
}

export interface CaptionManyOptions {
  force?: boolean
  ids?: string[]
}

export const CAPTION_NOT_CONFIGURED = '请先在表情包设置里配置视觉模型'

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export class StickerCaptioner {
  private running = false

  constructor(private readonly deps: StickerCaptionerDeps) {}

  isRunning(): boolean {
    return this.running
  }

  async captionOne(id: string): Promise<Sticker> {
    const profile = this.requireProfile()
    const sticker = this.deps.stickers.resolve(id)
    if (!sticker) throw new Error('表情包不存在')
    return this.captionSticker(sticker, profile)
  }

  async captionMany(
    options: CaptionManyOptions = {}
  ): Promise<StickerCaptionBatchResult> {
    if (this.running) throw new Error('正在标注中，请稍后再试')

    const all = this.deps.stickers.list()
    const scoped =
      options.ids && options.ids.length > 0
        ? all.filter((sticker) => options.ids?.includes(sticker.id))
        : all
    const targets = options.force
      ? scoped
      : scoped.filter((sticker) => !sticker.captionedAt)
    if (targets.length === 0) {
      return { total: 0, done: 0, failed: 0, errors: [] }
    }

    const profile = this.requireProfile()
    this.running = true
    let done = 0
    let failed = 0
    const errors: StickerCaptionBatchResult['errors'] = []

    try {
      for (const sticker of targets) {
        try {
          await this.captionSticker(sticker, profile)
          done += 1
        } catch (error) {
          failed += 1
          errors.push({
            id: sticker.id,
            name: sticker.name,
            message: messageOf(error)
          })
        }
        this.deps.onProgress({
          stickerId: sticker.id,
          done: done + failed,
          total: targets.length,
          failed
        })
      }
    } finally {
      this.running = false
    }

    return { total: targets.length, done, failed, errors }
  }

  private requireProfile(): StickerCaptionProfile {
    const profile = this.deps.getProfile()
    if (!profile) throw new Error(CAPTION_NOT_CONFIGURED)
    return profile
  }

  private async captionSticker(
    sticker: Sticker,
    profile: StickerCaptionProfile
  ): Promise<Sticker> {
    const caption = await captionStickerImage({
      file: this.deps.stickers.resolveFile(sticker),
      profile,
      encode: this.deps.encode,
      fetchImpl: this.deps.fetchImpl
    })
    return this.deps.stickers.saveCaption(sticker.id, caption)
  }
}
