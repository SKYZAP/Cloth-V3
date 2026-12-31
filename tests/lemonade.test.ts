import { EventEmitter } from 'node:events'
import { describe, expect, it } from 'vitest'
import { assetPatterns } from '../src/main/run/engines'
import { parseNvidiaSmi } from '../src/main/run/hardware'
import {
  buildLemonadeLlamaArgs,
  isPrismTernaryRef,
  lemonadeUserModelName,
  parseLemonadeLlamaArgs
} from '../src/shared/lemonade'
import {
  buildLemonadeCommand,
  LEMONADE_PROVIDER_ID,
  lemonadeModelToInfo,
  LemonadeService,
  pickLemonadeAsset,
  type LemonadeReleaseJson
} from '../src/main/run/lemonade'
import type { RunChild } from '../src/main/run/run'
import { makeServices } from './helpers'

function fakeChild(pid = 4242): RunChild & { emitExit(code: number | null): void; pushOut(s: string): void } {
  const ee = new EventEmitter()
  const stdout = new EventEmitter()
  const stderr = new EventEmitter()
  return {
    pid,
    stdout: stdout as unknown as RunChild['stdout'],
    stderr: stderr as unknown as RunChild['stderr'],
    on: (ev: 'exit' | 'error', fn: (...args: any[]) => void) => ee.on(ev, fn),
    kill: () => {
      ee.emit('exit', 0, null)
      return true
    },
    emitExit: (code) => ee.emit('exit', code, null),
    pushOut: (s) => stdout.emit('data', Buffer.from(s))
  }
}

