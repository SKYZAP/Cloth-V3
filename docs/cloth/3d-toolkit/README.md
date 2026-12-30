# 3D toolkit

Cloth ships a built-in, offline-first 3D & game-asset toolkit alongside Sculta under the **3D modeling** tool group (`group: 'modeling'`). All file I/O is confined to the chat's workspace (respecting Plan mode and read-only scopes), and all outbound requests go through `fetchWithWebCa`.

## Code map

| File | Role |
| --- | --- |
| `src/main/toolkit3d/io.ts` | Shared workspace confinement, read-only guards, and byte formatting |
| `src/main/toolkit3d/png.ts` | Pure-Node PNG encoder/decoder (8-bit RGBA & 16-bit grayscale) and bilinear resizer |
| `src/main/toolkit3d/terrain.ts` | `terrain_generate`: seeded FBM/ridged terrain with hydraulic & thermal erosion |
| `src/main/toolkit3d/texture-gen.ts` | `texture_generate`: procedural tiling surfaces with their own height map, from wallpaper to metal panels, floor plate, beams and corrugated metal; `noise.ts` and `color.ts` hold the shared noise and color names |
| `src/main/toolkit3d/level-plan.ts`, `level.ts` | `level_layout`: floor plan → grid → merged walls, colliders, lights and prop spots |
| `src/main/toolkit3d/decals.ts` | `decal_place`: projects marks, signs and images onto the triangles they touch |
| `src/main/toolkit3d/bake.ts` | `light_bake`, `reflection_capture`: orchestration and output files |
| `src/main/toolkit3d/bake-scene.ts`, `bake-atlas.ts` | Reads a `.glb` into triangles, builds the BVH, unwraps `TEXCOORD_1` |
| `src/main/toolkit3d/bake-kernel.ts`, `bake-pool.ts` | The path tracer and the worker threads that run it |
| `src/main/toolkit3d/bake-runtime.ts` | The text of `bake.js`, the Three.js loader written next to every bake |
| `src/main/swatches/walk.ts`, `src/main/agent/look-tools.ts` | `walk_test` (and `look_at_swatch`) |
| `src/main/toolkit3d/pbr.ts` | `pbr_bake`: PNG, JPEG, WebP or SVG in, optional separate height image, seam blending only when needed, Sobel normals, roughness, AO, height, packed `orm.png` |
| `src/main/toolkit3d/audio.ts` | `audio_synth`: 44.1 kHz 16-bit PCM WAV SFX, seamless ambient loops, and music stems |
| `src/main/toolkit3d/polyhaven.ts` | `polyhaven_search`, `polyhaven_download`: CC0 HDRIs, PBR textures (auto ORM), `.glb` models with local cache |
| `src/main/toolkit3d/gltf.ts` | `gltf_inspect`, `gltf_optimize`: `@gltf-transform` stats, dedup, prune, weld, quantize, texture downscale |
| `src/main/toolkit3d/hf-spaces.ts` | `gen3d_from_image`, `gen_audio_ai`: Gradio HTTP/SSE client for local endpoints or free HF Spaces |
| `src/main/toolkit3d/swatch-glb.ts` | Validates workspace `.glb` files (extension, magic header, 25 MB limit) for `publish_swatch` |
| `src/main/toolkit3d/specs.ts` | `TOOLKIT3D_SPECS` and `TOOLKIT3D_WHERE` for the Sculta and asset tools; `level-specs.ts` holds the level tools and `spec-base.ts` what both share |
| `src/renderer/src/pages/settings/Toolkit3dGroup.tsx` | Optional Settings UI under **Models → 3D & audio toolkit** |

## Offline vs. online tools

- **100% offline (zero setup):** `sculta_eval`, `sculta_inspect`, `sculta_tx`, `sculta_export`, `terrain_generate`, `pbr_bake`, `audio_synth`, `gltf_inspect`, `gltf_optimize`, `texture_generate`, `level_layout`, `decal_place`, `light_bake`, `reflection_capture`.
- **CC0 web + local cache:** `polyhaven_search` and `polyhaven_download` cache catalogs (24h TTL) and downloaded assets under `<dataDir>/cache/polyhaven/`.
- **Optional generative AI bridge:** `gen3d_from_image` and `gen_audio_ai` use the local endpoint configured in Settings (`toolkit3d.local3dUrl` / `toolkit3d.localAudioUrl`) when set, or free public Hugging Face Spaces (`microsoft/TRELLIS.2`, `tencent/Hunyuan3D-2.1`, `hkchengrex/MMAudio`, `ACE-Step`). Optional `hfToken` increases ZeroGPU quota.

## Building and lighting a level

`texture_generate` → `level_layout` → `decal_place` → `light_bake` → `reflection_capture` → `walk_test`.

- **Lamps** are materials with an emissive color; `KHR_materials_emissive_strength` sets the brightness. The material's
  `extras.lightGroup` names its group. Each group (at most 5) gets its own lightmap, so a page can dim it with `setGroup`.
- **Exact places:** `level_layout` takes `lights.at`, `lights.flickerAt` and `props[].at`; without them it spaces lights
  and props itself.
- **Draw calls:** `light_bake` merges static parts that share a material, so repeated props cost one draw.
- **Single-file pages:** `loadBake({ files })` reads the baked files from memory instead of fetching them.
- **Light direction:** `direction.png` stores the average direction light arrives from. `bake.js` uses it to keep normal
  maps visible.
- **What blocks light:** every opaque triangle. Blended materials (decals) receive light but do not block it.
- **Kernel:** `bakeKernel` is sent to the workers as text (`bakeKernel.toString()`), so it must not use anything outside
  its own body. This needs no extra bundle and works from the packaged app.
- **Limits:** 400,000 triangles, a 4096 px atlas. Curved surfaces are split into charts that bend at most about 40°.
- **`walk_test`** holds W in a hidden window and reads `window.clothWalk`. Given `level.json`, it checks each position
  against the level's collision boxes, not the page's own collision code. Mouse lock is replaced, since a hidden window cannot have it.

## Settings

Stored under `Settings.toolkit3d` (`local3dUrl`, `localAudioUrl`) and `Settings.hfToken`, exposed in **Settings → Models → 3D & audio toolkit**. All default to empty.

## Try-it tools

`sculta_inspect`, `polyhaven_search`, and `gltf_inspect` are registered in `TRYABLE`.

## Tests

`toolkit3d-level`, `toolkit3d-surfaces`, `walk-test`, `toolkit3d-terrain`, `toolkit3d-pbr`, `toolkit3d-audio`, `toolkit3d-gltf`, `toolkit3d-remote`, `sculta-tools`, `swatches`, and `tools-where` (all `tests/<name>.test.ts`).
