import { createHash } from 'node:crypto'
import type { SkillInput } from '@shared/types'
import type { Kv } from '../core/db'
import type { SkillService } from './skills'
import { EVERYDAY_SKILLS } from './everyday'
import { WEBGL_ENVIRONMENTS_SKILL } from './webgl-environments'

export interface BuiltinSkill extends SkillInput {
  files?: { path: string; content: string }[]
}

export const BUILTIN_SKILLS: BuiltinSkill[] = [
  ...EVERYDAY_SKILLS,
  {
    name: 'verify-guide',
    description:
      "How to write and keep up a project's verification guide (docs/verify/README.md): how an agent launches the app, checks it is healthy, drives it as its user would, captures evidence and cleans up. Use when a project has no guide yet, when a guide is wrong or out of date, or when Spec → Ship's Build asks for one.",
    body: `# Writing a verification guide

A verification guide lets an agent that has never seen the project prove a feature works by using
it the way its user does, and leave evidence behind. It lives at \`docs/verify/README.md\`, with one
file per feature area under \`docs/verify/features/\`. Write it for a reader who opens it cold.

## 1. Find out how the project runs

Before writing anything, work out from the repo (README, package scripts, Makefile, Dockerfile, CI):
- the main surface: a UI in a browser, a desktop app, a CLI or TUI, an HTTP API, a library, a service;
- how it starts locally, and what signal says it is ready (a log line, a port answering, a file);
- how an agent can drive it: the project's own harness first (end-to-end tests, scripts), then a
  generic one: Playwright for web pages, a plain process for a CLI, HTTP requests for an API;
- what evidence can be captured: output, screenshots, response bodies, files or rows written;
- whether two copies can run side by side (ports, data folders), and how to give a run its own
  empty data folder.

If it doesn't build or start, fix that first (or report it): a guide for a broken build is useless.

## 2. Write docs/verify/README.md

Sections, in this order:
- **Launch**: the exact command, the readiness signal and how long to wait, how to start with an
  empty data folder or test account, and how to stop it.
- **Doctor**: a read-only check that the running copy is worth driving (health URL, version
  command, a page that must load).
- **Drive**: the recipe for using it as its user would, with real selectors, commands and URLs from
  the repo, not invented ones.
- **Evidence**: what to capture for a claim to count (the command and its output, a screenshot, the
  file or row written) and where to put it.
- **Cleanup**: stop only what this run started (never kill processes by name) and remove its
  scratch data, never the evidence.
- **Gotchas**: preconditions and traps found while proving it (logins, seeds, slow first start).

Then \`docs/verify/features/README.md\` listing 3 to 5 feature areas to start with, and one file
each with: Sub-features; How to get to it (as the user); Driving it; Gotchas.

## 3. Prove it

Run the guide once, end to end: launch, doctor, drive one mapped feature, capture its evidence,
clean up, and check the evidence survived cleanup. A guide that was never run is a draft, not a
deliverable. If you proved it somewhere that differs from the real setup, list what differs under
Gotchas: those parts are unverified.

## Rules

- Test through the real user path, never internal setters or test-only endpoints.
- Check side effects (files, rows, messages), not just what is shown.
- Mock only at boundaries the product already has (a payment provider's test mode, a fake mail
  server it ships with).
- Never weaken a step to make it pass: record the missing precondition under Gotchas instead.
- Show no secrets in the guide or the evidence: use the project's test accounts and write
  <REDACTED>.

## Keeping it up to date

When a feature changes how it is reached or driven, update its file in the same change. When a
step in the guide fails for reasons other than a real bug (a renamed selector, a new setup step),
fix the guide, prove that part again, and say so.
`
  },
  {
    name: '3d-modeling',
    description:
      'Make, change, check and export 3D models and parts with Cloth’s Sculta tools: props, enclosures, gears, threads (.glb, .step, .stl, .3mf, .obj, blueprints). Use when asked for a 3D object or CAD file.',
    body: `# Expert 3D Modeling & CAD Design (Sculta)

Cloth ships with a native pure-Rust WebAssembly 3D modeling engine (**Sculta**) exposed as four stateful per-chat tools:

- \`sculta_eval\` — Evaluate declarative \`Sculta-Pipe\` scripts into watertight manifold solid geometry in milliseconds. Scalars, macros, and named parts persist across turns in the chat. \`strict: true\` (default) auto-rolls back any non-manifold or invalid geometry and runs zero-token craftsmanship linting. Pass \`out: ["preview.png", "model.glb"]\` (with \`scene: true\` for multi-part assemblies) to build, render, and export in **one turn**.
- \`sculta_inspect\` — Read scene invariants without mutating state, inspect one part’s CAD features (\`part: "name"\` → planes, cylindrical bores/bosses, symmetry, wall thickness), run full craftsmanship lint + pairwise assembly contact graph (\`lint: true\` → \`Intersecting\`, \`FlushContact\`, \`NearGap\`, \`Disjoint\`), or load the core spec (\`spec: true\`) / domain specs (\`topic: "deform" | "curves" | "uv" | "normals" | "remesh" | "scene"\`).
- \`sculta_tx\` — Copy-on-write snapshot control (\`checkpoint\`, \`rollback\`, \`undo\`, \`reset\`). Only needed before exploratory edits you might discard even if valid, or \`reset\` to start a new scene.
- \`sculta_export\` — Export a single part or full multi-part assembly (\`scene: true\`) to \`.glb\` (PBR glTF), analytic B-rep \`.step\`, \`.3mf\`, \`.stl\`, \`.obj\`, dimensioned \`.svg\` blueprint, or \`.png\` studio preview (\`view: "quad" | "front" | "back" | "right" | "left" | "top" | "iso"\`). PNG renders are returned inline to vision-capable models so you can visually inspect your work.

---

## 1. The Expert 3D Design Loop

Work like a senior industrial / mechanical CAD designer—never emit raw unverified boxes:

1. **Set units, coordinates, and intent upfront.**
   - Coordinates are **Z-up**. Primitives center at \`(0, 0, 0)\` unless placed with \`at=(x,y,z)\` or \`z0=Z\` (\`z0=\` overrides Z).
   - Start mechanical, enclosure, or 3D-printable models with \`units("mm")\` so \`.step\` and \`.3mf\` export at real physical scale (\`.glb\` auto-scales to metres). Use metres (default) for furniture, architecture, or large scenes.
   - Decide **printable / functional CAD** vs. **visual / product concept** before writing geometry.
2. **Write a parametric script in 1–2 batched \`sculta_eval\` calls.**
   - Put every key dimension in top-level scalars (\`w\`, \`d\`, \`h\`, \`wall\`, \`r_fillet\`, \`clr\`) so later revisions are single-number edits.
   - Reuse repeated geometry with \`def name(p1, p2=default) = expr\` macros and list comprehensions \`[expr for i in range(n)]\`.
   - Prefix temporary cutters and intermediate builders with \`_\` (\`_cut\`, \`_body\`) so they stay local and never pollute \`scene: true\` exports.
3. **Follow clean CAD feature order.**
   - Primary silhouette → functional datums & mating surfaces → outer bevels/fillets → hollowing (\`shell\`) → bosses, ribs, slots, through-holes, threads → secondary surface detail & recessed accents → PBR materials.
   - **Always \`bevel(vertical, w)\` *before* \`shell(t)\`** on enclosures so inner and outer walls stay concentric and uniform.
4. **Verify mathematically AND visually before finishing.**
   - Check \`WT=ok NM=0\`, \`bbox\` / \`size\`, \`genus\`, \`clearance(a, b)\`, and \`section(part, z)\`.
   - For assemblies, run \`sculta_inspect({ lint: true })\` to catch unintended \`Intersecting\` collisions, floating \`Disjoint\` parts, or thin walls.
   - Render a 4-view studio preview (\`out: ["preview.png"]\` with \`view: "quad"\`, \`scene: true\` for assemblies). Inspect proportions, silhouette balance, part seating, cutouts, and material contrast—then refine at least once if anything looks clunky or misaligned.
5. **Export cleanly.**
   - **Always pass \`scene: true\`** when rendering or exporting multi-part assemblies so all named parts and materials stay intact. Never boolean-union (\`add\`) distinct parts just to preview them together.
   - Remove unwanted parts with \`del("name")\`.
   - Deliver the format matching the user’s goal: \`.glb\` (web/3D viewers), \`.step\` (CAD/Fusion/FreeCAD/SolidWorks), \`.3mf\` / \`.stl\` (3D printing), \`.svg\` (dimensioned blueprint), and \`.png\` (studio render).
   - **Interactive 3D Swatch preview:** When in a Cloth chat, you can also call \`publish_swatch({ title: "...", format: "3d", content: "<your Sculta-Pipe script>" })\` so the user gets an interactive orbit/zoom/wireframe 3D studio viewer right in the chat side panel (and via QR link on their phone) with 1-click \`.glb\` download!

---

## 2. Craftsmanship, Product Design & 3D-Print Standards

### Functional CAD & 3D Printing (DFM)
- **Wall thickness:** Keep structural FDM walls \`>= 2.0 mm\` (minimum \`1.6 mm\`); resin walls \`>= 1.2 mm\`. Verify with \`sculta_inspect({ part: "..." })\` wall thickness stats.
- **Mating clearances:** \`0.15–0.20 mm\` snug press-fit, \`0.30–0.40 mm\` standard sliding / lid clearance, \`0.50 mm\` loose / moving hinge clearance. Check with \`clearance(part_a, part_b)\`.
- **Printability:** Anchor flat base faces on the build plate (\`z0=0\`), use \`segs=64\` on measured bores/bearing seats for dimensional roundness, add chamfers/bevels to sharp stress risers and bottom edges (reduces elephant’s foot).

### Visual & Industrial Design Quality
- **Never ship bare primitives.** Break up blocky silhouettes with intentional edge bevels (\`bevel(vertical, ...)\`, \`bevel(top_rim, ...)\`), stepped flanges, recessed bays, chamfered lips, feet/pads, ribs, or fasteners.
- **Separate materials by function.** Give each physical component its own named part and realistic PBR material (sRGB \`0..1\`):
  - Brushed steel / aluminum: \`metallic=0.90, roughness=0.22–0.30\`
  - Anodized dark metal: \`color=(0.14, 0.16, 0.20), metallic=0.80, roughness=0.35\`
  - Brass / copper: \`color=(0.82, 0.66, 0.28), metallic=0.88, roughness=0.26\`
  - Matte engineering polymer / ABS: \`metallic=0.0, roughness=0.52–0.68\`
  - Rubber grip / gasket: \`color=(0.10, 0.11, 0.12), metallic=0.0, roughness=0.85\`
  - Ceramic / terracotta: \`metallic=0.0, roughness=0.35–0.70\`
  - Clear glass / lens: \`color=(0.90, 0.96, 1.0), roughness=0.05, transmission=0.85, ior=1.5\`
  - Status LED / display glow: \`emissive=(0.2, 0.85, 0.55), emissive_strength=2.0\`

### Boolean Reliability Rules
- **Oversize through-cuts:** Make cutting cylinders/boxes taller than the target solid (e.g., cut a \`4 mm\` plate with a \`10 mm\` cylinder) to avoid coplanar grazing ambiguity.
- **Overlap solid joins:** When unioning two solids with \`add()\` (e.g., bolt head + threaded shank, mug body + handle), overlap them slightly (\`0.02\`–\`0.5\` depending on units) rather than kissing at zero thickness.
- **Batch multi-hole patterns:** Pass a coordinate list to \`cut(cyl(r, h), at=[...])\` instead of chaining separate \`cut()\` operations—faster and cleaner topology.

---

## 3. Sculta-Pipe Quick Reference

- **Syntax:** \`name = expr | op | op\` (multi-line \`|\` supported).
- **Parametric tools:** Persistent scalars, macros \`def f(a, b=1) = expr\`, comprehensions \`[expr for i in range(n)]\`, mesh lists act as boolean union (\`plate | cut(_holes)\`), \`_helper = ...\` excluded from scene, \`del("name")\`.
- **Math:** \`+ - * / % sqrt sin cos tan asin acos atan atan2 abs deg rad pi floor ceil round pow rand(i, seed=0)\`. List comprehensions iterate \`for i in range(...)\`.
- **Common kwargs:** \`at=(x,y,z)\` or \`at=[(x,y,z), ...]\`, \`z0=Z\`, \`rot=(rx,ry,rz)\` (degrees).

### Primitives
- \`box(sx, sy, sz, at=, z0=)\`
- \`cyl(r, h, segs=32, axis=x|y|z, at=, z0=)\` (\`axis\` unquoted; \`segs=6\` = hex)
- \`cone(r0, r1, h)\` · \`sphere(r, segs=32, rings=)\` · \`torus(R, r, segs=32, rings=)\`
- \`pipe(ro, ri, h)\` (hollow tube, \`segs=32\`)
- \`gear(teeth, module=1.0, h=1.0, pressure_angle=20, bore=0)\` (meshing pair center distance \`m*(z1+z2)/2\`; rotate gear 2 by \`180/z2\` deg if \`z2\` is even)
- \`extrude2d([(x,y), ...], z0, z1, holes=)\`
- \`revolve([(r,z), ...], segs=32)\` (lathe profile around Z)
- \`loft([(z, [(x,y), ...]), ...], segs=24)\` (smooth multi-section loft, \`segs\` 8..128)
- \`thread(r0, r1, pitch, turns)\` (watertight helical thread)
- \`arc_tube(center=(x,y,z), rx=, rz=, start=-90, end=90, r=0.08)\` · \`tube([(x,y,z), ...], r=0.08)\`
- \`text3d("TEXT", height=0.3, depth=0.08)\`
- \`load("path.glb|obj|stl")\` (imports an existing mesh from the workspace)

### Operations & Semantic Selectors
- **Booleans:** \`add(b, at=)\` · \`cut(b, at=)\` · \`intersect(b)\`
- **Features:**
  - \`bevel(edges, w, segs=1)\` — semantic selectors: \`vertical\`, \`top_rim\`, \`bottom_rim\`, \`outer_rim\`, \`sharp\`, \`all\` (never guess raw edge indices)
  - \`shell(t, open_top=true)\`
  - \`subsurf(levels=1, crease=false)\`
  - \`extrude(faces, d)\` · \`inset(faces, amt, depth=0)\` — face selectors: \`top\`, \`bottom\`, \`sides\`, \`all\`
  - \`mirror(x|y|z)\` · \`pattern_linear(n, step=(dx,dy,dz))\` · \`pattern_radial(n, r=, axis=z)\` · \`decimate(ratio=0.5, faces=)\`
- **Transforms & Placement:** \`move(x,y,z)\` · \`rot(rx,ry,rz)\` · \`scale(sx,sy,sz)\` · \`on(base)\` (rests flush atop \`base\`) · \`align(x|y|z, min|center|max, val)\` · \`align_z0(z)\`
- **Materials & Queries:** \`mat("name", color=(r,g,b[,a]), metallic=0.0, roughness=0.5, alpha=1.0, emissive=(r,g,b), emissive_strength=1.0, transmission=0.0, ior=1.5)\` · \`section(part, z)\` · \`clearance(a, b)\`
- **Advanced Topics:** Call \`sculta_inspect({ topic: "deform" | "curves" | "uv" | "normals" | "remesh" | "scene" })\` for \`solidify\`, \`bend/twist/taper/lattice\`, \`bezier/nurbs/sweep\`, \`smooth/unwrap\`, and \`remesh/bisect\`.

---

## 4. Verified Starter Recipes

### Parametric Electronics Enclosure with Lid & Screw Bosses (mm)
\`\`\`sculta
units("mm")
w = 90
d = 60
h = 28
wall = 2.4
r = 5.0
clr = 0.3
bx = w / 2 - 7
by = d / 2 - 7
boss_h = h - wall - 3.0
_boss_pts = [(-bx, -by, 0), (-bx, by, 0), (bx, -by, 0), (bx, by, 0)]
_boss = cyl(3.8, boss_h, segs=24, z0=wall - 0.4)
_screw = cyl(1.5, boss_h + 2.0, segs=24, z0=wall + 1.0)
_usb = box(14, 12, 7.5, at=(0, -d / 2, wall + 6.5))

base = box(w, d, h, z0=0)
  | bevel(vertical, r, segs=4)
  | shell(wall, open_top=true)
  | add(_boss, at=_boss_pts)
  | cut(_screw, at=_boss_pts)
  | cut(_usb)
  | mat("matte_slate", color=(0.16, 0.18, 0.22), metallic=0.0, roughness=0.58)

_lip_w = w - 2 * (wall + clr)
_lip_d = d - 2 * (wall + clr)
_lip_r = r - wall - clr
_lip_cut = box(_lip_w - 3.6, _lip_d - 3.6, 6.0, z0=h - 4.0)
  | bevel(vertical, 1.0, segs=4)
_lip = box(_lip_w, _lip_d, 2.6, z0=h - 2.2)
  | bevel(vertical, _lip_r, segs=4)
  | cut(_lip_cut)
lid = box(w, d, 2.8, z0=h + 0.1)
  | bevel(vertical, r, segs=4)
  | bevel(top_rim, 0.8, segs=2)
  | add(_lip)
  | mat("anodized_silver", color=(0.74, 0.77, 0.81), metallic=0.85, roughness=0.28)
\`\`\`

### Meshing Spur Gears (mm)
\`\`\`sculta
units("mm")
m = 2.0
z1 = 12
z2 = 24
h = 8.0
cd = m * (z1 + z2) / 2
def ring(n, r, z=0) = [(r * cos(2 * pi * i / n), r * sin(2 * pi * i / n), z) for i in range(n)]

_hole = cyl(2.5, h + 4)
pinion = gear(z1, module=m, h=h, bore=3, z0=0)
  | mat("steel", color=(0.62, 0.68, 0.76), metallic=0.9, roughness=0.25)
wheel = gear(z2, module=m, h=h, bore=4, z0=0)
  | cut(_hole, at=ring(6, 13, h / 2))
  | rot(0, 0, 180 / z2)
  | move(cd, 0, 0)
  | mat("brass", color=(0.82, 0.66, 0.28), metallic=0.88, roughness=0.28)
\`\`\`

### Ceramic Mug (Shell + Arc Handle)
\`\`\`sculta
_body = cyl(0.5, 1.0, segs=48, z0=0) | shell(0.08, open_top=true)
_handle = arc_tube(center=(0.48, 0, 0.5), rx=0.26, rz=0.28, start=-85, end=85, r=0.065)
mug = _body | add(_handle)
  | mat("terracotta", color=(0.72, 0.36, 0.24), metallic=0.0, roughness=0.68)
\`\`\`
`
  },
  {
    name: 'threejs-environments',
    description:
      'Realistic 3D rooms, buildings and outdoor scenes in Three.js, checked from several views. Use when building or improving a walkable Three.js scene, its light or materials, or matching a reference photo.',
    body: `# Photorealistic 3D Environments in Three.js

Use this skill for real-time 3D worlds, architectural interiors, or matching a reference photograph in Three.js (workspace HTML app or \`publish_swatch\`). Combine it with Cloth's built-in 3D toolkit: \`sculta_eval\` for watertight hero props/architecture exported as \`.glb\`, \`terrain_generate\` for eroded heightmaps + Rapier colliders, \`polyhaven_search\`/\`polyhaven_download\` for CC0 HDRIs and PBR sets, \`pbr_bake\` for seamless ORM textures, \`gltf_optimize\` for fast web loads, \`audio_synth\` for offline SFX/ambience, and \`publish_swatch({ format: "3d", file })\` to preview any \`.glb\`.

---

## 1. Workflow (2–3 Holistic Passes)

1. **Solve framing & proportions before coding:** Measure camera eye height (\`~1.48–1.58 m\`), FOV (\`44–50°\`), ceiling height (\`~2.85–3.0 m\`), vanishing point, and hero landmarks from the reference. Place the floor at **\`y = 0\`** and walls/baseboards flush on \`y = 0\`.
2. **Support \`?preview=1\` + \`?view=\` presets** (\`spawn\`, \`corridor\`, \`closeup\`, \`deep\`) so \`look_at_swatch\` inspects multiple angles in one batch call:
   \`look_at_swatch({ path: "path/to/index.html", width: 1280, height: 800, views: [{ label: "spawn", query: "preview=1" }, { label: "corridor", query: "preview=1&view=corridor" }, { label: "closeup", query: "preview=1&view=closeup" }] })\`
3. **Fix all defects together in 2–3 passes** (crash/console fixes don't count). Never stop while any view shows:
   - Floating walls/baseboards, wall-corner gaps, or coplanar Z-fighting seams
   - Light leaking through walls, or rooms lit evenly with no falloff (bake the light)
   - Fixtures misaligned with ceiling grid lines or clipping through walls
   - Circular spotlight scallops on walls, or pitch-black unlit trim/baseboards/frames
   - Flat bright white ceilings in moody rooms, or thin-stripe/opaque light diffusers
   - Blurry floors, sine-wave/blocky tiling, or bright showroom ambient fill

Keep code clean and readable (~750–1,250 lines).

---

## 2. The 6 Photorealism Unlocks

### 1. True 16-Bit HDR MSAA Pipeline (Zero Banding, Real Halation)
- Always pass a **\`HalfFloatType\` MSAA render target** into \`EffectComposer\` — the default 8-bit target clamps HDR values before bloom/tonemapping and causes gradient banding:
  \`\`\`js
  const rt = new THREE.WebGLRenderTarget(innerWidth, innerHeight, { type: THREE.HalfFloatType, samples: 4 });
  const composer = new EffectComposer(renderer, rt);
  \`\`\`
- Pass chain: \`RenderPass\` → **\`GTAOPass\`** (configure ONLY via \`gtaoPass.updateGtaoMaterial({ radius: 0.52, samples: 14, distanceExponent: 1.45, thickness: 1.1 })\` and \`gtaoPass.updatePdMaterial({ radius: 4.0, rings: 2, samples: 12 })\` — \`gtaoPass.params\` does not exist in r170!) → **\`UnrealBloomPass\`** (high threshold \`1.35–1.50\`, strength \`0.28–0.35\`, radius \`0.68\` so ONLY >1.0 HDR light lenses halate) → **\`OutputPass\`** → **Camera Optics \`ShaderPass\`** (subtle barrel distortion \`0.015\`, edge CA, corner vignette, and shadow-weighted **ISO luma + faint chroma CMOS sensor grain**).
- Use \`THREE.ACESFilmicToneMapping\` (exposure \`0.76–0.88\` for moody interiors — holds rich shadow contrast better than washed-out exposure), \`PCFSoftShadowMap\`, \`pixelRatio <= 2\`, and \`anisotropy = renderer.capabilities.getMaxAnisotropy()\`.

### 2. Lighting: Bake It First, Approximate Only What Moves
- **Static interiors: bake with \`light_bake\`** (tool pipeline in section 3), or with \`createLightBake\` when the page builds the rooms itself. It path-traces the ceiling panels and every bounce on the GPU, so walls block light, doorways spill it, corners darken and floor color tints the ceiling. This is the largest single step towards a photographic look.
- **Choose one source of diffuse light per material.** On baked materials use no \`HemisphereLight\`, \`AmbientLight\` or \`SpotLight\` fill, and pass \`giStrength: 0\` to \`applyMacroRealism\` so it adds only stains and wear. Otherwise the scene is lit twice and looks flat.
- **Use the analytical GI below only** for outdoor scenes, curved or moving geometry, or more than ~200 boxes. It ignores walls, so light leaks between rooms.

**Analytical GI fallback:**
- Keep \`HemisphereLight\` (\`0.07–0.12\`) and \`AmbientLight\` (\`0.03–0.05\`) very low so corners and fog stay deep.
- **Every unbaked non-emissive \`MeshStandardMaterial\`** (walls, floor, ceiling, baseboards, doorway jambs, pilasters, T-bars, frames, vents) **MUST** receive \`applyMacroRealism\` GI — any material skipped renders pitch black.
- **Critical Three.js gotcha:** Always copy \`THREE.Color\` into \`Vector3\` with \`uGiCol[i].set(c.r, c.g, c.b)\` — **NEVER** \`.copy(c)\` (writes \`NaN\` and blacks out the scene!).
- **Eliminate wall spotlight scallops:** Bind 8–10 dynamic \`SpotLight\`s (top 2–3 casting soft \`1024×1024\` shadows) to the nearest active fixtures with a **wide Lambertian cone** (\`angle: Math.PI / 2.15\`, \`penumbra: 0.96–0.98\`, moderate intensity \`5–7\`) + **2-tap linear area GI** in the shader. Tint ceiling bounce warm from floor/wall colors.

### 3. Physical Depth: 3D Ceiling Grid, Recessed Cavities & Mitered Walls
- **Exact tile-center snapping:** When ceiling tiles repeat at \`(tileW, tileD)\` (e.g. \`1.2 m × 0.6 m\`), grid seams lie at \`(ix * tileW, iz * tileD)\` and **tile centers** lie at \`(ix * tileW + tileW / 2, iz * tileD + tileD / 2)\`. Cut recessed holes (\`Shape.holes\`) and place troffers at exact tile centers so grid lines never slice across a fixture.
- **Physical 3D T-bars + recessed troffers:** Place thin satin-matte painted metal T-bars (\`InstancedMesh\`, \`~18–20 mm\` wide, \`9 mm\` tall) \`~5 mm\` below the recessed acoustic tile plane, and recess troffer diffusers \`~3–6 cm\` up inside painted cavity walls.
- **Full-lens backlit diffusers:** Never make an \`emissiveMap\` that is black except 2 skinny lines. Illuminate the **entire frosted prismatic acrylic lens** (brightest over internal tubes, gently darker at perimeter bezels & aged tube ends). Use high HDR \`emissiveIntensity\` (\`3.2–4.2\` cool-white \`#f4f8ff\`; \`1.0–1.3\` muted pale warm-cream \`#dfd09a\` for aged fixtures — avoid garish saturated orange).
- **Zero Z-fighting:** Miter wall boxes cleanly at exact non-overlapping bounds (side walls stop at the inner face of front/back walls). Add profiled cove baseboards and sparse real-world details (HVAC grilles, recessed sprinklers, wall outlets).

### 4. Micro-Sharp PBR + World-Space Shader Imperfections
- **Never** use \`Math.sin\` waves or blocky grid hashes for broad variation — always use \`tileableFbm\` + Sobel \`heightToNormalCanvas\`.
- **Two-scale detail trick (sharp up close, zero tiling far away):**
  - Tile \`1024×1024\` PBR maps tightly for crisp foreground micro-detail (e.g. **\`0.7–0.9 m\`** repeat for commercial loop-pile carpet tufts + tweed flecks; **\`1.7–2.0 m\`** for fine vector damask wallpaper + subtle paper seams; **\`2.4 m\`** for fissured Armstrong mineral ceiling tiles with per-tile tonal variation).
  - Layer **world-space shader FBM** in \`onBeforeCompile\` for non-repeating macro stains, carpet damp patches & traffic wear, water-leak ceiling rings, lower-wall capillary dampness, **subtle low-frequency drywall plaster wave normal perturbation** (breaks flat CG walls under grazing light), and **subtle carpet grazing Fresnel sheen** (\`0.08\`).

### 5. Atmosphere & First-Person Controls
- Match \`FogExp2\` color to the deepest shadowed corridor haze (\`density ~0.03–0.04\`).
- Add \`user-select: none\` to entry UI, wrap \`requestPointerLock()\` in \`try/catch\` + \`.catch(() => {})\`, dismiss the entry card immediately on click, and always support **drag-look + WASD/Arrows + Q/E turn + Shift + subtle walking head-bob + circle-vs-AABB collision** + optional subtle spatial ambient hum & footsteps.

---

## 3. Drop-In Recipes

### Tool Pipeline for Walkable Interiors (use this first)

| Step | Tool | Result |
| --- | --- | --- |
| 1. Surfaces | \`texture_generate\` (or \`polyhaven_download\`, \`pbr_bake\`) | One directory per surface |
| 2. Building | \`level_layout\` with \`rooms\` or \`generate\`, \`textures\`, \`lights\`, \`props\` | \`level.glb\`, \`level.json\`, \`plan.png\` |
| 3. Wear and signs | \`decal_place\` | A new \`.glb\` |
| 4. Light | \`light_bake\` (\`draft\` while arranging, then \`normal\`) | \`scene.glb\`, lightmaps, \`bake.js\` |
| 5. Reflections | \`reflection_capture\` on the same directory | Probes that \`bake.js\` picks up by itself |
| 6. Check | \`look_at_swatch\` for the look, \`walk_test\` for walls, stuck spots and frame rate | Fix and repeat |

\`\`\`js
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { loadBake } from './baked/bake.js';
const level = await loadBake({ THREE, GLTFLoader, renderer, url: './baked/' });   // WebGLRenderer
scene.add(level.scene);                       // add no other lights to the baked level
level.setGroup('flicker', 0.2);               // dims the lights.flicker panels and the light they cast
const info = await (await fetch('./level/level.json')).json();
const me = { ...info.spawn }, R = 0.25;       // x, z, yaw: camera.rotation.set(pitch, me.yaw, 0) with order 'YXZ'
const free = (x, z) => !info.colliders.some((b) => b.min[1] < 1.7 && x > b.min[0] - R && x < b.max[0] + R && z > b.min[2] - R && z < b.max[2] + R);
// each frame, test each axis alone so the player slides along walls: if (free(nx, me.z)) me.x = nx; if (free(me.x, nz)) me.z = nz;
window.clothWalk = { position: () => ({ x: me.x, y: 1.6, z: me.z }), turn: (radians) => { me.yaw += radians; } };
\`\`\`

- \`walk_test({ path, level: "level/level.json", start: "#start" })\` needs \`window.clothWalk\` and movement on \`KeyW\`.
- Mouse look works in swatches: call \`canvas.requestPointerLock()\` on click, and keep drag-to-look for touch.
- Keep \`texel\` at half the wall thickness or less, or light bleeds past walls. \`setGroup\` only works for groups baked apart.
- A \`publish_swatch\` page is one file of at most 5 MB, so embed the baked files as base64, pass them as \`loadBake({ …, files: { 'bake.json': bytes, 'scene.glb': bytes, … } })\` (Uint8Array each) and lower \`textureSize\`, or leave the level in the workspace.

### Path-Traced Lightmaps (\`createLightBake\`)
Use this only when the level must be built at run time in the page; otherwise \`light_bake\` above is better: it takes any \`.glb\` and keeps normal maps visible.
Needs WebGL2 (\`WebGLRenderer\`, not \`WebGPURenderer\`) and \`EXT_color_buffer_float\`. Tested with three 0.176.

\`\`\`js
// boxes: [{ min: [x,y,z], max: [x,y,z], albedo: [r,g,b], faces? }] — walls, floor slab and ceiling slab, in metres.
//   albedo = average LINEAR color of that surface's texture. faces = visible sides only: 0 +x, 1 -x, 2 +y, 3 -y, 4 +z, 5 -z.
// lights: [{ center: [x,y,z], halfX, halfZ, color: [r,g,b] }] — panels facing down, center.y ~1 cm below the ceiling.
function createLightBake(renderer, { boxes, lights, texel = 0.1, passes = 384 }) {
  const AX = [[1, 2], [2, 0], [0, 1]], n = boxes.length, charts = [];
  boxes.forEach((b, i) => (b.faces ?? [0, 1, 2, 3, 4, 5]).forEach((f) => {
    const a = f >> 1, [u, v] = AX[a], w = Math.max(2, Math.ceil((b.max[u] - b.min[u]) / texel)), h = Math.max(2, Math.ceil((b.max[v] - b.min[v]) / texel));
    charts.push({ i, f, a, u, v, w, h });
  }));
  charts.sort((p, q) => q.h - p.h);
  const area = charts.reduce((s, c) => s + (c.w + 2) * (c.h + 2), 0), widest = Math.max(...charts.map((c) => c.w + 2));
  const W = Math.max(widest, Math.ceil(Math.sqrt(area) * 1.08));
  let px = 0, py = 0, row = 0;
  for (const c of charts) { if (px + c.w + 2 > W) { px = 0; py += row; row = 0; } c.x = px + 1; c.y = py + 1; px += c.w + 2; row = Math.max(row, c.h + 2); }
  const H = py + row;
  if (Math.max(W, H) > renderer.capabilities.maxTextureSize) throw new Error('Lightmap atlas is too large: raise texel or list only visible faces');

  const data = (arr, w, h) => { const t = new THREE.DataTexture(arr, w, h, THREE.RGBAFormat, THREE.FloatType); t.needsUpdate = true; return t; };
  const pos = new Float32Array(W * H * 4), rect = new Float32Array(n * 6 * 4), box = new Float32Array(n * 3 * 4), lamp = new Float32Array(lights.length * 2 * 4);
  boxes.forEach((b, i) => { box.set(b.min, i * 12); box.set(b.max, i * 12 + 4); box.set(b.albedo, i * 12 + 8); });
  lights.forEach((l, i) => { lamp.set([...l.center, l.halfX], i * 8); lamp.set([...l.color, l.halfZ], i * 8 + 4); });
  for (const c of charts) {
    const b = boxes[c.i]; rect.set([c.x, c.y, c.w, c.h], (c.i * 6 + c.f) * 4);
    for (let y = -1; y <= c.h; y++) for (let x = -1; x <= c.w; x++) {
      const p = [0, 0, 0], at = (k, q, m) => b.min[k] + (b.max[k] - b.min[k]) * (Math.min(m - 1, Math.max(0, q)) + 0.5) / m;
      p[c.a] = c.f & 1 ? b.min[c.a] - 0.002 : b.max[c.a] + 0.002; p[c.u] = at(c.u, x, c.w); p[c.v] = at(c.v, y, c.h);
      const inside = boxes.some((o) => p.every((q, k) => q > o.min[k] && q < o.max[k]));
      pos.set([...p, inside ? 0 : c.f + 1], ((c.y + y) * W + c.x + x) * 4);
    }
  }

  const target = (filter, type) => new THREE.WebGLRenderTarget(W, H, { type, minFilter: filter, magFilter: filter, depthBuffer: false });
  let read = target(THREE.NearestFilter, THREE.FloatType), write = target(THREE.NearestFilter, THREE.FloatType), pass = 0;
  const out = target(THREE.LinearFilter, THREE.HalfFloatType);
  const vertexShader = 'void main(){gl_Position=vec4(position.xy,0.,1.);}';
  const bakeMat = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3, depthTest: false, depthWrite: false,
    uniforms: { uPos: { value: data(pos, W, H) }, uBox: { value: data(box, 3, n) }, uRect: { value: data(rect, 6, n) }, uLamp: { value: data(lamp, 2, Math.max(1, lights.length)) }, uPrev: { value: null }, uPass: { value: 0 } },
    vertexShader: 'in vec3 position;' + vertexShader,
    fragmentShader: \`precision highp float;precision highp int;precision highp sampler2D;
uniform sampler2D uPos,uBox,uRect,uLamp,uPrev;uniform int uPass;out vec4 o;uint rs;
float R(){rs=rs*747796405u+2891336453u;uint x=((rs>>((rs>>28u)+4u))^rs)*277803737u;return float((x>>22u)^x)/4294967296.;}
vec3 B(int i,int k){return texelFetch(uBox,ivec2(k,i),0).rgb;}
bool blocked(vec3 p,vec3 d,float far){vec3 r=1./d;for(int i=0;i<\${n};i++){vec3 a=(B(i,0)-p)*r,b=(B(i,1)-p)*r,s=min(a,b),e=max(a,b);float t0=max(max(s.x,s.y),s.z),t1=min(min(e.x,e.y),e.z);if(t0<=t1&&t0>0.&&t0<far)return true;}return false;}
vec3 bounce(vec3 p,vec3 d){vec3 r=1./d;float best=1e9;int id=-1;
 for(int i=0;i<\${n};i++){vec3 a=(B(i,0)-p)*r,b=(B(i,1)-p)*r,s=min(a,b),e=max(a,b);float t0=max(max(s.x,s.y),s.z),t1=min(min(e.x,e.y),e.z);if(t0<=t1&&t0>0.&&t0<best){best=t0;id=i;}}
 if(id<0)return vec3(0);vec3 lo=B(id,0),hi=B(id,1),h=p+d*best,q=min(abs(h-lo),abs(h-hi));int a=q.x<q.y&&q.x<q.z?0:q.y<q.z?1:2;
 vec4 c=texelFetch(uRect,ivec2(a*2+(d[a]>0.?1:0),id),0);if(c.z<1.)return vec3(0);int u=(a+1)%3,v=(a+2)%3;
 vec2 f=clamp((vec2(h[u],h[v])-vec2(lo[u],lo[v]))/(vec2(hi[u],hi[v])-vec2(lo[u],lo[v])),0.,.9999);
 return B(id,2)*texelFetch(uPrev,ivec2(c.xy+f*c.zw),0).rgb;}
void main(){ivec2 px=ivec2(gl_FragCoord.xy);vec4 g=texelFetch(uPos,px,0);int f=int(g.w+.5)-1;if(f<0){o=vec4(0);return;}
 rs=uint(px.x)*1973u+uint(px.y)*9277u+uint(uPass)*26699u+7u;R();R();vec3 p=g.xyz,n=vec3(0);n[f/2]=(f&1)==1?-1.:1.;
 vec3 E=vec3(0),pickE=vec3(0),pickD=vec3(0,1,0);float sum=0.,pickW=0.,pickR=0.;
 for(int i=0;i<\${lights.length};i++){vec4 a=texelFetch(uLamp,ivec2(0,i),0),b=texelFetch(uLamp,ivec2(1,i),0);vec3 d=a.xyz+vec3((R()*2.-1.)*a.w,0,(R()*2.-1.)*b.w)-p;float r=length(d);d/=r;
  float k=max(dot(n,d),0.)*max(d.y,0.)*4.*a.w*b.w/max(r*r,.01),w=k*max(b.r,max(b.g,b.b));if(w<=0.)continue;sum+=w;if(R()*sum<w){pickE=b.rgb*k;pickD=d;pickW=w;pickR=r;}}
 if(sum>0.&&!blocked(p,pickD+1e-6,pickR-.004))E+=pickE*sum/pickW;
 vec3 t=abs(n.y)>.5?vec3(1,0,0):vec3(0,1,0),s=cross(n,t);float u=R(),a=6.2831853*R(),r=sqrt(u);E+=bounce(p,normalize(t*cos(a)*r+s*sin(a)*r+n*sqrt(1.-u))+1e-6);
 o=vec4(mix(texelFetch(uPrev,px,0).rgb,min(E,vec3(500)),2./float(uPass+2)),1);}\`
  });
  const spreadMat = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3, depthTest: false, depthWrite: false, uniforms: { uPrev: { value: null } }, vertexShader: 'in vec3 position;' + vertexShader,
    fragmentShader: \`precision highp float;precision highp sampler2D;uniform sampler2D uPrev;out vec4 o;
void main(){ivec2 p=ivec2(gl_FragCoord.xy);vec4 c=texelFetch(uPrev,p,0);if(c.a<.5){vec4 s=vec4(0);for(int y=-2;y<=2;y++)for(int x=-2;x<=2;x++){vec4 q=texelFetch(uPrev,clamp(p+ivec2(x,y),ivec2(0),textureSize(uPrev,0)-1),0);s+=q*q.a/float(1+x*x+y*y);}c=s.a>0.?s/s.a:vec4(0);}o=vec4(c.rgb,1);}\`
  });
  const cam = new THREE.Camera(), tri = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3)), bakeMat);
  tri.frustumCulled = false;
  const draw = (mat, to) => { const old = renderer.getRenderTarget(); tri.material = mat; renderer.setRenderTarget(to); renderer.render(tri, cam); renderer.setRenderTarget(old); };

  return {
    texture: out.texture, width: W, height: H,
    get progress() { return Math.min(1, pass / passes); },
    step(count = 4) {
      if (pass >= passes) return true;
      for (let k = 0; k < count && pass < passes; k++) { bakeMat.uniforms.uPrev.value = read.texture; bakeMat.uniforms.uPass.value = pass++; draw(bakeMat, write); [read, write] = [write, read]; }
      spreadMat.uniforms.uPrev.value = read.texture; draw(spreadMat, out);
      return pass >= passes;
    },
    mesh(i, material) {
      const b = boxes[i], p = [], nor = [], uv = [], uv1 = [], idx = [];
      for (const c of charts) {
        if (c.i !== i) continue;
        const base = p.length / 3, neg = c.f & 1, nn = [0, 0, 0]; nn[c.a] = neg ? -1 : 1;
        for (const [s, t] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
          const q = [0, 0, 0]; q[c.a] = neg ? b.min[c.a] : b.max[c.a]; q[c.u] = s ? b.max[c.u] : b.min[c.u]; q[c.v] = t ? b.max[c.v] : b.min[c.v];
          p.push(...q); nor.push(...nn); uv.push(c.a === 0 ? q[2] : q[0], c.a === 1 ? q[2] : q[1]); uv1.push((c.x + s * c.w) / W, (c.y + t * c.h) / H);
        }
        idx.push(...(neg ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3]).map((k) => k + base));
      }
      const g = new THREE.BufferGeometry(); g.setIndex(idx);
      for (const [name, arr, size] of [['position', p, 3], ['normal', nor, 3], ['uv', uv, 2], ['uv1', uv1, 2]]) g.setAttribute(name, new THREE.Float32BufferAttribute(arr, size));
      out.texture.channel = 1; material.lightMap = out.texture; material.lightMapIntensity = 1;
      return new THREE.Mesh(g, material);
    }
  };
}
\`\`\`

**Use it:**
\`\`\`js
const bake = createLightBake(renderer, { boxes, lights });
boxes.forEach((b, i) => scene.add(bake.mesh(i, new THREE.MeshStandardMaterial({ map: textures[i], roughness: 0.95 }))));
function frame() { requestAnimationFrame(frame); bake.step(4); composer.render(); }
\`\`\`

- **Give every mesh its own material** (\`bake.mesh\` sets \`lightMap\` on it). \`uv\` is in metres: set \`texture.repeat\` to \`1 / tileSizeInMetres\` with \`RepeatWrapping\`.
- **List only visible \`faces\`** (floor slab \`[2]\`, ceiling slab \`[3]\`). An unlisted face still blocks light but bounces none, so never omit one the camera or light can reach. Butt boxes together instead of overlapping them.
- **Draw the panels yourself** as \`MeshBasicMaterial\` planes at the same \`center\`, with a color of \`3–6\` so bloom picks them up. Light \`color\` around \`15\` suits a 0.6 × 1.2 m panel every 3 m.
- **Texel size:** \`0.1\` m for rooms, \`0.05\` for close-ups. Halving it makes about four times as many texels.
- **Show progress:** the picture is usable within a few passes and settles while it runs. Use \`bake.progress\` for a loading label. For \`?preview=1\`, call \`bake.step(16)\` per frame and set \`settleMs: 6000\` in \`look_at_swatch\`.
- **Flicker:** bake the failing panels separately and add their lightmap in the shader, or fade \`lightMapIntensity\` on the materials in that room.
- **Props that are not boxes** receive no baked light: give them one weak, shadowless light on their own, with \`applyMacroRealism\` GI.


### Seamless \`tileableFbm\` & Sobel \`heightToNormalCanvas\`
\`\`\`js
function hash2i(ix, iy, seed) {
  let n = (Math.imul(ix | 0, 374761393) + Math.imul(iy | 0, 668265263) + Math.imul(seed | 0, 1442695041)) | 0;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}
function tileableFbm(u, v, basePeriod = 8, octaves = 4, seed = 1) {
  let sum = 0, amp = 0.55, norm = 0, p = basePeriod;
  for (let o = 0; o < octaves; o++) {
    const x = u * p, y = v * p, ix = Math.floor(x), iy = Math.floor(y);
    const fx = x - ix, fy = y - iy, sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    const x0 = ((ix % p) + p) % p, x1 = (x0 + 1) % p, y0 = ((iy % p) + p) % p, y1 = (y0 + 1) % p;
    const a = hash2i(x0, y0, seed + o * 97), b = hash2i(x1, y0, seed + o * 97);
    const c = hash2i(x0, y1, seed + o * 97), d = hash2i(x1, y1, seed + o * 97);
    sum += ((a + (b - a) * sx) + ((c + (d - c) * sx) - (a + (b - a) * sx)) * sy) * amp;
    norm += amp; amp *= 0.5; p *= 2;
  }
  return sum / norm;
}
function heightToNormalCanvas(heightData, size, strength = 2.4) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const ctx = c.getContext('2d'), out = ctx.createImageData(size, size);
  const at = (x, y) => heightData[((y + size) % size) * size + ((x + size) % size)] / 255;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const dx = (at(x+1,y-1) + 2*at(x+1,y) + at(x+1,y+1) - at(x-1,y-1) - 2*at(x-1,y) - at(x-1,y+1)) * strength;
    const dy = (at(x-1,y+1) + 2*at(x,y+1) + at(x+1,y+1) - at(x-1,y-1) - 2*at(x,y-1) - at(x+1,y-1)) * strength;
    const inv = 1 / Math.hypot(dx, dy, 1), i = (y * size + x) * 4;
    out.data[i] = (-dx*inv*0.5 + 0.5)*255; out.data[i+1] = (-dy*inv*0.5 + 0.5)*255;
    out.data[i+2] = (inv*0.5 + 0.5)*255; out.data[i+3] = 255;
  }
  ctx.putImageData(out, 0, 0); return c;
}
\`\`\`

### World-Space UVs (\`createWorldUVBox\`) & Analytical GI + Micro-Detail (\`applyMacroRealism\`)
\`\`\`js
function createWorldUVBox(w, h, d, cx, cy, cz, repeat = 1.85) {
  const g = new THREE.BoxGeometry(w, h, d);
  const pos = g.attributes.position, norm = g.attributes.normal, uv = g.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i) + cx, y = pos.getY(i) + cy, z = pos.getZ(i) + cz;
    if (Math.abs(norm.getY(i)) > 0.5) uv.setXY(i, x / repeat, z / repeat);
    else if (Math.abs(norm.getX(i)) > 0.5) uv.setXY(i, z / repeat, y / repeat);
    else uv.setXY(i, x / repeat, y / repeat);
  }
  uv.needsUpdate = true; return g;
}

// Update uGiCol via uGiCol[i].set(c.r, c.g, c.b) — NEVER .copy(THREE.Color)!
function applyMacroRealism(material, giUniforms, { mode = 'wall', wallHeight = 2.86, giStrength = 0.46, giRadius = 6.5 } = {}) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uGiPos = giUniforms.uGiPos; shader.uniforms.uGiCol = giUniforms.uGiCol;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\\nvarying vec3 vWPos;\\nvarying vec3 vWNorm;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\\nvWNorm = normalize(mat3(modelMatrix) * objectNormal);');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', \`#include <common>
        varying vec3 vWPos; varying vec3 vWNorm;
        uniform vec4 uGiPos[24]; uniform vec3 uGiCol[24];
        float _h(vec2 p){ p=fract(p*vec2(127.1,311.7)); p+=dot(p,p+34.53); return fract(p.x*p.y); }
        float _n(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(_h(i),_h(i+vec2(1,0)),f.x),mix(_h(i+vec2(0,1)),_h(i+vec2(1,1)),f.x),f.y); }
        float _fbm(vec2 p){ return _n(p)*0.54+_n(p*2.07+5.7)*0.29+_n(p*4.19+11.3)*0.17; }\`)
      .replace('#include <color_fragment>', \`#include <color_fragment>
        diffuseColor.rgb *= mix(0.87, 1.05, _fbm(vWPos.xz * 0.22 + vWPos.y * 0.15));
        \${mode === 'wall' ? \`float _y = clamp(vWPos.y / \${wallHeight.toFixed(2)}, 0.0, 1.0);
        diffuseColor.rgb *= mix(0.68, 1.0, smoothstep(0.0, 0.16, _y)) * mix(1.0, 0.80, smoothstep(0.84, 1.0, _y));\` : ''}
        \${mode === 'floor' ? \`diffuseColor.rgb *= mix(0.66, 1.06, smoothstep(0.22, 0.76, _fbm(vWPos.xz * 0.28)));\` : ''}\`)
      .replace('#include <normal_fragment_maps>', \`#include <normal_fragment_maps>
        \${mode === 'wall' ? \`vec2 _wp = vec2(vWPos.x + vWPos.z, vWPos.y) * 1.15; float _h0 = _fbm(_wp);
        normal = normalize(normal + vec3(_fbm(_wp + vec2(0.08,0.0)) - _h0, _fbm(_wp + vec2(0.0,0.08)) - _h0, 0.0) * 0.11);\` : ''}\`)
      .replace('#include <lights_fragment_end>', \`#include <lights_fragment_end>
        vec3 _gi = vec3(0.0); vec3 _nn = normalize(vWNorm);
        for (int i = 0; i < 24; i++) {
          vec4 lp = uGiPos[i]; if (lp.w <= 0.001) continue;
          \${mode === 'ceiling'
            ? \`float d2 = dot(lp.xz - vWPos.xz, lp.xz - vWPos.xz);
               vec3 bt = mix(uGiCol[i], uGiCol[i] * vec3(1.07, 0.95, 0.72), 0.62);
               _gi += bt * lp.w * (0.56 / pow(1.0 + d2 / \${(giRadius * giRadius * 0.36).toFixed(2)}, 1.36) + 0.30 / (1.0 + d2 * 0.95));\`
            : \`vec3 dA = vec3(lp.x - 0.38 - vWPos.x, lp.y - vWPos.y, lp.z - vWPos.z);
               vec3 dB = vec3(lp.x + 0.38 - vWPos.x, lp.y - vWPos.y, lp.z - vWPos.z);
               float a = (0.38 + 0.62 * max(0.0, dot(_nn, normalize(dA)))) / pow(1.0 + (dot(dA,dA) + 0.5) / \${(giRadius * giRadius * 0.36).toFixed(2)}, 1.35);
               float b = (0.38 + 0.62 * max(0.0, dot(_nn, normalize(dB)))) / pow(1.0 + (dot(dB,dB) + 0.5) / \${(giRadius * giRadius * 0.36).toFixed(2)}, 1.35);
               _gi += mix(uGiCol[i], uGiCol[i] * vec3(1.06, 0.95, 0.73), 0.42) * lp.w * 0.5 * (a + b);\`}
        }
        reflectedLight.indirectDiffuse += diffuseColor.rgb * _gi * \${giStrength.toFixed(2)};\`);
  };
  material.customProgramCacheKey = () => \`macro-\${mode}-\${giStrength}-\${giRadius}\`;
  return material;
}
\`\`\`
`
  },
  {
    name: '3d-game-toolkit',
    description:
      'Playable 3D browser games and 3D portfolio sites in Three.js, with terrain, levels, physics, textures and sound. Use when making a 3D game, terrain or an interactive 3D showcase.',
    body: `# Cloth 3D Game & Portfolio Toolkit

Use this workflow to build fast, realistic or stylized **Three.js portfolio scenes and playable demo games** without requiring Blender, Python, or paid APIs.

## 1. Asset Pipeline (All Built Into Cloth)

| Need | Tool | Output / Notes |
| --- | --- | --- |
| Hard-surface / stylized props, modular architecture, LODs | \`sculta_eval\` → \`sculta_export\` | Watertight \`.glb\` + 4-view inline \`.png\` preview in ms |
| Realistic eroded terrain | \`terrain_generate\` | 16-bit \`heightmap.png\`, \`heights.f32\` (shared with Rapier!), \`normal.png\`, RGBA \`splatmap.png\`, \`terrain.json\`, relief \`preview.png\` |
| CC0 HDRI lighting, PBR materials, props | \`polyhaven_search\` → \`polyhaven_download\` | Zero-key CC0 downloads, auto-packed \`orm.png\`, cached locally for offline reuse |
| Custom seamless PBR from flat images | \`pbr_bake\` | Tileable \`albedo.png\`, Sobel \`normal.png\`, \`roughness.png\`, \`ao.png\`, \`height.png\`, \`orm.png\`, 2×2 \`preview.png\` |
| Seamless wallpaper, carpet, tile, plaster, brick, wood | \`texture_generate\` | Full PBR set with true relief, from a description or parameters |
| Rooms, corridors, whole floors | \`level_layout\` | \`level.glb\` + \`level.json\` with collision boxes, spawn, lights and prop spots |
| Stains, cracks, signs on any surface | \`decal_place\` | Cut to fit the surface; run before baking |
| Realistic light in a static scene | \`light_bake\` → \`reflection_capture\` | Lightmaps, reflection probes and \`bake.js\` for Three.js |
| Does the level work on foot? | \`walk_test\` | Walls, stuck spots, floor reached, frame times, console errors |
| Web asset inspection & compression | \`gltf_inspect\` → \`gltf_optimize\` | Reports triangles, draw calls, bounds, animations; dedups, prunes, welds, quantizes, resizes textures |
| Offline SFX, ambience & musical stems | \`audio_synth\` | 44.1 kHz 16-bit PCM \`.wav\` one-shots & seamless crossfaded loops |
| Optional AI organic models / audio | \`gen3d_from_image\`, \`gen_audio_ai\` | Uses local endpoint from Settings or free HF Spaces (TRELLIS.2, Hunyuan3D, MMAudio, ACE-Step) |
| Preview any \`.glb\` | \`publish_swatch({ format: "3d", file })\` | Interactive OrbitControls viewer with Studio/Outdoor/Dark lighting, animation player & polycount HUD |
| Visual look-dev critique | \`look_at_swatch({ path, views })\` | Captures up to 4 live WebGL/WebGPU angles + console/shader errors |

## 2. Recommended Web Game Stack (All Free / MIT)

- **Renderer:** \`three\` (\`WebGLRenderer\` + \`ACESFilmicToneMapping\` or \`WebGPURenderer\` + TSL shaders).
- **Physics:** \`@dimforge/rapier3d-compat\` — pass the exact \`heights.f32\` buffer from \`terrain_generate\` into \`RAPIER.ColliderDesc.heightfield(size - 1, size - 1, heights, { x: worldSize, y: 1, z: worldSize })\` so physics matches the displaced terrain mesh identically.
- **Draw-call budgets:** Scatter grass, rocks, trees, and debris with \`THREE.InstancedMesh\` (or \`BatchedMesh\` for shared-material variations). Target **< 100 draw calls** and **< 5 MB total initial .glb payload** per portfolio scene.
- **Runtime audio:** Load \`audio_synth\` \`.wav\` files via \`THREE.AudioLoader\` / \`PositionalAudio\`, or pair with **Tone.js** / **Strudel** for 0 KB procedural adaptive music and UI SFX.

## 3. Verification Loop

1. Run \`gltf_inspect\` on imported/generated \`.glb\` assets and \`gltf_optimize\` anything with oversized textures or redundant vertices.
2. Add \`?preview=1&view=...\` presets to the Three.js page so \`look_at_swatch\` can inspect spawn, wide terrain, close-up material, and gameplay camera angles in one batch.
3. Fix every reported WebGL/console error and tune lighting exposure, fog color, contact shadows, and scale until all views read cleanly.
`
  },
  WEBGL_ENVIRONMENTS_SKILL
]

