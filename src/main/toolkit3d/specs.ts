import { Type, type Static, type TSchema } from 'typebox'
import { SCULTA_TOPICS, SCULTA_TX_ACTIONS, SCULTA_UNITS, SCULTA_VIEWS, scultaManager, type ScultaIoOpts } from '../agent/sculta'
import { AUDIO_PRESETS, AUDIO_SCALES, audioSynth } from './audio'
import { gltfInspect, gltfOptimize } from './gltf'
import { gen3dFromImage, genAudioAi } from './hf-spaces'
import type { ToolkitIoOpts } from './io'
import { pbrBake } from './pbr'
import { POLYHAVEN_RES, POLYHAVEN_TYPES, polyhavenDownload, polyhavenSearch } from './polyhaven'
import { TERRAIN_PRESETS, terrainGenerate } from './terrain'
import type { JsonValue } from '@earendil-works/pi-ai'
import type { BuiltinToolInfo, FileChange, RagHit, StageGate, ToolWhere } from '@shared/types'
import type { SettingsService } from '../core/settings'

export interface ToolkitCtx {
  deps: { dataDir?: string; settings?: SettingsService }
  scope: {
    workspace: string | null
    extraWorkspaces?: string[]
    fileAccess?: 'none' | 'read' | 'write'
    sessionId?: string
    autoApprove?: () => string
    permissions?: () => string
    vision?: boolean
    onFile?: (abs: string) => void
  }
}

export interface ToolkitRunResult {
  text: string
  images?: { data: string; mimeType: 'image/png' }[]
  details?: Record<string, JsonValue | RagHit[] | FileChange[] | StageGate | undefined>
  terminate?: boolean
}

export interface ToolkitBuiltinSpec<P extends TSchema = TSchema> {
  name: string
  label: string
  group: BuiltinToolInfo['group']
  availability: string
  parameters: P
  description(ctx: ToolkitCtx | null): string
  when(ctx: ToolkitCtx): boolean
  run(params: Static<P>, ctx: ToolkitCtx, signal?: AbortSignal, id?: string): Promise<ToolkitRunResult>
}

function spec<P extends TSchema>(s: ToolkitBuiltinSpec<P>): ToolkitBuiltinSpec {
  return s as ToolkitBuiltinSpec
}

function sessionKey(ctx: ToolkitCtx): string {
  return ctx.scope.sessionId || (ctx.scope.workspace ? `ws:${ctx.scope.workspace}` : 'default')
}

function isWritable(ctx: ToolkitCtx): boolean {
  const plan = ctx.scope.permissions?.() === 'plan'
  const autoEdits = !!ctx.scope.autoApprove && ctx.scope.autoApprove() !== 'none'
  return !plan && ctx.scope.fileAccess === 'write' && (!!ctx.scope.sessionId || autoEdits)
}

function scultaIo(ctx: ToolkitCtx): ScultaIoOpts {
  return {
    workspace: ctx.scope.workspace,
    writable: isWritable(ctx),
    includeImages: ctx.scope.vision === true,
    onFile: ctx.scope.onFile
  }
}

function toolkitIo(ctx: ToolkitCtx): ToolkitIoOpts {
  return {
    workspace: ctx.scope.workspace,
    extraRoots: ctx.scope.extraWorkspaces,
    writable: isWritable(ctx),
    includeImages: ctx.scope.vision === true,
    sessionKey: sessionKey(ctx),
    onFile: ctx.scope.onFile
  }
}

function remoteOpts(ctx: ToolkitCtx, signal?: AbortSignal) {
  const s = ctx.deps.settings?.get()
  return {
    caCertPath: s?.webCaCertPath,
    dataDir: ctx.deps.dataDir,
    hfToken: s?.hfToken,
    local3dUrl: s?.toolkit3d?.local3dUrl,
    localAudioUrl: s?.toolkit3d?.localAudioUrl,
    signal
  }
}

const W = (chats: boolean, subagents: boolean, flows: boolean, apps: boolean): ToolWhere => ({ chats, subagents, flows, apps })

export const TOOLKIT3D_WHERE: Record<string, ToolWhere> = {
  sculta_eval: W(true, true, true, false),
  sculta_inspect: W(true, true, true, false),
  sculta_tx: W(true, true, true, false),
  sculta_export: W(true, true, true, false),
  terrain_generate: W(true, true, true, false),
  pbr_bake: W(true, true, true, false),
  audio_synth: W(true, true, true, false),
  polyhaven_search: W(true, true, true, false),
  polyhaven_download: W(true, true, true, false),
  gltf_inspect: W(true, true, true, false),
  gltf_optimize: W(true, true, true, false),
  gen3d_from_image: W(true, true, true, false),
  gen_audio_ai: W(true, true, true, false)
}

