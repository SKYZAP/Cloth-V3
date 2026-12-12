import type { SkillInput } from '@shared/types'
import type { Kv } from '../core/db'
import type { SkillService } from './skills'

/**
 * Skills Cloth ships with. Each is added to the skills folder once; one the user deletes or
 * edits stays that way (`builtin.skillsSeeded` remembers what was added).
 */
export const BUILTIN_SKILLS: SkillInput[] = [
  {
    // Adapted from pstack's create-verification-skill and maintain-verification-skill
    // (https://github.com/cursor/plugins/tree/main/pstack, MIT licence).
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
    // Built on Sculta's declarative Sculta-Pipe engine (https://github.com/wrong-nebula/sculta).
    name: '3d-modeling',
    description:
      'Expert 3D CAD, product design, and watertight polyhedral modeling using Cloth’s built-in Sculta tools (sculta_eval, sculta_inspect, sculta_tx, sculta_export). Use whenever designing, modifying, inspecting, rendering, or exporting 3D models, mechanical parts, enclosures, brackets, gears, threads, props, architectural forms, .glb, analytic B-rep .step, .3mf, .stl, .obj, 4-view .png studio previews, or dimensioned .svg blueprints.',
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
      'Photorealistic real-time 3D environments, architectural interiors, liminal spaces, and interactive worlds in Three.js (WebGL2 / WebGPU) with multi-view visual self-critique via look_at_swatch. Use whenever building walkable 3D scenes, rooms, corridors, lighting studies, procedural PBR materials, or replicating the look of a reference photograph in Three.js.',
    body: `# Photorealistic 3D Environments in Three.js

Use this skill when building real-time 3D worlds, architectural interiors, or matching the exact mood and materials of a reference image in Three.js (either as a workspace HTML app or via \`publish_swatch\`). **Never load \`3d-modeling\` (Sculta CAD) for Three.js scenes** — \`3d-modeling\` is strictly for mechanical CAD / \`.glb\` / \`.step\` parts.

---

## 1. Anti-Thrash Look-Dev Workflow (2–3 Holistic Passes, Not 50 Micro-Edits)

Never blindly nudge one constant per screenshot. Follow a disciplined film/game look-dev workflow:

1. **Solve Camera & Architecture Analytically FIRST (before writing code):**
   - Measure the reference photo's vanishing point, eye height (\`~1.42–1.62 m\`), vertical FOV (\`44–54°\`, ~35 mm lens), camera yaw/pitch, and ceiling height (\`H ~2.85–3.0 m\`).
   - Compute world \`(x, z)\` coordinates of every hero landmark (foreground framing walls, central piers, doorways, corridor width) directly from the camera projection math so framing lands ~95% accurate on **Pass 1**.
   - Identify **actual luminance levels** of ceiling, walls, floor, and shadowed corridor haze — never guess bright showroom white for a moody interior!
2. **Always support \`?preview=1\` + camera-view query presets** (e.g. \`?preview=1\`, \`?preview=1&view=corridor\`, \`?preview=1&view=closeup\`, \`?preview=1&view=deep\`) so \`look_at_swatch\` can inspect **multiple angles in a single batch call** without overfitting to the spawn camera.
3. **Inspect with multi-view \`look_at_swatch\`:**
   - Batch up to 4 viewpoints in **one** call:
     \`look_at_swatch({ path: "path/to/index.html", width: 1280, height: 853, views: [{ label: "spawn", query: "preview=1" }, { label: "corridor", query: "preview=1&view=corridor" }, { label: "deep", query: "preview=1&view=deep" }] })\`
   - Fix **every** browser console / WebGL shader error reported.
4. **Defect-Gated Holistic Pass Discipline:** Group ALL exposure, material, geometry, and lighting fixes into **2–3 comprehensive refinement passes** (crash/black-screen fixes do NOT count toward visual passes). **Never finish while any \`look_at_swatch\` view still shows any of these defects:**
   - Wrong layout/camera angle compared to the user's reference image (if a reference image is missing when the user says "attached", ask or verify before guessing)
   - Pitch-black doorway lintels, pilaster caps, baseboards, or troffer frames (caused by forgetting to apply GI to trim materials!)
   - Jagged z-fighting triangles at doorway corners, baseboards, or ceiling bezels
   - Sine-wave / checkerboard / blocky repeating carpet or wall tiling
   - Flat bright plastic-white ceiling in a moody interior, or opaque diffuser boxes hiding the glowing tubes
   Keep code clean, readable, and modular (~800–1,400 lines — never minify into unreadable one-liners and never run \`prettier\` mid-edit loop).

---

## 2. The 7-Point Photorealism Checklist

### 1. Renderer & Photographic Post-Processing
- Use **\`THREE.WebGLRenderer\`** + **\`EffectComposer\`**: \`RenderPass\` → **\`GTAOPass\`** (configure via \`gtaoPass.updateGtaoMaterial({ radius: 0.46, samples: 12, distanceExponent: 1.6, thickness: 0.9 })\` and \`gtaoPass.updatePdMaterial({ radius: 4.0, rings: 2, samples: 12 })\` — **NEVER** write \`gtaoPass.params\`, which does not exist in Three.js r170!) → **\`UnrealBloomPass\`** (high threshold \`1.08–1.25\`, strength \`0.22–0.32\`, radius \`0.68\` so ONLY glowing light fixtures softly halate — never walls or ceiling tiles!) → **\`OutputPass\`** → subtle **Camera Optics \`ShaderPass\`** (\`1.1%\` 35 mm barrel distortion, edge-only chromatic aberration, corner vignetting, and shadow-weighted animated sensor grain).
- Use \`THREE.ACESFilmicToneMapping\` (tune exposure \`0.75–0.92\` for moody interiors), \`THREE.PCFSoftShadowMap\`, and \`texture.anisotropy = renderer.capabilities.getMaxAnisotropy()\` (\`16\`).

### 2. Zero Fake Static Emissives — Use Analytical Multi-Fixture GI + Dynamic Light Pool
- **BANNED ANTI-PATTERN:** Never put flat \`emissive\` on ceiling tiles or clone hardcoded per-wall emissive materials for the spawn angle! Flat emissive makes ceilings look self-glowing in dark rooms and creates abrupt fake lighting seams the moment the player walks around.
- **CRITICAL MATERIAL RULE:** When \`HemisphereLight\` / \`AmbientLight\` is low (\`0.06–0.16\`), **EVERY non-emissive \`MeshStandardMaterial\`** in the scene (walls, carpet, ceiling, baseboards, doorway lintels, pilaster trim, troffer bezels, HVAC vents) **MUST** receive \`applyMacroRealism\` / GI! Any standard material left without GI will render **solid pitch black** on undersides and trims.
- **CRITICAL THREE.JS GOTCHA:** When updating \`uGiCol\` (\`THREE.Vector3[]\`) from a \`THREE.Color\`, ALWAYS write \`giCol[i].set(c.r, c.g, c.b)\` — **NEVER** \`giCol[i].copy(c)\` (because \`THREE.Color\` has \`r/g/b\`, not \`x/y/z\`, so \`.copy()\` silently writes \`NaN\` and turns the entire scene pitch black!).
- **Walkable Real-Time GI Pattern:**
  1. Populate **every** walkable room/procedural cell with consistent ceiling fixtures (mix cool daylight \`~5200K\`, aged warm \`~3100K\`, occasional dim/flickering or dead fixtures).
  2. Maintain a dynamic pool of **8–10 real \`SpotLight\`s** (top 2 shadow-casting) bound smoothly to the nearest active fixtures around the player every frame.
  3. Inject an **analytical indirect GI bounce pass** via \`material.onBeforeCompile\` passing a \`vec4 uGiPos[24]\` + \`vec3 uGiCol[24]\` uniform array of the nearest 24 active fixtures:
     - **Ceiling tiles** receive tight physical bounce light right around active troffers (keep ceiling albedo dusty mid-grey-beige \`rgb(155–175)\`, never sterile \`210+\` white!) and drop into true dark moody shadow in unlit corners and dark rooms.
     - **Walls & carpet** receive smooth soft multi-fixture light pools + vertical wall-to-floor and wall-to-ceiling crevice AO everywhere you walk.

### 3. Zero-Moiré Drop Ceilings & Grid-Snapped Recessed Troffers
- **BANNED ANTI-PATTERN:** Never build thin black/dark 3D ceiling runner boxes across large halls — at grazing distances they cause severe checkerboard moiré and wall-top notches!
- Instead, render acoustic mineral-fiber tiles AND their matte painted off-white T-bar metal grid + narrow 3 mm recessed bevel shadow inside a **mipmapped \`1024×1024\` PBR texture (\`anisotropy: 16\`) + Sobel normal + roughness map**.
- Keep macro ceiling water stains **world-space in the shader** (never bake a circular stain into a tiled canvas texture, or it visibly repeats every 2 tiles!).
- Snap every recessed troffer strictly onto the ceiling tile grid, with thin bright-matte trim (no thick dark border outline) and a procedural **twin-tube prismatic diffuser texture** (\`emissiveMap\`).

### 4. World-Space Uniform UVs & Zero-Z-Fighting Trim
- Never stretch shared \`BoxGeometry\` via \`mesh.scale\` — write \`createWorldBox(w, h, d, tileX, tileY)\` with UVs in real physical metres on every face.
- **Mitered offset baseboards:** Offset continuous \`0.10–0.12 m\` vinyl cove baseboards \`+0.006–0.008 m\` proud of walls with clean non-overlapping corner lengths (zero z-fighting stripes!).
- **Strict height clamping:** Clamp every wall, column, doorway lintel, and pilaster to \`y <= H\` so nothing ever pokes through the ceiling; embed pilasters \`0.05–0.10 m\` into their backing wall so zero 1 px light slivers appear.

### 5. Close-Up Proof PBR Maps & Sparse Real-World Infrastructure
- **BANNED TEXTURE ANTI-PATTERNS:**
  - **NEVER** use \`Math.sin(x * 0.012)\` / \`Math.cos(y * 0.013)\` or \`hash2(Math.floor(x / 32), ...)\` for carpet or wall broad variation — they create obvious wavy checkerboard or blocky square grid artifacts! Always use smooth **\`tileableFbm\`** (bilinear-interpolated tileable value noise) + world-space repeat sizes \`>= 2.2–2.6 m\` on floors.
  - **NEVER** fake repeating wallpaper motifs with faint sine waves (\`medallion * 3\`) — draw crisp repeating geometric/damask motifs directly onto the 2D Canvas using \`ctx.beginPath()\` / \`quadraticCurveTo()\` at readable \`0.35–0.48\` contrast!
  - **NEVER** place opaque diffuser boxes *below* glowing tube boxes or let troffers clip into pilasters — render the glowing twin-tube prismatic diffuser on the bottom face via an \`emissiveMap\` canvas texture.
- Generate \`1024×1024\` albedo + Sobel \`normalMap\` + \`roughnessMap\` for hero surfaces:
  - **Walls:** Micro paper/plaster grain + subtle drywall waviness normal + crisp vector wallpaper motif + subtle vertical strip seams every \`0.53 m\` + lower-wall capillary damp gradient.
  - **Floors/Carpet:** Multi-scale \`tileableFbm\` + high-frequency loop-pile yarn flecks (physical repeat \`~2.4 m\`) + world-space FBM traffic wear + slightly lower roughness (\`0.72–0.80\`) on damp patches to catch grazing sheen.
  - **Ceiling tiles:** Matte dusty off-white (\`rgb(160–170)\`) + dense dark mineral-fiber pinholes & wormhole fissures + recessed matte T-bar bevels.
- Keep liminal interiors empty of furniture, yet add **ultra-sparse building infrastructure** (yellowed duplex wall electrical outlets near baseboards, occasional white louvered HVAC ceiling return grilles, tiny recessed chrome ceiling sprinkler heads) to sell physical reality up close.

### 6. Atmosphere, Fog & Camera Calibration
- Sample \`FogExp2\` color from the **deep shadowed corridor haze** (dark desaturated olive/charcoal, never bright khaki).
- Keep \`HemisphereLight\` / \`AmbientLight\` very low (\`0.06–0.16\`) so shadows and architectural corners retain depth.

### 7. Graceful First-Person Controls & Pointer-Lock Fallback
- Add \`user-select: none\` to entry overlays.
- Always wrap \`requestPointerLock()\` in \`try/catch\` AND handle rejected promises (\`.catch(() => {})\`), call \`canvas.focus({ preventScroll: true })\`, and dismiss \`#entry-screen\` immediately on click — falling back seamlessly to **click-and-drag mouse look + Left/Right arrow (or Q/E) yaw turning** alongside \`WASD\` + \`Shift\` and smooth circle-vs-AABB sliding collision.

---

## 3. Production Helper Recipes

### Fast Seamless Tileable Value Noise & FBM (Use Instead of \`Math.sin\` Waves!)
\`\`\`js
function hash2i(ix, iy, seed) {
  let n = (ix * 374761393 + iy * 668265263 + seed * 1442695041) | 0;
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}
function tileableNoise(u, v, period, seed) {
  const x = u * period, y = v * period, ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy, sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const x0 = ((ix % period) + period) % period, x1 = (x0 + 1) % period;
  const y0 = ((iy % period) + period) % period, y1 = (y0 + 1) % period;
  const a = hash2i(x0, y0, seed), b = hash2i(x1, y0, seed), c = hash2i(x0, y1, seed), d = hash2i(x1, y1, seed);
  return (a + (b - a) * sx) + ((c + (d - c) * sx) - (a + (b - a) * sx)) * sy;
}
function tileableFbm(u, v, basePeriod, octaves, seed) {
  let sum = 0, amp = 0.5, norm = 0, p = basePeriod;
  for (let o = 0; o < octaves; o++) { sum += tileableNoise(u, v, p, seed + o * 97) * amp; norm += amp; amp *= 0.5; p *= 2; }
  return sum / norm;
}
\`\`\`

### Heightfield → Tangent-Space Normal Map (Sobel Filter)
\`\`\`js
function heightToNormalCanvas(heightData, size, strength = 2.4) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  const out = ctx.createImageData(size, size);
  const at = (x, y) => heightData[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const tl = at(x - 1, y - 1), t = at(x, y - 1), tr = at(x + 1, y - 1);
      const l  = at(x - 1, y),                        r  = at(x + 1, y);
      const bl = at(x - 1, y + 1), b = at(x, y + 1), br = at(x + 1, y + 1);
      const dx = (tr + 2 * r + br - tl - 2 * l - bl) * strength;
      const dy = (bl + 2 * b + br - tl - 2 * t - tr) * strength;
      const dz = 1.0;
      const inv = 1 / Math.hypot(dx, dy, dz);
      const i = (y * size + x) * 4;
      out.data[i]     = (-dx * inv * 0.5 + 0.5) * 255;
      out.data[i + 1] = (-dy * inv * 0.5 + 0.5) * 255;
      out.data[i + 2] = ( dz * inv * 0.5 + 0.5) * 255;
      out.data[i + 3] = 255;
    }
  }
  ctx.putImageData(out, 0, 0);
  return c;
}
\`\`\`

### Physical World-Space UVs for Any Wall Segment (Zero Stretching)
\`\`\`js
function createWorldUVBox(w, h, d, tileW = 1.0, tileH = 1.0) {
  const g = new THREE.BoxGeometry(w, h, d);
  const pos = g.attributes.position;
  const norm = g.attributes.normal;
  const uv = g.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    const nx = Math.abs(norm.getX(i)), ny = Math.abs(norm.getY(i));
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    if (ny > 0.5) uv.setXY(i, (x + w / 2) / tileW, (z + d / 2) / tileW);
    else if (nx > 0.5) uv.setXY(i, (z + d / 2) / tileW, (y + h / 2) / tileH);
    else uv.setXY(i, (x + w / 2) / tileW, (y + h / 2) / tileH);
  }
  uv.needsUpdate = true;
  return g;
}
\`\`\`

### Analytical Multi-Fixture GI Bounce & World-Space Macro Realism (\`onBeforeCompile\`)
\`\`\`js
// Maintain shared uniforms updated per frame with the nearest 24 active light fixtures:
// giUniforms = { uGiPos: { value: Array.from({length: 24}, () => new THREE.Vector4()) }, uGiCol: { value: Array.from({length: 24}, () => new THREE.Vector3()) } }
// IMPORTANT: Always update uGiCol via .set(color.r, color.g, color.b) — NEVER .copy(THREE.Color) (writes NaN!).
function applyMacroRealism(material, giUniforms, { mode = 'wall', wallHeight = 2.86, stainStrength = 0.14, giStrength = 0.36, giRadius = 5.0 } = {}) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uGiPos = giUniforms.uGiPos;
    shader.uniforms.uGiCol = giUniforms.uGiCol;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\\nvarying vec3 vWPos;\\nvarying vec3 vWNorm;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\\nvWNorm = normalize(mat3(modelMatrix) * objectNormal);');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', \`#include <common>
        varying vec3 vWPos; varying vec3 vWNorm;
        uniform vec4 uGiPos[24]; uniform vec3 uGiCol[24];
        float _h(vec2 p){ p=fract(p*vec2(127.1,311.7)); p+=dot(p,p+34.53); return fract(p.x*p.y); }
        float _n(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(_h(i),_h(i+vec2(1,0)),f.x),mix(_h(i+vec2(0,1)),_h(i+vec2(1,1)),f.x),f.y); }
        float _fbm(vec2 p){ return _n(p)*0.55+_n(p*2.1+5.7)*0.30+_n(p*4.3+11.3)*0.15; }\`)
      .replace('#include <color_fragment>', \`#include <color_fragment>
        float _m = _fbm(vWPos.xz * 0.23 + vWPos.y * 0.14);
        diffuseColor.rgb *= mix(1.0 - \${stainStrength.toFixed(2)}, 1.0 + \${(stainStrength * 0.42).toFixed(2)}, _m);
        \${mode === 'wall' ? \`float _y = clamp(vWPos.y / \${wallHeight.toFixed(2)}, 0.0, 1.0);
        diffuseColor.rgb *= mix(0.76, 1.0, smoothstep(0.0, 0.13, _y)) * mix(0.84, 1.0, smoothstep(0.0, 0.09, 1.0 - _y));\` : ''}\`)
      .replace('#include <lights_fragment_end>', \`#include <lights_fragment_end>
        vec3 _gi = vec3(0.0); vec3 _nn = normalize(vWNorm);
        for (int i = 0; i < 24; i++) {
          vec4 lp = uGiPos[i]; if (lp.w <= 0.001) continue;
          vec2 dXZ = lp.xz - vWPos.xz; float d2XZ = dot(dXZ, dXZ);
          \${mode === 'ceiling'
            ? \`_gi += uGiCol[i] * (lp.w / pow(1.0 + d2XZ / \${(giRadius * giRadius * 0.24).toFixed(2)}, 1.45) * 0.62 + lp.w * 0.55 / (1.0 + d2XZ / 1.55));\`
            : \`vec3 toL = vec3(lp.x - vWPos.x, (lp.y - 0.5) - vWPos.y, lp.z - vWPos.z);
              float d2 = dot(toL, toL) + 0.5; float ndl = max(0.0, dot(_nn, toL * inversesqrt(d2)));
              _gi += uGiCol[i] * (lp.w * (ndl * 0.65 + 0.35) / pow(1.0 + d2 / \${(giRadius * giRadius * 0.36).toFixed(2)}, 1.35));\`}
        }
        reflectedLight.indirectDiffuse += diffuseColor.rgb * _gi * \${giStrength.toFixed(2)};\`);
  };
}
\`\`\`
`
  }
]

const SEEDED_KEY = 'builtin.skillsSeeded'

/** Adds the built-in skills that are missing and were never added before. Returns their names. */
export async function seedBuiltinSkills(skills: Pick<SkillService, 'list' | 'create'>, kv: Pick<Kv, 'get' | 'set'>, builtins = BUILTIN_SKILLS): Promise<string[]> {
  const seeded = kv.get<string[]>(SEEDED_KEY, [])
  const have = new Set((await skills.list()).map((s) => s.name))
  const added: string[] = []
  for (const s of builtins) {
    if (seeded.includes(s.name) || have.has(s.name)) continue
    await skills.create(s)
    added.push(s.name)
  }
  const done = builtins.map((s) => s.name).filter((n) => seeded.includes(n) || have.has(n) || added.includes(n))
  if (done.length !== seeded.length) kv.set(SEEDED_KEY, [...new Set([...seeded, ...done])])
  return added
}
