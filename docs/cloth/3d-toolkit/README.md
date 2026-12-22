# 3D toolkit

Cloth ships a built-in, offline-first 3D & game-asset toolkit alongside Sculta under the **3D modeling** tool group (`group: 'modeling'`). All file I/O is confined to the chat's workspace (respecting Plan mode and read-only scopes), and all outbound requests go through `fetchWithWebCa`.

## Code map

| File | Role |
| --- | --- |
| `src/main/toolkit3d/io.ts` | Shared workspace confinement, read-only guards, and byte formatting |
| `src/main/toolkit3d/png.ts` | Pure-Node PNG encoder/decoder (8-bit RGBA & 16-bit grayscale) and bilinear resizer |
| `src/main/toolkit3d/terrain.ts` | `terrain_generate`: seeded FBM/ridged terrain with hydraulic & thermal erosion |
| `src/main/toolkit3d/pbr.ts` | `pbr_bake`: seamless tiling, Sobel normals, roughness, AO, height, packed `orm.png` |
| `src/main/toolkit3d/audio.ts` | `audio_synth`: 44.1 kHz 16-bit PCM WAV SFX, seamless ambient loops, and music stems |
| `src/main/toolkit3d/polyhaven.ts` | `polyhaven_search`, `polyhaven_download`: CC0 HDRIs, PBR textures (auto ORM), `.glb` models with local cache |
| `src/main/toolkit3d/gltf.ts` | `gltf_inspect`, `gltf_optimize`: `@gltf-transform` stats, dedup, prune, weld, quantize, texture downscale |
| `src/main/toolkit3d/hf-spaces.ts` | `gen3d_from_image`, `gen_audio_ai`: Gradio HTTP/SSE client for local endpoints or free HF Spaces |
| `src/main/toolkit3d/swatch-glb.ts` | Validates workspace `.glb` files (extension, magic header, 25 MB limit) for `publish_swatch` |
| `src/main/toolkit3d/specs.ts` | `TOOLKIT3D_SPECS` and `TOOLKIT3D_WHERE` (includes the 4 Sculta tools and 9 new toolkit tools) |
| `src/renderer/src/pages/settings/Toolkit3dGroup.tsx` | Optional Settings UI under **Models → 3D & audio toolkit** |

## Offline vs. online tools

- **100% offline (zero setup):** `sculta_eval`, `sculta_inspect`, `sculta_tx`, `sculta_export`, `terrain_generate`, `pbr_bake`, `audio_synth`, `gltf_inspect`, `gltf_optimize`.
- **CC0 web + local cache:** `polyhaven_search` and `polyhaven_download` cache catalogs (24h TTL) and downloaded assets under `<dataDir>/cache/polyhaven/`.
- **Optional generative AI bridge:** `gen3d_from_image` and `gen_audio_ai` use the local endpoint configured in Settings (`toolkit3d.local3dUrl` / `toolkit3d.localAudioUrl`) when set, or free public Hugging Face Spaces (`microsoft/TRELLIS.2`, `tencent/Hunyuan3D-2.1`, `hkchengrex/MMAudio`, `ACE-Step`). Optional `hfToken` increases ZeroGPU quota.

## Settings

Stored under `Settings.toolkit3d` (`local3dUrl`, `localAudioUrl`) and `Settings.hfToken`, exposed in **Settings → Models → 3D & audio toolkit**. All default to empty.

## Try-it tools

`sculta_inspect`, `polyhaven_search`, and `gltf_inspect` are registered in `TRYABLE`.

## Tests

`toolkit3d-terrain`, `toolkit3d-pbr`, `toolkit3d-audio`, `toolkit3d-gltf`, `toolkit3d-remote`, `sculta-tools`, `swatches`, and `tools-where` (all `tests/<name>.test.ts`).
