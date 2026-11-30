# Website

The public site (`website/`) is a single page published to GitHub Pages by `.github/workflows/pages.yml`
whenever `website/**` changes on master. Its centrepiece is an interactive cloth: a grey glasses cloth printed
with the Cloth logo, which drops onto a table and can be dragged and folded.

## Files

| File | Role |
|---|---|
| `website/index.html` | The whole page: markup, styles and the simulation in one module script |
| `website/icon.svg`, `website/media/` | Logo and media |
| `website/robots.txt`, `website/sitemap.xml` | Crawler hints for `https://skyzap.github.io/Cloth-V3/`. Crawlers read `robots.txt` only at a host's root, so it takes effect only if the site moves to its own domain; the sitemap works when submitted in Search Console |

## Rendering

- three.js **0.180.0** from jsDelivr through an import map (`three/webgpu`, plus `RoomEnvironment` from the
  addons).
- **WebGPU** where the browser has it; three.js falls back to WebGL 2 by itself elsewhere.
- The cloth's texture is drawn to a 1024 px canvas (`SIZE`): base grey `#8c8e93` with the logo printed on it.
- The canvas has an `aria-label` describing what it shows and how to interact.

## The cloth simulation

Position-based dynamics (Verlet integration with distance constraints), on typed arrays for speed.

| Constant | Value | Meaning |
|---|---|---|
| `N` | 44 | Particles per side (44 × 44 = 1,936) |
| `W` | 1.7 | Side length; `REST = W / (N − 1)` is the weave spacing |
| `GRAVITY` | −11 | |
| `SUBSTEPS` × `ITER` | 8 × 4 | Many short substeps with few iterations each: stiffer cloth for the same work, and nothing moves far in one step |
| `THICK` | 0.006 | How far the cloth sits above the table |
| `SELF` | `REST` | The cloth's thickness for self-collision: the closest two layers may come |
| `MAX_MOVE` | `SELF × 0.45` | The furthest a point may move in one substep |
| `SELF_FRICTION` | 0.12 | How much touching layers drag on each other |
| `FIXED` | 1/60 s | Fixed simulation step |

### Constraints

`CI`, `CJ`, `CR`, `CK` are particle pairs, rest lengths and stiffness:
- **stretch** between neighbours;
- **shear** across diagonals;
- a soft **bend** between particles two apart.

### Self-collision

The cloth must never pass through itself.
- **Spatial hash:** a hash of 8,192 cells (`cellStart`, `cellItems`, `cellOf`) finds nearby points each substep.
- **Minimum distance.** Two points may come no closer than `SELF`, the full weave spacing. Points that are close
  in the weave may come no closer than their rest distance in the flat cloth, so neighbours aren't pushed apart.
  Because `SELF` equals the weave spacing, a point of one layer can't slip through the middle of a square of
  another layer: the square's corners are closer than this.
- **Movement cap.** Each substep's movement is capped at `MAX_MOVE`, under half the thickness, so a fast fling
  can't jump a layer in one step.
- **Friction.** Touching layers share velocity (`SELF_FRICTION`), so folded cloth holds its folds instead of
  sliding apart.

This was checked with an edge-through-triangle (Möller–Trumbore) crossing count over many drags and folds. The
earlier version showed hundreds of crossings after each move; this one shows none.

### Interaction

- **Drop:** the cloth drops from above, steeply and drifting a little, tilted with a slight ripple, so it lands
  rumpled the way a dropped cloth does.
- **Grab:** a drag pulls the nearest particle toward the pointer. It follows with a 0.35 blend, and the step is
  clamped. A velocity clamp and per-substep drag (0.996) keep it stable.
- **Table:** collision with the table at `THICK`.

## Deploying

A push to master that touches `website/` runs **Website** (`pages.yml`). Pages must use "GitHub Actions" as its
source in the repository settings.
