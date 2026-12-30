import { Type } from 'typebox'
import type { ToolWhere } from '@shared/types'
import { BAKE_QUALITY, lightBake, reflectionCapture, type BakeQuality } from './bake'
import { DECAL_KINDS, DECAL_SURFACES, decalPlace, type DecalSpec } from './decals'
import { PROP_SURFACES, levelLayout, type LevelArgs } from './level'
import { spec, toolkitIo, W, type ToolkitBuiltinSpec } from './spec-base'
import { TEXTURE_KINDS, TEXTURE_MOTIFS, textureGenerate, type TextureKind, type TextureMotif } from './texture-gen'

const Point = Type.Tuple([Type.Number(), Type.Number()])
const Spot = Type.Tuple([Type.Number(), Type.Number(), Type.Number()])
const optional = (description: string) => Type.Optional(Type.Number({ description }))
const text = (description: string) => Type.Optional(Type.String({ description }))

export const LEVEL_WHERE: Record<string, ToolWhere> = {
  texture_generate: W(true, true, true, false),
  level_layout: W(true, true, true, false),
  decal_place: W(true, true, true, false),
  light_bake: W(true, true, true, false),
  reflection_capture: W(true, true, true, false)
}

export const LEVEL_SPECS: ToolkitBuiltinSpec[] = [
  spec({
    name: 'texture_generate',
    label: 'Generate PBR textures',
    group: 'modeling',
    availability: 'Everywhere (offline procedural generator)',
    parameters: Type.Object({
      outDir: Type.String({ description: 'Relative workspace directory for albedo.png, normal.png, roughness.png, ao.png, height.png, orm.png, preview.png and texture.json.' }),
      description: text('The surface in words, e.g. "worn celadon wallpaper with a fan motif". Sets kind, motif, colors and wear unless you pass them.'),
      kind: Type.Optional(Type.Union(TEXTURE_KINDS.map((k) => Type.Literal(k)), { description: 'Surface type.' })),
      motif: Type.Optional(Type.Union(TEXTURE_MOTIFS.map((k) => Type.Literal(k)), { description: 'Wallpaper pattern.' })),
      colors: Type.Optional(Type.Array(Type.String(), { maxItems: 3, description: '1–3 colors as #rrggbb or a name: main, second (pattern, grout, dark pile), third (carpet flecks).' })),
      size: optional('Pixels per side (64–2048, default 1024).'),
      metres: optional('Real size one tile covers, in metres (default depends on kind).'),
      wear: optional('0 = new, 1 = ruined (default 0.4).'),
      relief: optional('Strength of the surface relief (0–4, default 1).'),
      seed: optional('Same seed, same texture (default 1).')
    }),
    description: () =>
      'Make a seamless, full PBR texture set offline from a description or parameters: wallpaper (stripe, fan, dot, trellis, leaf), carpet, ceiling_tile (with its metal grid, 0.6 m tiles), plaster, concrete, ceramic_tile, brick, wood, metal_panel (riveted hull plates), floor_plate (raised tread), metal_beam (bolted, recessed web) or corrugated_metal (container sides). Metal kinds write bare-metal areas to orm.png. The height map is real relief, not guessed from brightness. Pass outDir to level_layout textures. For photoscanned surfaces use polyhaven_search; for your own image use pbr_bake.',
    when: () => true,
    async run(p, ctx, signal) {
      const res = await textureGenerate({ ...p, kind: p.kind as TextureKind | undefined, motif: p.motif as TextureMotif | undefined }, toolkitIo(ctx, signal))
      return { text: res.text, images: res.images }
    }
  }),
  spec({
    name: 'level_layout',
    label: 'Lay out a 3D level',
    group: 'modeling',
    availability: 'Everywhere (offline)',
    parameters: Type.Object({
      outDir: Type.String({ description: 'Relative workspace directory for level.glb, level.json and plan.png.' }),
      rooms: Type.Optional(Type.Array(Type.Object({ name: text('Name'), x: Type.Number(), z: Type.Number(), width: Type.Number(), depth: Type.Number() }), { description: 'Rooms in metres. x, z is the corner with the smallest values; walls are centred on the edges, so neighbours share an edge. Overlapping rooms merge into one space.' })),
      generate: Type.Optional(
        Type.Object({ width: Type.Number(), depth: Type.Number(), bay: optional('Grid size in metres (default 3)'), openness: optional('0 = many walls, 1 = open floor (default 0.5)'), seed: optional('Seed') }, { description: 'Make an office-like floor of partitions, doorways and columns from rules. Every part can be reached.' })
      ),
      walls: Type.Optional(Type.Array(Type.Object({ from: Point, to: Point, height: optional('Metres; leave out for full height') }), { description: 'Extra walls along x or z, as [x, z] points.' })),
      openings: Type.Optional(Type.Array(Type.Object({ at: Point, width: optional('Metres (default 1)'), height: optional('Top edge (default 2.1)'), sill: optional('Bottom edge; above 0 makes a window') }), { description: 'Doorways and windows cut into the nearest wall.' })),
      columns: Type.Optional(Type.Array(Type.Object({ at: Point, size: optional('Metres (default 0.4)') }))),
      height: optional('Ceiling height in metres (default 2.7).'),
      wallThickness: optional('Metres (0.05–1, default 0.2).'),
      textures: Type.Optional(Type.Object({ wall: text('Directory'), floor: text('Directory'), ceiling: text('Directory') }, { description: 'Texture directories from texture_generate, pbr_bake or polyhaven_download (needs albedo.png).' })),
      colors: Type.Optional(Type.Object({ wall: text('Color'), floor: text('Color'), ceiling: text('Color'), trim: text('Color') }, { description: 'Plain colors where there is no texture.' })),
      baseboard: optional('Baseboard height in metres (default 0.1, 0 for none).'),
      lights: Type.Optional(
        Type.Object({ spacing: optional('Metres between panels (default 3)'), size: Type.Optional(Point), strength: optional('Brightness (default 15)'), color: text('Color'), at: Type.Optional(Type.Array(Point, { description: 'Exact [x, z] panel centers instead of a grid' })), flicker: optional('Share of panels put in the separate light group "flicker" (0–1, default 0)'), flickerAt: Type.Optional(Type.Array(Point, { description: 'Exact [x, z] centers of panels that belong to "flicker"' })) }, { description: 'Glowing ceiling panels, lined up with a 0.6 m ceiling grid (default size 1.2 × 0.6).' })
      ),
      props: Type.Optional(
        Type.Array(Type.Object({ path: Type.String({ description: 'Workspace .glb, front facing +z' }), on: Type.Union(PROP_SURFACES.map((s) => Type.Literal(s))), spacing: optional('Minimum metres between copies (default 4)'), height: optional('Center height on a wall (default 0.3)'), max: optional('Most copies (default 60)'), at: Type.Optional(Type.Array(Point, { description: 'Exact [x, z] places instead of scattering; on a wall or corner, the nearest free one' })) }), { description: 'Models to scatter over floors, corners, walls or ceilings, clear of lights and walls.' })
      ),
      spawn: Type.Optional(Point),
      textureSize: optional('Largest embedded texture in pixels (default 1024).'),
      seed: optional('Seed for lights and props (default 1).')
    }),
    description: () =>
      'Turn a floor plan (rooms, walls, openings, columns) or a few rules (generate) into a walkable level: level.glb (textured walls, floor, ceiling, baseboards, light panels, props) and level.json (collision boxes, spawn, light positions, rooms, free prop spots), plus a plan picture. Units are metres, y is up. Next: decal_place, light_bake, reflection_capture, walk_test.',
    when: () => true,
    async run(p, ctx, signal) {
      const res = await levelLayout(p as LevelArgs, toolkitIo(ctx, signal))
      return { text: res.text, images: res.images }
    }
  }),
  spec({
    name: 'decal_place',
    label: 'Place 3D decals',
    group: 'modeling',
    availability: 'Everywhere (signs and SVG need the desktop app)',
    parameters: Type.Object({
      path: Type.String({ description: 'Relative workspace input .glb.' }),
      outPath: Type.String({ description: 'Relative workspace output .glb.' }),
      decals: Type.Array(
        Type.Object({
          kind: Type.Union(DECAL_KINDS.map((k) => Type.Literal(k)), { description: 'stain, drip, scuff, crack, grime, mould, puddle (a wet, reflecting patch), sign (needs text) or image (needs image).' }),
          at: Type.Optional(Spot),
          surface: Type.Optional(Type.Union(DECAL_SURFACES.map((k) => Type.Literal(k)), { description: 'Where to scatter when at is not given.' })),
          count: optional('How many to scatter (1–200, default 1)'),
          size: Type.Optional(Point),
          rotation: optional('Degrees'),
          color: text('Color'),
          opacity: optional('0–1'),
          text: text('Sign text'),
          image: text('Workspace PNG, JPEG, WebP or SVG')
        }),
        { minItems: 1, maxItems: 40, description: 'Give at: [x, y, z] in metres near a surface to place one exactly; otherwise count copies are scattered over surface. size is [width, height] in metres.' }
      ),
      seed: optional('Seed (default 1).')
    }),
    description: () =>
      'Put stains, drips, scuffs, cracks, grime, mould, signs or your own images on any surface of a .glb. Each decal is cut to fit the walls, floor and ceiling it touches. Run it before light_bake so decals are lit like the surface under them.',
    when: () => true,
    async run(p, ctx, signal) {
      const res = await decalPlace({ ...p, decals: p.decals as DecalSpec[] }, toolkitIo(ctx, signal))
      return { text: res.text, images: res.images }
    }
  }),
  spec({
    name: 'light_bake',
    label: 'Bake 3D lighting',
    group: 'modeling',
    availability: 'Everywhere (offline, uses the processor)',
    parameters: Type.Object({
      path: Type.String({ description: 'Relative workspace .glb. Materials with an emissive color are the lamps (level_layout makes them; KHR_materials_emissive_strength sets brightness).' }),
      outDir: Type.String({ description: 'Relative workspace directory for scene.glb, lightmap*.hdr, direction.png, bake.json, bake.js and preview.png.' }),
      texel: optional('Metres per lightmap pixel (default 0.1). Use at most half the wall thickness. Halving it takes about four times as long.'),
      quality: Type.Optional(Type.Union(BAKE_QUALITY.map((q) => Type.Literal(q)), { description: 'draft for layout checks, normal (default) or high for the final bake.' }))
    }),
    description: () =>
      'Path-trace the light in a static .glb into lightmaps: soft shadows, light through doorways, color bouncing between surfaces. It also stores the direction light comes from, so normal maps still show. Each material extras.lightGroup gets its own lightmap that the page can dim or flicker. bake.js loads the result into Three.js (WebGLRenderer) in one call. Static parts that share a material are merged, so many props stay cheap to draw. Moving objects are not baked: keep them out of this file.',
    when: () => true,
    async run(p, ctx, signal) {
      const res = await lightBake({ ...p, quality: p.quality as BakeQuality | undefined }, toolkitIo(ctx, signal))
      return { text: res.text, images: res.images }
    }
  }),
  spec({
    name: 'reflection_capture',
    label: 'Capture 3D reflections',
    group: 'modeling',
    availability: 'Everywhere (offline, uses the processor)',
    parameters: Type.Object({
      dir: Type.String({ description: 'The outDir of an earlier light_bake. The probes are added to it.' }),
      count: optional('How many probes to spread over the open space (1–16, default 6).'),
      probes: Type.Optional(Type.Array(Spot, { maxItems: 16, description: 'Exact [x, y, z] positions instead.' })),
      size: optional('Probe height in pixels (32–512, default 128).')
    }),
    description: () =>
      'Capture what the baked scene looks like from several points, so metal, wet floors and glossy tiles reflect the actual room. Run after light_bake with the same directory; bake.js picks the nearest probe for each surface by itself.',
    when: () => true,
    async run(p, ctx, signal) {
      const res = await reflectionCapture({ ...p, probes: p.probes as [number, number, number][] | undefined }, toolkitIo(ctx, signal))
      return { text: res.text, images: res.images }
    }
  })
]
