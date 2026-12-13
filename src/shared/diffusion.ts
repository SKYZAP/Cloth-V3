/**
 * Image-generation (diffusion) GGUFs. llama.cpp can't run them: they hold only the denoiser, and need a
 * text encoder and a VAE beside them. Lemonade's stable-diffusion.cpp engine (`sd-cpp`) runs them once
 * it is given all three, so Cloth sets them up there as a `user.*` image model.
 */

/** The parts and settings one family of image models needs. */
export interface DiffusionKit {
  family: string
  /** Hugging Face repo and file of the text encoder (passed to sd.cpp as `--llm`). */
  textEncoder: { repo: string; file: string }
  /** Hugging Face repo and file of the VAE. */
  vae: { repo: string; file: string }
  /** Lemonade `sd-cpp` recipe options: what Cloth's image requests use, since they send only a prompt and size. */
  options: Record<string, string | number>
}

// Qwen Image 2.1 Turbo: the 8-step schedule from unsloth's model card (CFG 1, euler, its own sigmas).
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
    // No --offload-to-cpu: on Apple silicon CPU and GPU share memory, and it made no difference there.
    sdcpp_args: '--diffusion-fa --sigmas 1.0,0.978453,0.95418,0.926626,0.89508,0.845148,0.704534,0.414568,0.0'
  }
}

// Qwen Image (the first release and 2512): Lemonade's own registry entry for its Qwen-Image-GGUF.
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

/** The kit for a repo id or file name, or null when Cloth doesn't know which parts this image model needs. */
export function diffusionKit(name: string | null | undefined): DiffusionKit | null {
  if (!name) return null
  return KITS.find((k) => k.match.test(name))?.kit ?? null
}

/** GGUF architectures of diffusion models (`general.architecture`), as stable-diffusion.cpp's converters write them. */
export function isImageArch(arch: string | null | undefined): boolean {
  return !!arch && /^(qwen_image|flux|sd1|sd2|sdxl|sd3|z_image|chroma|lumina|hidream|wan|ltxv|hunyuan_video|cosmos|ovis_image|mmdit|unet)/i.test(arch)
}

const IMAGE_PIPELINES = ['text-to-image', 'image-to-image', 'image-text-to-image', 'text-to-video']

/** A Hugging Face model that makes pictures rather than text, by its task or its GGUF architecture. */
export function isImageHubModel(m: { pipelineTag?: string | null; architecture?: string | null }): boolean {
  return isImageArch(m.architecture) || (!!m.pipelineTag && IMAGE_PIPELINES.includes(m.pipelineTag) && !/^(qwen\d*vl|qwen2|qwen3|llama|gemma)/i.test(m.architecture ?? ''))
}

/** The Lemonade name Cloth registers an image model under: `user.` plus the file name without its extension. */
export function imageModelName(file: string): string {
  const base = file.split('/').pop() ?? file
  return `user.${base.replace(/\.gguf$/i, '').replace(/[^A-Za-z0-9._-]+/g, '-')}`
}

/** Shown where a model is an image model llama.cpp can't run. */
export const IMAGE_MODEL_HINT = 'This is an image-generation model. llama.cpp runs text models only, so Cloth sets it up in Lemonade, which runs it with stable-diffusion.cpp.'
