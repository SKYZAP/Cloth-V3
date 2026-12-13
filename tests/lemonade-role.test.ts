import { describe, expect, it } from 'vitest'
import { lemonadeListId, lemonadeRole } from '../src/shared/lemonade'
import { lemonadeModelToInfo } from '../src/main/run/lemonade'

const m = (id: string, labels: string[], recipe = 'llamacpp') => ({ id, labels, recipe, downloaded: true, loaded: false })

describe('lemonadeRole', () => {
  it('sorts Lemonade catalog kinds into what Cloth can use', () => {
    expect(lemonadeRole(m('Qwen3-0.6B-GGUF', ['chat', 'reasoning']))).toBe('chat')
    expect(lemonadeRole(m('Qwen3.5-0.8B-GGUF', ['chat', 'vision', 'tool-calling']))).toBe('chat')
    expect(lemonadeRole(m('nomic-embed-text-v1-GGUF', ['embeddings']))).toBe('embedding')
    expect(lemonadeRole(m('jina-reranker-v1-tiny-en-GGUF', ['reranking']))).toBe('reranking')
    expect(lemonadeRole(m('SD-Turbo-GGUF', ['image'], 'sd-cpp'))).toBe('image')
    expect(lemonadeRole(m('RealESRGAN-x4plus-anime', ['upscaling', 'on-demand', 'image'], 'sd-cpp'))).toBe('other')
    expect(lemonadeRole(m('Whisper-Tiny', ['transcription', 'realtime-transcription'], 'whispercpp'))).toBe('other')
    // A text-to-video model runs on sd-cpp too, but it makes videos, not pictures.
    expect(lemonadeRole(m('Wan2.1-T2V-1.3B', ['video'], 'sd-cpp'))).toBe('other')
    expect(lemonadeRole(m('Phishing-Email-Detection-ONNX', ['classification'], 'onnxruntime'))).toBe('other')
  })
  it('never marks an upscaler as an image generator', () => {
    expect(lemonadeModelToInfo(m('RealESRGAN-x4plus', ['upscaling', 'image'], 'sd-cpp')).image).toBeFalsy()
    expect(lemonadeModelToInfo(m('SD-Turbo-GGUF', ['image'], 'sd-cpp')).image).toBe(true)
  })
})

describe('lemonadeListId', () => {
  it('drops the user. prefix Lemonade leaves out of its model list', () => {
    expect(lemonadeListId('user.Cloth-form-test')).toBe('Cloth-form-test')
    expect(lemonadeListId('Qwen3-0.6B-GGUF')).toBe('Qwen3-0.6B-GGUF')
  })
})