const SEEDED_KEY = 'builtin.skillsSeeded'

const REPLACED_DESCRIPTIONS = new Set(['f775d1346cbaf6ca', 'c4f3388793fbd62d', 'dd91da79eae1930f', 'bc28adc077d64a9f', '3adc041c73a9a435', '68eac4e2b99e31d7', 'dbb954d5efb45192', 'a434fa75bafc8275'])

const wasOurs = (description: string) => REPLACED_DESCRIPTIONS.has(createHash('sha256').update(description).digest('hex').slice(0, 16))

export function isBuiltinSkill(name: string, description: string): boolean {
  const ours = BUILTIN_SKILLS.find((s) => s.name === name)
  return !!ours && (ours.description === description || wasOurs(description))
}

export async function refreshDescriptions(skills: Pick<SkillService, 'list' | 'update'>, builtins = BUILTIN_SKILLS): Promise<string[]> {
  const changed: string[] = []
  for (const s of await skills.list()) {
    const now = builtins.find((b) => b.name === s.name)?.description
    if (!now || !wasOurs(s.description)) continue
    await skills.update(s.name, { name: s.name, description: now, body: s.body, frontmatter: s.frontmatter })
    changed.push(s.name)
  }
  return changed
}

export async function seedBuiltinSkills(skills: Pick<SkillService, 'list' | 'create'> , kv: Pick<Kv, 'get' | 'set'>, builtins = BUILTIN_SKILLS): Promise<string[]> {
  const seeded = kv.get<string[]>(SEEDED_KEY, [])
  const have = new Set((await skills.list()).map((s) => s.name))
  const added: string[] = []
  for (const s of builtins) {
    if (seeded.includes(s.name) || have.has(s.name)) continue
    const { files, ...input } = s
    await skills.create(input, { files })
    added.push(s.name)
  }
  const done = builtins.map((s) => s.name).filter((n) => seeded.includes(n) || have.has(n) || added.includes(n))
  if (done.length !== seeded.length) kv.set(SEEDED_KEY, [...new Set([...seeded, ...done])])
  return added
}
