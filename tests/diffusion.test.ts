import { describe, expect, it } from 'vitest'
import { diffusionKit, imageModelName, isImageArch, isImageHubModel } from '../src/shared/diffusion'

describe('image (diffusion) models', () => {
  it('knows the text encoder and VAE Qwen Image 2.1 Turbo needs, and its 8-step schedule', () => {
    const kit = diffusionKit('unsloth/Qwen-Image-2.1-Turbo-GGUF')
    expect(kit?.textEncoder).toEqual({ repo: 'unsloth/Qwen3-VL-8B-Instruct-GGUF', file: 'Qwen3-VL-8B-Instruct-UD-Q4_K_XL.gguf' })
    expect(kit?.vae.file).toBe('vae/qwen_image_2.1_vae_bf16.safetensors')
    expect(kit?.options).toMatchObject({ steps: 8, cfg_scale: 1, sampling_method: 'euler' })
    expect(diffusionKit('qwen-image-2.1-turbo-Q4_K_M.gguf')).toBe(kit)
  })

  it('gives the first Qwen Image its own encoder, and nothing for families it does not know', () => {
    expect(diffusionKit('unsloth/Qwen-Image-2512-GGUF')?.textEncoder.repo).toBe('unsloth/Qwen2.5-VL-7B-Instruct-GGUF')
    expect(diffusionKit('city96/FLUX.1-dev-gguf')).toBeNull()
    expect(diffusionKit('unsloth/Qwen3-8B-GGUF')).toBeNull()
  })

  it('tells image models from text models by architecture or task', () => {
    expect(isImageArch('qwen_image')).toBe(true)
    expect(isImageArch('qwen3')).toBe(false)
    expect(isImageHubModel({ pipelineTag: 'text-to-image', architecture: 'qwen_image' })).toBe(true)
    expect(isImageHubModel({ pipelineTag: 'text-to-image', architecture: null })).toBe(true)
    // A text encoder tagged text-to-image is still a language model.
    expect(isImageHubModel({ pipelineTag: 'text-to-image', architecture: 'qwen3vl' })).toBe(false)
    expect(isImageHubModel({ pipelineTag: 'text-generation', architecture: 'llama' })).toBe(false)
  })

  it('names the Lemonade model after the file', () => {
    expect(imageModelName('qwen-image-2.1-turbo-Q4_K_M.gguf')).toBe('user.qwen-image-2.1-turbo-Q4_K_M')
    expect(imageModelName('/a/b/sub/x y.gguf')).toBe('user.x-y')
  })
})
