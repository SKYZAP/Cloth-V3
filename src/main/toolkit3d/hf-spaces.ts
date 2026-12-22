import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { basename, dirname, extname } from 'node:path'
import { fetchWithWebCa } from '../web/transport'
import { formatBytes, resolveReadTarget, resolveWriteTarget, type ToolkitIoOpts, type ToolkitToolOutput } from './io'

export const DEFAULT_TRELLIS_SPACE = 'https://microsoft-trellis-2.hf.space'
export const DEFAULT_HUNYUAN_SPACE = 'https://tencent-hunyuan3d-2-1.hf.space'
export const DEFAULT_MMAUDIO_SPACE = 'https://hkchengrex-mmaudio.hf.space'
export const DEFAULT_ACESTEP_SPACE = 'https://ace-step-ace-step.hf.space'

export interface HfSpaceOpts {
  hfToken?: string
  local3dUrl?: string
  localAudioUrl?: string
  caCertPath?: string
  fetchFn?: typeof fetch
  baseUrlOverride?: string
  signal?: AbortSignal
}

function authHeaders(token: string | undefined): Record<string, string> {
  const clean = (token || process.env.HF_TOKEN || '').trim()
  return clean ? { authorization: `Bearer ${clean}` } : {}
}

type HttpResponse = Pick<Response, 'ok' | 'status' | 'text' | 'json' | 'arrayBuffer'>

function doFetch(url: string, init: RequestInit, opts: HfSpaceOpts): Promise<HttpResponse> {
  if (opts.fetchFn) return opts.fetchFn(url, init)
  return fetchWithWebCa(url, init as Parameters<typeof fetchWithWebCa>[1], opts.caCertPath)
}

function mimeForExt(filePath: string): string {
  const ext = extname(filePath).toLowerCase()
  if (ext === '.png') return 'image/png'
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg'
  if (ext === '.webp') return 'image/webp'
  if (ext === '.mp4') return 'video/mp4'
  if (ext === '.webm') return 'video/webm'
  if (ext === '.wav') return 'audio/wav'
  if (ext === '.mp3') return 'audio/mpeg'
  return 'application/octet-stream'
}

async function uploadGradioFile(base: string, absPath: string, opts: HfSpaceOpts): Promise<string> {
  const bytes = await readFile(absPath)
  const form = new FormData()
  form.append('files', new Blob([new Uint8Array(bytes)], { type: mimeForExt(absPath) }), basename(absPath))
  const res = await doFetch(
    `${base}/gradio_api/upload`,
    {
      method: 'POST',
      headers: authHeaders(opts.hfToken),
      body: form,
      signal: opts.signal ?? AbortSignal.timeout(60_000)
    },
    opts
  )
  if (!res.ok) throw new Error(`Upload failed (HTTP ${res.status}): ${(await res.text()).slice(0, 300)}`)
  const arr = (await res.json()) as unknown
  const first = Array.isArray(arr) ? arr[0] : null
  if (typeof first !== 'string' || !first) throw new Error('Gradio upload returned no file path')
  return first
}

function extractFileUrl(base: string, value: unknown): string | null {
  if (typeof value === 'string') {
    if (/^https?:\/\//i.test(value)) return value
    if (value.startsWith('/')) return `${base}${value}`
    return `${base}/gradio_api/file=${encodeURIComponent(value)}`
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const hit = extractFileUrl(base, item)
      if (hit) return hit
    }
    return null
  }
  if (value && typeof value === 'object') {
    const rec = value as Record<string, unknown>
    if (typeof rec.url === 'string' && rec.url) return rec.url
    if (typeof rec.path === 'string' && rec.path) return `${base}/gradio_api/file=${rec.path}`
    if (rec.value !== undefined) return extractFileUrl(base, rec.value)
  }
  return null
}

function parseSseResult(sseText: string): { event: string; data: unknown } {
  const blocks = sseText.split(/\r?\n\r?\n/)
  let lastEvent = ''
  let lastData = ''
  for (const block of blocks) {
    let ev = ''
    const dataLines: string[] = []
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith('event:')) ev = line.slice(6).trim()
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim())
    }
    if (ev === 'complete' || ev === 'error') {
      lastEvent = ev
      lastData = dataLines.join('\n')
    }
  }
  if (!lastEvent) throw new Error('Gradio stream ended without a complete or error event')
  let parsed: unknown = lastData
  try {
    parsed = JSON.parse(lastData)
  } catch {
    parsed = lastData
  }
  return { event: lastEvent, data: parsed }
}

async function callGradioSpace(
  base: string,
  apiName: string,
  data: unknown[],
  opts: HfSpaceOpts
): Promise<Buffer> {
  const startRes = await doFetch(
    `${base}/gradio_api/call/${apiName}`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...authHeaders(opts.hfToken) },
      body: JSON.stringify({ data }),
      signal: opts.signal ?? AbortSignal.timeout(60_000)
    },
    opts
  )
  if (!startRes.ok) {
    const msg = (await startRes.text()).slice(0, 300)
    throw new Error(`HTTP ${startRes.status}: ${msg}`)
  }
  const started = (await startRes.json()) as { event_id?: string }
  if (!started.event_id) throw new Error('Gradio server returned no event_id')

  const sseRes = await doFetch(
    `${base}/gradio_api/call/${apiName}/${encodeURIComponent(started.event_id)}`,
    {
      headers: { accept: 'text/event-stream', ...authHeaders(opts.hfToken) },
      signal: opts.signal ?? AbortSignal.timeout(180_000)
    },
    opts
  )
  if (!sseRes.ok) throw new Error(`HTTP ${sseRes.status}: ${(await sseRes.text()).slice(0, 300)}`)
  const sseText = await sseRes.text()
  const result = parseSseResult(sseText)
  if (result.event === 'error') {
    const detail = typeof result.data === 'string' ? result.data : JSON.stringify(result.data)
    throw new Error(detail.slice(0, 400))
  }

  const fileUrl = extractFileUrl(base, result.data)
  if (!fileUrl) throw new Error('Gradio job finished but returned no downloadable file')
  const dlRes = await doFetch(
    fileUrl,
    { headers: authHeaders(opts.hfToken), signal: opts.signal ?? AbortSignal.timeout(60_000) },
    opts
  )
  if (!dlRes.ok) throw new Error(`Failed downloading output file (HTTP ${dlRes.status})`)
  return Buffer.from(await dlRes.arrayBuffer())
}

