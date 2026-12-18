export interface DiffusionKit {
  family: string
  textEncoder: { repo: string; file: string }
  vae: { repo: string; file: string }
  options: Record<string, string | number>
}

const QWEN_IMAGE_21_TURBO: DiffusionKit = {
  family: 'Qwen Image 2.1 Turbo',
  textEncoder: { repo: 'unsloth/Qwen3-VL-8B-Instruct-GGUF', file: 'Qwen3-VL-8B-Instruct-UD-Q4_K_XL.gguf' },
  vae: { repo: 'unsloth/Qwen-Image-2.1-FP8', file: 'vae/qwen_image_2.1_vae_bf16.safetensors' },
  options: {
    steps: 8,
    cfg_scale: 1,
    sampling_method: 'euler',
    width: 1024,
    height: 1024,
    sdcpp_args: '--diffusion-fa --sigmas 1.0,0.978453,0.95418,0.926626,0.89508,0.845148,0.704534,0.414568,0.0'
  }
}

const QWEN_IMAGE: DiffusionKit = {
  family: 'Qwen Image',
  textEncoder: { repo: 'unsloth/Qwen2.5-VL-7B-Instruct-GGUF', file: 'Qwen2.5-VL-7B-Instruct-UD-Q4_K_XL.gguf' },
  vae: { repo: 'Comfy-Org/Qwen-Image_ComfyUI', file: 'split_files/vae/qwen_image_vae.safetensors' },
  options: { steps: 20, cfg_scale: 2.5, sampling_method: 'euler', flow_shift: 3, width: 1024, height: 1024, sdcpp_args: '--diffusion-fa --offload-to-cpu' }
}

const KITS: { match: RegExp; kit: DiffusionKit }[] = [
  { match: /qwen[-_ ]?image[-_ ]?2\.1[-_ ]?turbo/i, kit: QWEN_IMAGE_21_TURBO },
  { match: /qwen[-_ ]?image(?![-_ ]?2\.1)/i, kit: QWEN_IMAGE }
]

export function diffusionKit(name: string | null | undefined): DiffusionKit | null {
  if (!name) return null
  return KITS.find((k) => k.match.test(name))?.kit ?? null
}

export function isImageArch(arch: string | null | undefined): boolean {
  return !!arch && /^(qwen_image|flux|sd1|sd2|sdxl|sd3|z_image|chroma|lumina|hidream|wan|ltxv|hunyuan_video|cosmos|ovis_image|mmdit|unet)/i.test(arch)
}

const IMAGE_PIPELINES = ['text-to-image', 'image-to-image', 'image-text-to-image', 'text-to-video']

export function isImageHubModel(m: { pipelineTag?: string | null; architecture?: string | null }): boolean {
  return isImageArch(m.architecture) || (!!m.pipelineTag && IMAGE_PIPELINES.includes(m.pipelineTag) && !/^(qwen\d*vl|qwen2|qwen3|llama|gemma)/i.test(m.architecture ?? ''))
}

export function imageModelName(file: string): string {
  const base = file.split('/').pop() ?? file
  return `user.${base.replace(/\.gguf$/i, '').replace(/[^A-Za-z0-9._-]+/g, '-')}`
}

export const IMAGE_MODEL_HINT = 'This is an image-generation model. llama.cpp runs text models only, so Cloth sets it up in Lemonade, which runs it with stable-diffusion.cpp.'
