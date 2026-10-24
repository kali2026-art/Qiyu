import type { ImageProvider } from '../../shared/types'
import { createArkAdapter } from './ark'
import { createComfyuiAdapter } from './comfyui'
import { createOpenAIAdapter } from './openai'
import { createSdWebuiAdapter } from './sdwebui'
import type { AdapterDeps, ImageAdapter } from './types'

export * from './types'
export { assertPng, readPngSize } from './png'
export { buildTxt2ImgWorkflow } from './comfyWorkflow'

export function createAdapter(
  provider: ImageProvider,
  deps: AdapterDeps = {}
): ImageAdapter {
  switch (provider) {
    case 'openai':
      return createOpenAIAdapter(deps)
    case 'ark':
      return createArkAdapter(deps)
    case 'sdwebui':
      return createSdWebuiAdapter(deps)
    case 'comfyui':
      return createComfyuiAdapter(deps)
  }
}