export const TOOLKIT3D_SPECS: ToolkitBuiltinSpec[] = [
  spec({
    name: 'sculta_eval',
    label: '3D model eval',
    group: 'modeling',
    availability: 'Everywhere (bundled pure-Rust Sculta WASM engine)',
    parameters: Type.Object({
      code: Type.String({ description: 'Sculta-Pipe 3D modeling script (e.g. "units(\\"mm\\")\\npart = box(40, 20, 4) | bevel(vertical, 2) | cut(cyl(4, 10))"). Scalars, macros, and named parts persist across calls in this chat.' }),
      strict: Type.Optional(Type.Boolean({ description: 'Auto-roll back if watertight/manifold invariants fail (default true).' })),
      unit: Type.Optional(Type.Union(SCULTA_UNITS.map((u) => Type.Literal(u)), { description: 'Optional unit override before eval (m|cm|mm|um|in|ft).' })),
      out: Type.Optional(Type.Array(Type.String(), { description: 'Optional paths to export/render in the same turn (e.g. ["preview.png", "model.glb", "part.step"]). .png returns an inline preview image when the model supports vision.' })),
      part: Type.Optional(Type.String({ description: 'Specific named part to export when out[] is given (defaults to last modified part unless scene=true).' })),
      scene: Type.Optional(Type.Boolean({ description: 'Export/render ALL named scene parts together when out[] is given (default false).' })),
      size: Type.Optional(Type.Number({ description: 'PNG preview resolution in px (128–2048, default 512).' })),
      view: Type.Optional(Type.Union(SCULTA_VIEWS.map((v) => Type.Literal(v)), { description: 'Camera view for PNG previews: quad (default 4-view), front, back, right, left, top, or iso.' }))
    }),
    description: () =>
      'Evaluate declarative Sculta-Pipe 3D modeling code into watertight manifold solid geometry in milliseconds (persists named parts & scalars across turns in this chat). Automatically enforces watertightness (strict=true rolls back errors), runs zero-token craftsmanship linting, and can export/render out[] (.glb, .step, .3mf, .stl, .obj, .svg, .png) in the same turn. Load the 3d-modeling skill or call sculta_inspect({ spec: true }) if you need the Sculta-Pipe reference.',
    when: () => true,
    async run(p, ctx) {
      const res = await scultaManager.eval(
        sessionKey(ctx),
        {
          code: p.code,
          strict: p.strict,
          unit: p.unit as (typeof SCULTA_UNITS)[number] | undefined,
          out: p.out,
          part: p.part,
          scene: p.scene,
          size: p.size,
          view: p.view as (typeof SCULTA_VIEWS)[number] | undefined
        },
        scultaIo(ctx)
      )
      return { text: res.text, images: res.images }
    }
  }),
  spec({
    name: 'sculta_inspect',
    label: '3D model inspect',
    group: 'modeling',
    availability: 'Everywhere',
    parameters: Type.Object({
      part: Type.Optional(Type.String({ description: 'Named part to inspect in detail (invariants, tags, planar faces, cylindrical bores/bosses, symmetry, wall thickness).' })),
      lint: Type.Optional(Type.Boolean({ description: 'Run deterministic Layer A geometric craftsmanship lint and pairwise assembly contact graph (Intersecting, FlushContact, NearGap, Disjoint).' })),
      spec: Type.Optional(Type.Boolean({ description: 'Return the compact core Sculta-Pipe language reference (~485 tokens).' })),
      topic: Type.Optional(Type.Union(SCULTA_TOPICS.map((t) => Type.Literal(t)), { description: 'Load an advanced Sculta-Pipe topic reference: deform, curves, uv, normals, remesh, or scene.' }))
    }),
    description: () =>
      'Inspect the current 3D modeling scene without mutating state: list part invariants, extract single-part CAD features (planes, bores/bosses, wall thickness, symmetry), run craftsmanship lint + assembly contact graph (lint=true), or fetch Sculta-Pipe syntax/topic docs (spec=true or topic).',
    when: () => true,
    async run(p, ctx) {
      const res = await scultaManager.inspect(sessionKey(ctx), {
        part: p.part,
        lint: p.lint,
        spec: p.spec,
        topic: p.topic as (typeof SCULTA_TOPICS)[number] | undefined
      })
      return { text: res.text }
    }
  }),
  spec({
    name: 'sculta_tx',
    label: '3D model snapshot',
    group: 'modeling',
    availability: 'Everywhere',
    parameters: Type.Object({
      action: Type.Union(SCULTA_TX_ACTIONS.map((a) => Type.Literal(a)), { description: 'Snapshot action: checkpoint, rollback, undo, or reset (clears the scene).' }),
      tag: Type.Optional(Type.String({ description: 'Optional checkpoint tag name for checkpoint/rollback (default "default").' }))
    }),
    description: () =>
      'Instant copy-on-write snapshot control for the current 3D modeling session: checkpoint before risky/exploratory geometry changes, rollback to a tag, undo the last eval, or reset to start a fresh scene. (Note: sculta_eval with strict=true already auto-rolls back errors.)',
    when: () => true,
    async run(p, ctx) {
      const res = await scultaManager.tx(sessionKey(ctx), {
        action: p.action as (typeof SCULTA_TX_ACTIONS)[number],
        tag: p.tag
      })
      return { text: res.text }
    }
  }),
  spec({
    name: 'sculta_export',
    label: '3D model export',
    group: 'modeling',
    availability: 'Everywhere',
    parameters: Type.Object({
      path: Type.Optional(Type.String({ description: 'Single output file path (.glb, .step/.stp, .3mf, .stl, .obj, .svg blueprint, or .png studio render).' })),
      paths: Type.Optional(Type.Array(Type.String(), { description: 'Multiple output paths to write in one batched call (e.g. ["preview.png", "assembly.glb", "assembly.step"]).' })),
      part: Type.Optional(Type.String({ description: 'Named part to export (defaults to last modified part unless scene=true).' })),
      scene: Type.Optional(Type.Boolean({ description: 'Export/render ALL named scene parts together with their materials intact (default false).' })),
      size: Type.Optional(Type.Number({ description: 'PNG render resolution in px (128–2048, default 512).' })),
      view: Type.Optional(Type.Union(SCULTA_VIEWS.map((v) => Type.Literal(v)), { description: 'Camera view for PNG renders: quad (default 4-view), front, back, right, left, top, or iso.' }))
    }),
    description: () =>
      'Export the 3D model or multi-part assembly (scene=true) to .glb (PBR glTF), analytic B-rep .step, .3mf, .stl, .obj, dimensioned .svg blueprint, or studio .png preview (~3 ms, zero GPU; returns inline image to vision models).',
    when: () => true,
    async run(p, ctx) {
      const res = await scultaManager.export(
        sessionKey(ctx),
        {
          path: p.path,
          paths: p.paths,
          part: p.part,
          scene: p.scene,
          size: p.size,
          view: p.view as (typeof SCULTA_VIEWS)[number] | undefined
        },
        scultaIo(ctx)
      )
      return { text: res.text, images: res.images }
    }
  }),
  spec({
    name: 'terrain_generate',
    label: 'Generate 3D terrain',
    group: 'modeling',
    availability: 'Everywhere (offline pure-Node generator)',
    parameters: Type.Object({
      outDir: Type.String({ description: 'Relative workspace directory to write heightmap.png, heights.f32, normal.png, splatmap.png, terrain.json, and preview.png.' }),
      preset: Type.Optional(Type.Union(TERRAIN_PRESETS.map((x) => Type.Literal(x)), { description: 'Terrain preset: alpine (default), canyon, island, dunes, hills, or volcanic.' })),
      size: Type.Optional(Type.Number({ description: 'Grid resolution (64–1024, default 256).' })),
      seed: Type.Optional(Type.Number({ description: 'Deterministic seed (default 42).' })),
      erosionSteps: Type.Optional(Type.Number({ description: 'Hydraulic erosion droplets (0–200000, default scales with size).' })),
      worldSize: Type.Optional(Type.Number({ description: 'Horizontal terrain extent in metres (default 256).' })),
      heightScale: Type.Optional(Type.Number({ description: 'Maximum vertical elevation in metres (default 48).' }))
    }),
    description: () =>
      'Generate a realistic eroded 3D terrain offline: outputs a 16-bit heightmap.png, raw Float32 heights.f32 (shared identically between Three.js displaced meshes and Rapier ColliderDesc.heightfield), Sobel normal.png, RGBA splatmap.png (grass/rock/flow/snow), terrain.json, and an inline shaded relief preview.png.',
    when: () => true,
    async run(p, ctx) {
      const res = await terrainGenerate(
        {
          outDir: p.outDir,
          preset: p.preset as (typeof TERRAIN_PRESETS)[number] | undefined,
          size: p.size,
          seed: p.seed,
          erosionSteps: p.erosionSteps,
          worldSize: p.worldSize,
          heightScale: p.heightScale
        },
        toolkitIo(ctx)
      )
      return { text: res.text, images: res.images }
    }
  }),
  spec({
    name: 'pbr_bake',
    label: 'Bake PBR textures',
    group: 'modeling',
    availability: 'Everywhere (offline image processor)',
    parameters: Type.Object({
      source: Type.String({ description: 'Relative workspace path to the input texture image (PNG, JPEG, or WebP).' }),
      outDir: Type.String({ description: 'Relative workspace directory to write albedo.png, normal.png, roughness.png, ao.png, height.png, orm.png, and preview.png.' }),
      seamless: Type.Optional(Type.Boolean({ description: 'Apply offset + cosine edge-blend for seamless tiling (default true).' })),
      normalStrength: Type.Optional(Type.Number({ description: 'Sobel normal strength (0.1–12, default 2.5).' })),
      roughnessMin: Type.Optional(Type.Number({ description: 'Minimum roughness (0–1, default 0.35).' })),
      roughnessMax: Type.Optional(Type.Number({ description: 'Maximum roughness (0–1, default 0.9).' })),
      metallic: Type.Optional(Type.Number({ description: 'Constant metallic factor baked into ORM blue channel (0–1, default 0).' })),
      invertRoughness: Type.Optional(Type.Boolean({ description: 'Map dark pixels to glossy instead of rough (default false).' })),
      size: Type.Optional(Type.Number({ description: 'Optional square output resolution (64–2048).' }))
    }),
    description: () =>
      'Convert any flat image (e.g. generated texture or disk) into a full offline PBR texture set: optional seamless tiling, Sobel tangent-space normal.png, roughness.png, ao.png, height.png, packed orm.png (R=AO G=Rough B=Metal), and an inline 2x2 contact sheet preview.',
    when: () => true,
    async run(p, ctx) {
      const res = await pbrBake(p, toolkitIo(ctx))
      return { text: res.text, images: res.images }
    }
  }),
  spec({
    name: 'audio_synth',
    label: 'Synthesize game audio',
    group: 'modeling',
    availability: 'Everywhere (offline pure-TS WAV synth)',
    parameters: Type.Object({
      outPath: Type.String({ description: 'Relative workspace output .wav path (e.g. "assets/audio/click.wav").' }),
      preset: Type.Union(AUDIO_PRESETS.map((x) => Type.Literal(x)), { description: 'SFX, ambient loop, or musical stem preset.' }),
      duration: Type.Optional(Type.Number({ description: 'Duration in seconds (0.05–30).' })),
      seed: Type.Optional(Type.Number({ description: 'Deterministic noise seed (default 1).' })),
      pitchHz: Type.Optional(Type.Number({ description: 'Base pitch in Hz (30–4000, default 220).' })),
      bpm: Type.Optional(Type.Number({ description: 'Tempo for bass/arp stems (40–240, default 110).' })),
      scale: Type.Optional(Type.Union(AUDIO_SCALES.map((x) => Type.Literal(x)), { description: 'Musical scale: minor (default), major, pentatonic, or dorian.' })),
      loop: Type.Optional(Type.Boolean({ description: 'Apply equal-power loop crossfade (defaults true for ambient/music presets).' })),
      reverb: Type.Optional(Type.Number({ description: 'Reverb wet mix (0–1).' })),
      normalizeDb: Type.Optional(Type.Number({ description: 'Peak normalization target in dBFS (-24..0, default -1).' }))
    }),
    description: () =>
      'Synthesize game-ready 44.1 kHz 16-bit PCM .wav sound effects (click, impact, footstep, pickup, laser, whoosh, explosion, jump, hit), seamless ambient loops (wind, rain, hum, ocean, fire, cave), or musical stems (pad, bass, arp, chord_loop) completely offline with zero external tools.',
    when: () => true,
    async run(p, ctx) {
      const res = await audioSynth(
        {
          outPath: p.outPath,
          preset: p.preset as (typeof AUDIO_PRESETS)[number],
          duration: p.duration,
          seed: p.seed,
          pitchHz: p.pitchHz,
          bpm: p.bpm,
          scale: p.scale as (typeof AUDIO_SCALES)[number] | undefined,
          loop: p.loop,
          reverb: p.reverb,
          normalizeDb: p.normalizeDb
        },
        toolkitIo(ctx)
      )
      return { text: res.text }
    }
  }),
  spec({
    name: 'polyhaven_search',
    label: 'Search Poly Haven',
    group: 'modeling',
    availability: 'Everywhere (CC0 API + local catalog cache)',
    parameters: Type.Object({
      type: Type.Union(POLYHAVEN_TYPES.map((x) => Type.Literal(x)), { description: 'Asset kind: hdris, textures, or models.' }),
      query: Type.Optional(Type.String({ description: 'Space-separated keywords (e.g. "sunset forest" or "mossy stone").' })),
      category: Type.Optional(Type.String({ description: 'Optional category substring filter.' })),
      limit: Type.Optional(Type.Number({ description: 'Max results to return (1–30, default 12).' }))
    }),
    description: () =>
      'Search Poly Haven’s free CC0 library of HDRI lighting maps, photoscanned PBR textures, and 3D prop models (no API key needed; caches catalog locally for offline reuse).',
    when: () => true,
    async run(p, ctx, signal) {
      const res = await polyhavenSearch(
        {
          type: p.type as (typeof POLYHAVEN_TYPES)[number],
          query: p.query,
          category: p.category,
          limit: p.limit
        },
        remoteOpts(ctx, signal)
      )
      return { text: res.text }
    }
  }),
  spec({
    name: 'polyhaven_download',
    label: 'Download Poly Haven asset',
    group: 'modeling',
    availability: 'Everywhere (CC0 API + offline cache)',
    parameters: Type.Object({
      id: Type.String({ description: 'Poly Haven asset id returned by polyhaven_search.' }),
      type: Type.Union(POLYHAVEN_TYPES.map((x) => Type.Literal(x)), { description: 'Asset kind: hdris, textures, or models.' }),
      outDir: Type.String({ description: 'Relative workspace directory to save the downloaded asset files.' }),
      resolution: Type.Optional(Type.Union(POLYHAVEN_RES.map((x) => Type.Literal(x)), { description: 'Resolution: 1k (default), 2k, or 4k.' })),
      format: Type.Optional(Type.String({ description: 'Optional preferred format (hdr/exr for HDRIs, png/jpg for textures, glb for models).' })),
      packOrm: Type.Optional(Type.Boolean({ description: 'For textures, automatically pack orm.png (R=AO G=Rough B=Metal) when maps exist (default true).' }))
    }),
    description: () =>
      'Download a CC0 Poly Haven HDRI, PBR texture set (auto-packing web-ready orm.png), or .glb model into the workspace and cache it locally in Cloth for offline reuse.',
    when: () => true,
    async run(p, ctx, signal) {
      const res = await polyhavenDownload(
        {
          id: p.id,
          type: p.type as (typeof POLYHAVEN_TYPES)[number],
          outDir: p.outDir,
          resolution: p.resolution as (typeof POLYHAVEN_RES)[number] | undefined,
          format: p.format,
          packOrm: p.packOrm
        },
        toolkitIo(ctx),
        remoteOpts(ctx, signal)
      )
      return { text: res.text }
    }
  }),
  spec({
    name: 'gltf_inspect',
    label: 'Inspect glTF / GLB',
    group: 'modeling',
    availability: 'Everywhere (pure-JS glTF-Transform)',
    parameters: Type.Object({
      path: Type.String({ description: 'Relative workspace path to a .glb file.' })
    }),
    description: () =>
      'Inspect a workspace .glb 3D model: byte size, mesh count, draw calls (primitives), triangles, vertices, bounding box, materials, texture dimensions, and animation clip names/durations.',
    when: () => true,
    async run(p, ctx) {
      const res = await gltfInspect(p.path, ctx.scope.workspace, ctx.scope.extraWorkspaces)
      return { text: res.text }
    }
  }),
  spec({
    name: 'gltf_optimize',
    label: 'Optimize glTF / GLB',
    group: 'modeling',
    availability: 'Everywhere (pure-JS glTF-Transform)',
    parameters: Type.Object({
      path: Type.String({ description: 'Relative workspace input .glb path.' }),
      outPath: Type.String({ description: 'Relative workspace output .glb path.' }),
      maxTextureSize: Type.Optional(Type.Number({ description: 'Downscale embedded textures above this dimension (64–4096, default 1024).' })),
      quantize: Type.Optional(Type.Boolean({ description: 'Quantize mesh attributes for smaller web downloads (default true).' })),
      weld: Type.Optional(Type.Boolean({ description: 'Weld duplicate vertices (default true).' }))
    }),
    description: () =>
      'Optimize a .glb 3D asset for fast web portfolio loading: dedup, prune, optional weld and quantize, and resize oversized embedded textures. Reports before/after byte size, triangles, and draw calls.',
    when: () => true,
    async run(p, ctx) {
      const res = await gltfOptimize(p, toolkitIo(ctx))
      return { text: res.text }
    }
  }),
  spec({
    name: 'gen3d_from_image',
    label: 'Generate 3D from image',
    group: 'modeling',
    availability: 'Online Hugging Face Spaces or local endpoint in Settings',
    parameters: Type.Object({
      imagePath: Type.String({ description: 'Relative workspace path to concept/reference image (PNG, JPEG, or WebP).' }),
      outPath: Type.String({ description: 'Relative workspace output .glb path.' }),
      backend: Type.Optional(Type.Union([Type.Literal('auto'), Type.Literal('local'), Type.Literal('trellis'), Type.Literal('hunyuan')], { description: 'auto (default: local URL if configured, else TRELLIS.2 Space), local, trellis, or hunyuan.' })),
      seed: Type.Optional(Type.Number({ description: 'Generation seed (default 42).' }))
    }),
    description: () =>
      'Generate an organic or detailed .glb 3D model from a reference image using a configured local endpoint (Settings → Models → 3D & audio toolkit) or free Hugging Face Spaces (TRELLIS.2 / Hunyuan3D-2.1). Falls back with guidance if offline or rate-limited.',
    when: () => true,
    async run(p, ctx, signal) {
      const res = await gen3dFromImage(
        {
          imagePath: p.imagePath,
          outPath: p.outPath,
          backend: p.backend as 'auto' | 'local' | 'trellis' | 'hunyuan' | undefined,
          seed: p.seed
        },
        toolkitIo(ctx),
        remoteOpts(ctx, signal)
      )
      return { text: res.text }
    }
  }),
  spec({
    name: 'gen_audio_ai',
    label: 'Generate AI SFX / music',
    group: 'modeling',
    availability: 'Online Hugging Face Spaces or local endpoint in Settings',
    parameters: Type.Object({
      mode: Type.Union([Type.Literal('sfx'), Type.Literal('music')], { description: 'sfx (MMAudio text-to-SFX or video-to-foley) or music (ACE-Step instrumental).' }),
      prompt: Type.String({ description: 'Description of the sound effect or music track.' }),
      outPath: Type.String({ description: 'Relative workspace output audio path (.wav or .mp3).' }),
      videoPath: Type.Optional(Type.String({ description: 'Optional relative workspace video path for synchronized foley (sfx mode).' })),
      duration: Type.Optional(Type.Number({ description: 'Target duration in seconds (1–180).' })),
      seed: Type.Optional(Type.Number({ description: 'Generation seed (default 42).' })),
      backend: Type.Optional(Type.Union([Type.Literal('auto'), Type.Literal('local'), Type.Literal('mmaudio'), Type.Literal('acestep')], { description: 'auto (default), local, mmaudio, or acestep.' }))
    }),
    description: () =>
      'Generate AI sound effects, video-synced foley, or instrumental music using a configured local endpoint (Settings → Models → 3D & audio toolkit) or free Hugging Face Spaces (MMAudio / ACE-Step). Falls back with guidance to audio_synth if offline or rate-limited.',
    when: () => true,
    async run(p, ctx, signal) {
      const res = await genAudioAi(
        {
          mode: p.mode as 'sfx' | 'music',
          prompt: p.prompt,
          outPath: p.outPath,
          videoPath: p.videoPath,
          duration: p.duration,
          seed: p.seed,
          backend: p.backend as 'auto' | 'local' | 'mmaudio' | 'acestep' | undefined
        },
        toolkitIo(ctx),
        remoteOpts(ctx, signal)
      )
      return { text: res.text }
    }
  })
]