export async function gen3dFromImage(
  args: { imagePath: string; outPath: string; backend?: 'auto' | 'local' | 'trellis' | 'hunyuan'; seed?: number },
  io: ToolkitIoOpts,
  opts: HfSpaceOpts = {}
): Promise<ToolkitToolOutput> {
  const src = await resolveReadTarget(args.imagePath, io.workspace, io.extraRoots)
  const dst = await resolveWriteTarget(args.outPath, io)
  const backend = args.backend ?? 'auto'
  const localUrl = (opts.local3dUrl ?? '').trim().replace(/\/+$/, '')

  let base: string
  let label: string
  if (opts.baseUrlOverride) {
    base = opts.baseUrlOverride.replace(/\/+$/, '')
    label = base
  } else if (backend === 'local' || (backend === 'auto' && localUrl)) {
    if (!localUrl) throw new Error('Local 3D endpoint is not configured in Settings → Models → 3D & audio toolkit.')
    base = localUrl
    label = 'local 3D server'
  } else if (backend === 'hunyuan') {
    base = DEFAULT_HUNYUAN_SPACE
    label = 'Hunyuan3D-2.1 Space'
  } else {
    base = DEFAULT_TRELLIS_SPACE
    label = 'TRELLIS.2 Space'
  }

  try {
    const uploaded = await uploadGradioFile(base, src.absPath, opts)
    const glb = await callGradioSpace(
      base,
      'generate_and_extract_glb',
      [{ path: uploaded, meta: { _type: 'gradio.FileData' } }, Math.round(args.seed ?? 42)],
      opts
    )
    await mkdir(dirname(dst.absPath), { recursive: true })
    await writeFile(dst.absPath, glb)
    if (dst.inWorkspace) io.onFile?.(dst.absPath)
    return {
      text: `OK generated 3D model '${dst.displayPath}' (${formatBytes(glb.length)}) from '${src.displayPath}' via ${label}. Run gltf_inspect / gltf_optimize before shipping on web.`,
      images: [],
      files: [dst.absPath]
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    throw new Error(
      `3D generation via ${label} failed (${msg}). Offline alternatives: use sculta_eval for hard-surface/stylized modeling or polyhaven_download for CC0 props, or set a local endpoint / HF token in Settings.`
    )
  }
}

export async function genAudioAi(
  args: {
    mode: 'sfx' | 'music'
    prompt: string
    outPath: string
    videoPath?: string
    duration?: number
    seed?: number
    backend?: 'auto' | 'local' | 'mmaudio' | 'acestep'
  },
  io: ToolkitIoOpts,
  opts: HfSpaceOpts = {}
): Promise<ToolkitToolOutput> {
  const dst = await resolveWriteTarget(args.outPath, io)
  const backend = args.backend ?? 'auto'
  const localUrl = (opts.localAudioUrl ?? '').trim().replace(/\/+$/, '')

  let base: string
  let label: string
  let apiName: string
  if (opts.baseUrlOverride) {
    base = opts.baseUrlOverride.replace(/\/+$/, '')
    label = base
    apiName = args.mode === 'music' ? 'generate_music' : 'predict'
  } else if (backend === 'local' || (backend === 'auto' && localUrl)) {
    if (!localUrl) throw new Error('Local audio endpoint is not configured in Settings → Models → 3D & audio toolkit.')
    base = localUrl
    label = 'local audio server'
    apiName = args.mode === 'music' ? 'generate_music' : 'predict'
  } else if (backend === 'acestep' || (backend === 'auto' && args.mode === 'music')) {
    base = DEFAULT_ACESTEP_SPACE
    label = 'ACE-Step Space'
    apiName = 'generate_music'
  } else {
    base = DEFAULT_MMAUDIO_SPACE
    label = 'MMAudio Space'
    apiName = 'predict'
  }

  try {
    let payload: unknown[]
    const dur = Math.max(1, Math.min(180, Number(args.duration ?? (args.mode === 'music' ? 30 : 5))))
    const seed = Math.round(args.seed ?? 42)
    if (args.videoPath) {
      const vid = await resolveReadTarget(args.videoPath, io.workspace, io.extraRoots)
      const uploaded = await uploadGradioFile(base, vid.absPath, opts)
      payload = [{ path: uploaded, meta: { _type: 'gradio.FileData' } }, args.prompt, dur, seed]
    } else {
      payload = [args.prompt, dur, seed]
    }

    const audio = await callGradioSpace(base, apiName, payload, opts)
    await mkdir(dirname(dst.absPath), { recursive: true })
    await writeFile(dst.absPath, audio)
    if (dst.inWorkspace) io.onFile?.(dst.absPath)
    return {
      text: `OK generated ${args.mode} audio '${dst.displayPath}' (${formatBytes(audio.length)}, ${dur}s) via ${label}.`,
      images: [],
      files: [dst.absPath]
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    throw new Error(
      `AI audio generation via ${label} failed (${msg}). Offline alternatives: use audio_synth for procedural SFX/ambience/stems or Tone.js/Strudel in Three.js, or configure a local endpoint / HF token in Settings.`
    )
  }
}
