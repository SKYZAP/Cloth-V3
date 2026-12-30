# Swatches and mockups

**Swatches** are pages a chat makes: a report, a dashboard, a diagram, a small app, or a **mockup** (a set of
screens on a canvas). They open in Cloth and, with network sharing on, on any phone or computer on the same
network, through a link nobody can guess. This is the Swatches page and the chat's Swatches side panel tab.

## Code map

| File | Role |
|---|---|
| `src/main/swatches/swatches.ts` | `SwatchService`: storage, publish, mockups, the local HTTP server, links, thumbnails and covers, rename and remove |
| `src/main/swatches/mockups.ts` | Mockup boards: validation, merging updates, the page for each board, the overview canvas page |
| `src/main/swatches/render.ts` | Render a page in a hidden sandboxed window to PNG (`renderPage`), `shrinkPng` |
| `src/shared/swatches.ts` | Types: `Swatch`, `SwatchFormat`, `SwatchLink`, `SwatchTrace`, mockup types |
| `src/main/agent/runtime.ts` | `publish_swatch`, `publish_mockup`, `look_at_mockup` tools |
| `src/main/agent/look-tools.ts` | `look_at_swatch`, `walk_test` tools |
| `src/main/swatches/walk.ts`, `workspace-page.ts` | Drives and judges a walk; serves a workspace page on a temporary local port |
| `src/renderer/src/pages/Swatches.tsx`, `pages/swatches/*`, `pages/chat/SwatchesPanel.tsx`, `lib/swatchNav.ts` | Gallery, viewer, the chat's panel |

## Storage

- Each swatch is a folder `<data>/swatches/<id>/` (`id` = `sw` + 16 hex):
  - `content.html|md|svg`, or the mockup's versions;
  - `meta.json`: title, format, session, version, bytes, and a **secret key**.
- Limits: 5 MB per swatch (`SWATCH_LIMIT`); mockups up to 24 boards (`BOARDS_MAX`) and 12 MB (`MOCKUP_BYTES`).
- Older mockup versions are pruned past a limit.

## Publishing

`publish({title, content, format?, sessionId, id?})`:
- `guessFormat` detects HTML, Markdown or SVG.
- Passing an `id` updates that swatch: the version goes up and the link stays the same.

Markdown is served as a readable page (`markdownPage`, light or dark with the viewer's device).

### Mockups

`publishMockup({title, id?, sessionId, boards, remove?})`. Each board is `{name, html, width?, height?, tweaks?,
interactive?}`.
- `mergeBoards` updates boards by name, adds new ones and removes the listed ones, so the agent can change one
  screen without resending all of them.
- `boardPage(b, design)` wraps each board with the **project's design system** CSS (tokens + components), when the
  chat's project has one (`swatches.designFor`).
- `overviewPage` is the canvas: every board, plus **Play** (click through interactive boards), **Tweaks** (live
  controls the board declares) and PNG export.

### Agent tools

These are offered when the chat has swatches available.

| Tool | Does |
|---|---|
| `publish_swatch` | Publish or update a page. The transcript shows the swatch card itself (`SwatchBlock`) instead of a tool row |
| `publish_mockup` | Publish or update a mockup's boards |
| `look_at_mockup(id, board)` | **The agent sees its own work.** `snapshot()` renders the board in a hidden sandboxed window (`renderPage`, 1440-wide desktop size, waiting for fonts, a frame and the board's start-up script), shrinks it (`shrinkPng`) and returns it as an image, so the agent can fix what looks wrong |

## Serving

The local HTTP server runs on `swatchPort` (default **7841**).
- It listens on `127.0.0.1` only, or `0.0.0.0` with **network sharing** (`swatchNetwork`).
- It restarts when either setting changes.
- **Routes:**
  - `/s/<id>/<key>`: the page;
  - `/source`: the raw content;
  - `/b/<board>`: one mockup board;
  - `/health`.
- **The key is the secret.** It's checked in constant time (`sameKey`). `newLink(id)` rotates it, which revokes
  old links.
- Every page is served with a **sandbox CSP**: an opaque origin, so it can't read Cloth's or another swatch's
  data. Markdown and SVG can't run scripts. HTML may load libraries from the web. No `frame-ancestors`, because
  the installed app's `file://` page must be able to frame swatches.
- Plus `no-store`, `nosniff` and `no-referrer`.
- With sharing turned off after start, non-local requests get 404.
- **`links(id)`** lists the URLs per interface, labelled "This computer", "Wi-Fi", "Tailscale" and so on, with a QR code
  in the UI.

## Thumbnails

- `thumbs(id)` renders each board (cached per version).
- `cover(id)` renders the gallery card image.

Rendering uses an offscreen `BrowserWindow` with the same sandboxing.

## In the UI

- **Swatches page:** what swatches are in one line, and who can open them, with **Share on my network** or
  **Stop sharing**. **Yours** lists each one with its kind, the chat it was made in and when it changed; **Pictures**
  shows covers instead, up to six in a row. A swatch opens in a viewer with link, copy, QR, new link, rename and
  delete.
- **Examples to start from:** **Make one like this** opens a new chat with the request written and not sent.
- **The chat's Swatches tab:** that chat's swatches.
- **Swatch cards in the transcript** open the viewer (`swatchNav`).

## Chat themes (related)

`src/main/agent/themes.ts › ChatThemes` keeps chat background themes in Settings (`chatTheme`, `chatThemes`,
`chatThemeStrength`).
- Built-in themes plus the user's own.
- The default is Crimson flow at 20%, and it is drawn like any other choice. Only **None** gives a plain background.
- The built-in themes are near-black, so light mode flips their brightness and keeps their hue. The user's own themes keep their exact colours.
- The `chat_theme` tool lets the agent create or switch a theme from a chat.
- A change emits `themes` so every window repaints.

- `publish_swatch({ title, content, format?, file?, id? })`: passing `format: "3d"` with `file` publishes any workspace `.glb` (up to 25 MB) directly into the cached `glb/vN.glb` slot for the interactive viewer.
- The 3D viewer (`model3dPage`) includes wireframe, auto-rotate, grid, **Studio / Outdoor / Dark** lighting presets, automatic animation clip selector + Play/Pause (`THREE.AnimationMixer`), and a triangle/mesh/dimension/clip stats badge.
- The viewer's three.js is built into Cloth (`swatches/three.ts`) and served at `/lib/three/…`, so 3D previews work without internet.

## Tests

`swatches` and `chat-themes` (both `tests/<name>.test.ts`).
