import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { gen3dFromImage, genAudioAi } from '../src/main/toolkit3d/hf-spaces'
import { encodePngRgba } from '../src/main/toolkit3d/png'
import { polyhavenDownload, polyhavenSearch } from '../src/main/toolkit3d/polyhaven'

describe('toolkit3d remote bridges (mocked HTTP)', () => {
  let workspace = ''
  let server: Server
  let baseUrl = ''
  let lastAuth = ''
  let failMode = false

  const samplePng = encodePngRgba(16, 16, new Uint8Array(16 * 16 * 4).fill(180))
  const fakeGlb = Buffer.from([0x67, 0x6c, 0x54, 0x46, 2, 0, 0, 0, 12, 0, 0, 0])
  const fakeWav = Buffer.from('RIFF$\x00\x00\x00WAVEfmt ', 'binary')

  beforeAll(async () => {
    workspace = await mkdtemp(join(tmpdir(), 'cloth-remote-test-'))
    await writeFile(join(workspace, 'concept.png'), samplePng)

    server = createServer((req, res) => {
      lastAuth = req.headers.authorization ?? ''
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      if (failMode) {
        res.writeHead(429, { 'content-type': 'text/plain' }).end('ZeroGPU quota exceeded')
        return
      }
      if (url.pathname === '/assets') {
        res.writeHead(200, { 'content-type': 'application/json' }).end(
          JSON.stringify({
            mossy_rock: { name: 'Mossy Rock', categories: ['nature'], tags: ['stone', 'moss'], download_count: 500, max_resolution: [4096, 4096] },
            brick_wall: { name: 'Brick Wall', categories: ['wall'], tags: ['brick'], download_count: 300, max_resolution: [2048, 2048] }
          })
        )
        return
      }
      if (url.pathname === '/files/mossy_rock') {
        res.writeHead(200, { 'content-type': 'application/json' }).end(
          JSON.stringify({
            Diffuse: { '1k': { png: { url: `${baseUrl}/dl/albedo.png` } } },
            AO: { '1k': { png: { url: `${baseUrl}/dl/ao.png` } } },
            Rough: { '1k': { png: { url: `${baseUrl}/dl/rough.png` } } }
          })
        )
        return
      }
      if (url.pathname.startsWith('/dl/')) {
        res.writeHead(200, { 'content-type': 'image/png' }).end(samplePng)
        return
      }
      if (url.pathname === '/gradio_api/upload') {
        req.resume()
        req.on('end', () => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(['/tmp/uploaded.png'])))
        return
      }
      if (url.pathname === '/gradio_api/call/generate_and_extract_glb' && req.method === 'POST') {
        req.resume()
        req.on('end', () => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ event_id: 'ev-3d' })))
        return
      }
      if (url.pathname === '/gradio_api/call/generate_and_extract_glb/ev-3d') {
        res.writeHead(200, { 'content-type': 'text/event-stream' }).end(
          `event: complete\ndata: ${JSON.stringify([{ url: `${baseUrl}/dl-out/model.glb` }])}\n\n`
        )
        return
      }
      if (url.pathname === '/gradio_api/call/predict' && req.method === 'POST') {
        req.resume()
        req.on('end', () => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ event_id: 'ev-aud' })))
        return
      }
      if (url.pathname === '/gradio_api/call/predict/ev-aud') {
        res.writeHead(200, { 'content-type': 'text/event-stream' }).end(
          `event: complete\ndata: ${JSON.stringify([{ path: '/tmp/out.wav' }])}\n\n`
        )
        return
      }
      if (url.pathname === '/dl-out/model.glb') {
        res.writeHead(200, { 'content-type': 'model/gltf-binary' }).end(fakeGlb)
        return
      }
      if (url.pathname.startsWith('/gradio_api/file=')) {
        res.writeHead(200, { 'content-type': 'audio/wav' }).end(fakeWav)
        return
      }
      res.writeHead(404).end('not found')
    })

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
    const addr = server.address() as { port: number }
    baseUrl = `http://127.0.0.1:${addr.port}`
  })

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()))
    if (workspace) await rm(workspace, { recursive: true, force: true })
  })

  it('searches and downloads Poly Haven textures with automatic ORM packing', async () => {
    const found = await polyhavenSearch({ type: 'textures', query: 'moss' }, { baseUrl, fetchFn: fetch })
    expect(found.text).toContain('mossy_rock')
    expect(found.text).not.toContain('brick_wall')

    const dl = await polyhavenDownload(
      { id: 'mossy_rock', type: 'textures', outDir: 'ph/mossy', resolution: '1k', packOrm: true },
      { workspace, writable: true, includeImages: false },
      { baseUrl, fetchFn: fetch }
    )
    expect(dl.text).toContain('albedo.png')
    expect(dl.text).toContain('orm.png')
    const orm = await readFile(join(workspace, 'ph/mossy/orm.png'))
    expect(orm.length).toBeGreaterThan(20)
  })

  it('calls Gradio SSE endpoints with hfToken and reports actionable offline fallback errors', async () => {
    failMode = false
    const io = { workspace, writable: true, includeImages: false }

    const g3d = await gen3dFromImage(
      { imagePath: 'concept.png', outPath: 'ai/hero.glb' },
      io,
      { baseUrlOverride: baseUrl, hfToken: 'hf_test_token', fetchFn: fetch }
    )
    expect(g3d.text).toContain('ai/hero.glb')
    expect(lastAuth).toBe('Bearer hf_test_token')
    expect((await readFile(join(workspace, 'ai/hero.glb'))).equals(fakeGlb)).toBe(true)

    const aud = await genAudioAi(
      { mode: 'sfx', prompt: 'heavy stone door', outPath: 'ai/door.wav', duration: 4 },
      io,
      { baseUrlOverride: baseUrl, hfToken: 'hf_test_token', fetchFn: fetch }
    )
    expect(aud.text).toContain('ai/door.wav')
    expect((await readFile(join(workspace, 'ai/door.wav'))).equals(fakeWav)).toBe(true)

    failMode = true
    await expect(
      gen3dFromImage({ imagePath: 'concept.png', outPath: 'ai/fail.glb' }, io, { baseUrlOverride: baseUrl, fetchFn: fetch })
    ).rejects.toThrow(/sculta_eval/i)
    await expect(
      genAudioAi({ mode: 'sfx', prompt: 'boom', outPath: 'ai/fail.wav' }, io, { baseUrlOverride: baseUrl, fetchFn: fetch })
    ).rejects.toThrow(/audio_synth/i)
  })
})
