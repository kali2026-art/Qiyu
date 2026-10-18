export interface Txt2ImgWorkflowParams {
  checkpoint: string
  prompt: string
  negativePrompt: string
  width: number
  height: number
  steps: number
  sampler: string
  seed: number
}

export type ComfyWorkflow = Record<
  string,
  { class_type: string; inputs: Record<string, unknown> }
>

export function buildTxt2ImgWorkflow(params: Txt2ImgWorkflowParams): ComfyWorkflow {
  return {
    '3': {
      class_type: 'KSampler',
      inputs: {
        seed: params.seed,
        steps: params.steps,
        cfg: 7,
        sampler_name: params.sampler,
        scheduler: 'normal',
        denoise: 1,
        model: ['4', 0],
        positive: ['6', 0],
        negative: ['7', 0],
        latent_image: ['5', 0]
      }
    },
    '4': {
      class_type: 'CheckpointLoaderSimple',
      inputs: { ckpt_name: params.checkpoint }
    },
    '5': {
      class_type: 'EmptyLatentImage',
      inputs: {
        width: params.width,
        height: params.height,
        batch_size: 1
      }
    },
    '6': {
      class_type: 'CLIPTextEncode',
      inputs: { text: params.prompt, clip: ['4', 1] }
    },
    '7': {
      class_type: 'CLIPTextEncode',
      inputs: { text: params.negativePrompt, clip: ['4', 1] }
    },
    '8': {
      class_type: 'VAEDecode',
      inputs: { samples: ['3', 0], vae: ['4', 2] }
    },
    '9': {
      class_type: 'SaveImage',
      inputs: { filename_prefix: 'AI Chat', images: ['8', 0] }
    }
  }
}