describe('Lemonade Server integration', () => {
  it('picks embeddable release archives per platform and arch, preferring stable releases', () => {
    const releases: LemonadeReleaseJson[] = [
      {
        tag_name: 'v9.9.9-rc1',
        prerelease: true,
        assets: [{ name: 'lemonade-embeddable-9.9.9-rc1-macos-arm64.tar.gz', size: 10, browser_download_url: 'https://example/rc' }]
      },
      {
        tag_name: 'v1.4.0',
        prerelease: false,
        assets: [
          { name: 'lemonade-embeddable-1.4.0-macos-arm64.tar.gz', size: 100, browser_download_url: 'https://example/mac' },
          { name: 'lemonade-embeddable-1.4.0-windows-x64.zip', size: 200, browser_download_url: 'https://example/win' },
          { name: 'lemonade-embeddable-1.4.0-ubuntu-x64.tar.gz', size: 150, browser_download_url: 'https://example/lin' }
        ]
      }
    ]
    expect(pickLemonadeAsset(releases, { platform: 'darwin', arch: 'arm64' })?.url).toBe('https://example/mac')
    expect(pickLemonadeAsset(releases, { platform: 'win32', arch: 'x64' })?.url).toBe('https://example/win')
    expect(pickLemonadeAsset(releases, { platform: 'linux', arch: 'x64' })?.url).toBe('https://example/lin')
    expect(pickLemonadeAsset(releases, { platform: 'darwin', arch: 'x64' })).toBeNull()
  })

  it('builds launch commands for both lemond and lemonade-server CLI', () => {
    expect(buildLemonadeCommand('/opt/lemonade/lemond', { port: 13305, binaryPath: null, autoStart: false, ctxSize: 16384 })).toEqual({
      file: '/opt/lemonade/lemond',
      args: ['--host', '127.0.0.1', '--port', '13305', '--ctx-size', '16384'],
      cwd: '/opt/lemonade'
    })
    expect(buildLemonadeCommand('/usr/local/bin/lemonade-server', { port: 13306, binaryPath: null, autoStart: false })).toEqual({
      file: '/usr/local/bin/lemonade-server',
      args: ['serve', '--host', '127.0.0.1', '--port', '13306'],
      cwd: '/usr/local/bin'
    })
  })

  it('maps Lemonade model labels and recipes to Cloth ModelInfo accurately', () => {
    const vlm = lemonadeModelToInfo({
      id: 'Qwen3-VL-8B',
      recipe: 'llamacpp',
      downloaded: true,
      loaded: true,
      labels: ['vision', 'reasoning'],
      contextWindow: 65_536
    })
    expect(vlm).toMatchObject({ id: 'Qwen3-VL-8B', vision: true, reasoning: true, embedding: false, contextWindow: 65_536, contextSource: 'server' })

    const img = lemonadeModelToInfo({ id: 'SDXL-Turbo', recipe: 'sd-cpp', downloaded: true, loaded: false, labels: ['image'] })
    expect(img.image).toBe(true)
    expect(img.reasoning).toBe(false)

    const emb = lemonadeModelToInfo({ id: 'nomic-embed-text-v1', recipe: 'llamacpp', downloaded: true, loaded: false, labels: ['embeddings'] })
    expect(emb.embedding).toBe(true)
  })

  it('registers an image model from disk once: reuses the same files, renames when the name holds other files', async () => {
    const { services } = makeServices()
    const pulls: { model_name: string; source?: string; recipe?: string; checkpoints?: Record<string, string>; recipe_options?: Record<string, unknown> }[] = []
    const registered = [{ id: 'qwen-image-Q4', recipe: 'sd-cpp', labels: ['image'], downloaded: true, checkpoints: { main: '/m/q.gguf', text_encoder: '/m/te.gguf', vae: '/m/vae.safetensors' } }]
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input)
      if (url.endsWith('/health')) return new Response(JSON.stringify({ status: 'ok', version: '2026.50.10', all_models_loaded: [] }), { status: 200 })
      if (url.includes('/models')) return new Response(JSON.stringify({ data: registered }), { status: 200 })
      if (url.endsWith('/pull')) {
        pulls.push(JSON.parse(String(init?.body ?? '{}')))
        return new Response(JSON.stringify({ status: 'success' }), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      return new Response('not found', { status: 404 })
    }
    const lem = new LemonadeService(services.ctx, services.providers, { fetch: mockFetch, findOnPath: () => null })
    const def = { name: 'user.qwen-image-Q4', main: '/m/q.gguf', textEncoder: '/m/te.gguf', vae: '/m/vae.safetensors', options: { steps: 8, cfg_scale: 1 } }

    expect(await lem.registerImageModel(def)).toBe('user.qwen-image-Q4')
    expect(pulls).toHaveLength(0)

    expect(await lem.registerImageModel({ ...def, textEncoder: '/other/te.gguf' })).toBe('user.qwen-image-Q4-2')
    expect(pulls[0]).toMatchObject({
      model_name: 'user.qwen-image-Q4-2',
      recipe: 'sd-cpp',
      source: 'local_path',
      checkpoints: { main: '/m/q.gguf', text_encoder: '/other/te.gguf', vae: '/m/vae.safetensors' },
      recipe_options: { steps: 8, cfg_scale: 1 }
    })
  })

  it('loads an image model with its settings and saves them, always sending the arguments field', async () => {
    const { services } = makeServices()
    const loads: Record<string, unknown>[] = []
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input)
      if (url.endsWith('/health')) return new Response(JSON.stringify({ status: 'ok', version: '2026.50.10', all_models_loaded: [] }), { status: 200 })
      if (url.includes('/models')) return new Response(JSON.stringify({ data: [{ id: 'user.img', recipe: 'sd-cpp', downloaded: true, recipe_options: { steps: 8 } }] }), { status: 200 })
      if (url.endsWith('/load')) {
        loads.push(JSON.parse(String(init?.body ?? '{}')))
        return new Response('{}', { status: 200 })
      }
      return new Response('not found', { status: 404 })
    }
    const lem = new LemonadeService(services.ctx, services.providers, { fetch: mockFetch, findOnPath: () => null })
    await lem.load({ modelName: 'user.img', steps: 6, cfgScale: 1, samplingMethod: 'euler', flowShift: 3, width: 768, height: 1024, sdcppArgs: '', saveOptions: true })
    expect(loads[0]).toEqual({ model_name: 'user.img', steps: 6, cfg_scale: 1, sampling_method: 'euler', flow_shift: 3, width: 768, height: 1024, sdcpp_args: '', save_options: true })
    expect((await lem.models())[0]?.recipeOptions).toEqual({ steps: 8 })
  })

  it('says how big Lemonade Server is before anything downloads', async () => {
    const { services } = makeServices()
    const asked: string[] = []
    const mockFetch: typeof fetch = async (input) => {
      asked.push(String(input))
      return new Response(JSON.stringify([{ tag_name: 'v2026.51.0', draft: false, prerelease: false, assets: [{ name: 'lemonade-embeddable-2026.51.0-macos-arm64.tar.gz', size: 61_000_000, browser_download_url: 'https://example.test/lemonade.tar.gz' }] }]), { status: 200 })
    }
    const lem = new LemonadeService(services.ctx, services.providers, { fetch: mockFetch, findOnPath: () => null, platform: 'darwin', arch: 'arm64', releasesUrl: 'https://example.test/releases' })
    expect(await lem.installInfo()).toEqual({ version: '2026.51.0', bytes: 61_000_000 })
    expect(asked).toEqual(['https://example.test/releases'])
  })

  it('reports a user. download under the id Lemonade lists it by, and cancels it by that id', async () => {
    const { services, events } = makeServices()
    const bodies: Record<string, unknown>[] = []
    let aborted = false
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input)
      if (url.endsWith('/health')) return new Response(JSON.stringify({ status: 'ok', version: '2026.50.10', all_models_loaded: [] }), { status: 200 })
      if (url.endsWith('/pull')) {
        bodies.push(JSON.parse(String(init?.body ?? '{}')))
        await new Promise<void>((resolve) => init?.signal?.addEventListener('abort', () => ((aborted = true), resolve())))
        throw new DOMException('aborted', 'AbortError')
      }
      return new Response(JSON.stringify({ data: [] }), { status: 200 })
    }
    const lem = new LemonadeService(services.ctx, services.providers, { fetch: mockFetch, findOnPath: () => null })
    const pulling = lem.pull({ modelName: 'user.Tiny', checkpoint: 'org/Tiny-GGUF:Q4_K_M' }).catch(() => undefined)
    await new Promise((r) => setTimeout(r, 10))
    expect(bodies[0]).toMatchObject({ model_name: 'user.Tiny' })
    lem.cancelPull('Tiny')
    await pulling
    expect(aborted).toBe(true)
    const ids = events.filter((e) => e.channel === 'lemonade').map((e) => (e.payload as { id?: string }).id).filter(Boolean)
    expect(ids.length).toBeGreaterThan(0)
    expect(ids.every((id) => id === 'Tiny')).toBe(true)
  })

  it('starts managed lemond, exposes downloaded models to ProviderService, supports pull/load/unload, and cleans up on stop', async () => {
    const { services, events } = makeServices()
    let healthy = false
    const loaded = new Set<string>()
    const downloaded = new Set<string>(['Qwen3-8B-GGUF'])
    let childRef: ReturnType<typeof fakeChild> | null = null

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input)
      if (url.endsWith('/health')) {
        if (!healthy) throw new Error('ECONNREFUSED')
        return new Response(
          JSON.stringify({
            status: 'ok',
            version: '1.4.0',
            all_models_loaded: [...loaded].map((m) => ({ model_name: m, recipe: 'llamacpp', type: m.includes('rerank') ? 'reranking' : 'llm' }))
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      }
      if (url.includes('/models')) {
        return new Response(
          JSON.stringify({
            data: [
              { id: 'Qwen3-8B-GGUF', recipe: 'llamacpp', size: 4.9, downloaded: downloaded.has('Qwen3-8B-GGUF'), labels: ['reasoning'], ctx_size: 32768 },
              { id: 'bge-reranker-v2', recipe: 'llamacpp', size: 0.6, downloaded: downloaded.has('bge-reranker-v2'), labels: ['reranking'] }
            ]
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      }
      if (url.endsWith('/system-info')) {
        return new Response(JSON.stringify({ 'OS Version': 'macOS 15', Processor: 'Apple M4 Max', 'Physical Memory': '64 GB' }), { status: 200 })
      }
      if (url.endsWith('/pull')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { model_name: string }
        downloaded.add(body.model_name)
        const sse = `data: ${JSON.stringify({ file: body.model_name, bytes_downloaded: 50, bytes_total: 100, percent: 50 })}\n\ndata: [DONE]\n\n`
        return new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream' } })
      }
      if (url.endsWith('/load')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { model_name: string }
        loaded.add(body.model_name)
        return new Response(JSON.stringify({ status: 'loaded' }), { status: 200 })
      }
      if (url.endsWith('/unload')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { model_name?: string }
        if (body.model_name) loaded.delete(body.model_name)
        else loaded.clear()
        return new Response(JSON.stringify({ status: 'unloaded' }), { status: 200 })
      }
      if (url.endsWith('/delete')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { model_name: string }
        downloaded.delete(body.model_name)
        loaded.delete(body.model_name)
        return new Response(JSON.stringify({ status: 'deleted' }), { status: 200 })
      }
      return new Response('not found', { status: 404 })
    }

    const lem = new LemonadeService(services.ctx, services.providers, {
      fetch: mockFetch,
      findOnPath: (name) => (name === 'lemond' ? '/usr/local/bin/lemond' : null),
      spawn: () => {
        childRef = fakeChild()
        setTimeout(() => {
          childRef?.pushOut('lemond listening on 127.0.0.1:13305\n')
          healthy = true
        }, 15)
        return childRef
      },
      kill: async (c) => {
        healthy = false
        c.kill()
      },
      healthIntervalMs: 10,
      healthTimeoutMs: 2000
    })

    const started = await lem.start()
    expect(started.state).toBe('running')
    expect(started.managed).toBe(true)
    expect(started.version).toBe('1.4.0')
    expect(lem.logsOf().join('\n')).toContain('lemond listening')

    const exposed = services.providers.get(LEMONADE_PROVIDER_ID)
    expect(exposed.local).toBe(true)
    expect(exposed.models.map((m) => m.id)).toEqual(['Qwen3-8B-GGUF'])
    expect(exposed.models[0]?.reasoning).toBe(true)
    expect(exposed.models[0]?.contextWindow).toBe(32768)

    const info = await lem.systemInfo()
    expect(info.processor).toBe('Apple M4 Max')

    await lem.pull({ modelName: 'bge-reranker-v2' })
    expect(events.some((e) => e.channel === 'lemonade' && (e.payload as { type?: string; state?: string }).type === 'progress')).toBe(true)

    const afterLoad = await lem.load({ modelName: 'bge-reranker-v2' })
    expect(afterLoad.loadedModels.map((m) => m.model_name)).toContain('bge-reranker-v2')
    expect(lem.rerankEndpoint()).toEqual({ url: 'http://127.0.0.1:13305/api/v1/reranking', model: 'bge-reranker-v2' })

    const afterUnload = await lem.unload('bge-reranker-v2')
    expect(afterUnload.loadedModels).toHaveLength(0)

    await lem.deleteModel('bge-reranker-v2')
    expect((await lem.models(true)).find((m) => m.id === 'bge-reranker-v2')?.downloaded).toBe(false)

    const stopped = await lem.stop()
    expect(stopped.state).toBe('stopped')
    expect(services.providers.list().some((p) => p.id === LEMONADE_PROVIDER_ID)).toBe(false)
  })

  it('supports Linux llama.cpp release patterns and nvidia-smi GPU parsing', () => {
    const linux = assetPatterns({ platform: 'linux', arch: 'x64' })
    expect(linux.vulkan?.test('llama-b12345-bin-ubuntu-vulkan-x64.tar.gz')).toBe(true)
    expect(linux.cpu?.test('llama-b12345-bin-ubuntu-x64.tar.gz')).toBe(true)

    const gpus = parseNvidiaSmi('NVIDIA GeForce RTX 4090, 24564, 21000\n')
    expect(gpus).toEqual([{ name: 'NVIDIA GeForce RTX 4090', totalMiB: 24564, freeMiB: 21000, vendor: 'nvidia' }])
  })

  it('round-trips structured Lemonade llamacpp_args and strips router-owned flags', () => {
    const raw = '-m /ignore.gguf --port 8080 --jinja -fa on -ctk q8_0 -ctv q8_0 --cache-reuse 256 --temp 1.0 --min-p 0 --top-p 0.95 --top-k 20 --reasoning-preserve --lazy-mode on -ot per_layer_token_embd=CPU'
    const parsed = parseLemonadeLlamaArgs(raw)
    expect(parsed).toMatchObject({
      flashAttention: true,
      kvQuant: 'q8_0',
      cacheReuse: 256,
      temp: 1,
      minP: 0,
      topP: 0.95,
      topK: 20,
      reasoningPreserve: true,
      extra: '--lazy-mode on -ot per_layer_token_embd=CPU'
    })
    const built = buildLemonadeLlamaArgs(parsed)
    expect(built).toBe('-fa on -ctk q8_0 -ctv q8_0 --cache-reuse 256 --temp 1 --top-p 0.95 --top-k 20 --min-p 0 --reasoning-preserve --lazy-mode on -ot per_layer_token_embd=CPU')
    expect(built).not.toContain('--port')
    expect(built).not.toContain('--jinja')
    expect(built).not.toContain('-m ')

    expect(isPrismTernaryRef('prism-ml/Ternary-Bonsai-2.5-27B-GGUF')).toBe(true)
    expect(isPrismTernaryRef('PTQ1_0-mtp')).toBe(true)
    expect(isPrismTernaryRef('unsloth/Qwen3-14B-GGUF')).toBe(false)
    expect(lemonadeUserModelName('Qwen 3 14B.gguf')).toBe('user.Qwen-3-14B')
  })

  it('registers local GGUFs into Lemonade idempotently via source: local_path', async () => {
    const { services } = makeServices()
    const pulls: Record<string, unknown>[] = []
    const known = [{ id: 'Existing-Model', checkpoint: '/models/existing.gguf', recipe: 'llamacpp', downloaded: true, labels: [] },
      { id: 'Broken-Model', checkpoint: 'C:\\models\\broken.gguf', checkpoints: { main: 'C:\\models\\broken.gguf', mmproj: 'C:C:\\models\\mmproj.gguf' }, recipe: 'llamacpp', downloaded: false, labels: [], recipe_options: { ctx_size: 8192 } }]
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input)
      if (url.endsWith('/health')) return new Response(JSON.stringify({ status: 'ok', version: '9.2.0', all_models_loaded: [] }), { status: 200 })
      if (url.includes('/models')) return new Response(JSON.stringify({ data: known }), { status: 200 })
      if (url.endsWith('/pull')) {
        pulls.push(JSON.parse(String(init?.body ?? '{}')))
        return new Response(JSON.stringify({ status: 'success' }), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      return new Response('not found', { status: 404 })
    }
    const lem = new LemonadeService(services.ctx, services.providers, { fetch: mockFetch, findOnPath: () => null })

    expect(await lem.registerLocalGguf({ path: '/models/existing.gguf', name: 'Existing Model' })).toBe('Existing-Model')
    expect(pulls).toHaveLength(0)

    const added = await lem.registerLocalGguf({
      path: '/models/qwen3-14b.gguf',
      mmprojPath: '/models/mmproj.gguf',
      name: 'Qwen3 14B',
      reasoning: true,
      recipeOptions: { ctx_size: 32768, llamacpp_args: '-fa on -ctk q8_0 -ctv q8_0' }
    })
    expect(added).toBe('user.Qwen3-14B')
    expect(pulls[0]).toMatchObject({
      model_name: 'user.Qwen3-14B',
      recipe: 'llamacpp',
      source: 'local_path',
      checkpoints: { main: '/models/qwen3-14b.gguf', mmproj: '/models/mmproj.gguf' },
      vision: true,
      reasoning: true,
      recipe_options: { ctx_size: 32768, llamacpp_args: '-fa on -ctk q8_0 -ctv q8_0' }
    })
    expect(pulls[0]).not.toHaveProperty('mmproj')

    const again = await lem.registerLocalGguf({ path: 'C:\\models\\broken.gguf', mmprojPath: 'C:\\models\\mmproj.gguf', name: 'Broken Model', recipeOptions: { ctx_size: 32768 } })
    expect(again).toBe('user.Broken-Model-2')
    expect(pulls[1]).toMatchObject({ checkpoints: { main: 'C:\\models\\broken.gguf', mmproj: 'C:\\models\\mmproj.gguf' }, recipe_options: { ctx_size: 8192 } })
  })
})
