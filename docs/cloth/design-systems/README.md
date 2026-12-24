# Design systems

A design system turns a handful of choices into a full set of design tokens, written out as files that people and
coding agents use:
- choices: seed colours, fonts, shape, density, mode;
- tokens: colour scales, light and dark roles, a type scale, spacing, radius, shadows;
- files: `DESIGN.md`, `tokens.css`, a Tailwind v4 theme, `tokens.json`, component pages.

A project can follow one, and then its chats build UI with it.

## Code map

| File | Role |
|---|---|
| `src/shared/design.ts` | **Pure functions** behind the editor's live preview and the exporter: OKLCH colour maths, scales, roles, contrast, `buildDesign`, `toCss`, `toTailwind`, `toTokensJson`, `toDesignMd`, `designFiles`, component sanitising and linting, presets, palette import |
| `src/shared/guided.ts`, `kit.ts`, `shadcn.ts` | The guided editor's choices (swatches, text feels, corners); component kit pages; shadcn-compatible variables |
| `src/main/design/read-code.ts` | `readLookFromFolder`: finds the look a project's code already uses |
| `src/main/design/designs.ts` | `DesignService`: CRUD, AI generation (`generate`, `looks`), files, export, syncing into project folders |
| `src/renderer/src/pages/Design.tsx`, `pages/design/*` | Editor: Guided and Simple modes, live sample, projects sync |
| `src/renderer/src/lib/designFonts.ts` | Bundled `@fontsource` fonts for previews |

## Storage

- Table `design_systems`: id, name, description, `input` JSON (`DesignInput`), timestamps.
- `design_components` holds the system's generated components: name, description, HTML, CSS, usage notes, the prompt that made it and its edit history.
- Projects reference one through `projects.design_id`.
- Settings `defaultDesignId` is the default for new projects.

## The model (`DesignInput`)

Brand colour, optional accent, success / warning / danger, neutral family (brand-tinted, or slate, zinc, gray,
stone, sand, olive, custom), mode (`dark`, `light`, `both`), fonts (sans, heading, mono), type scale ratio, base
size, heading weight and tracking, radius, density (`compact`, `comfortable`, `spacious`), shadow style, and sample
content for the preview.

### `buildDesign(input)` → `BuiltDesign`

1. **Scales.** Each colour becomes an 11-step scale (`STEPS` 50…950) in **OKLCH** (`hexToOklch`,
   `scaleFrom`, `oklchToHex`): perceptually even lightness, chroma eased at the ends, hue kept.
2. **Neutrals** come from the chosen family's hue and chroma (`NEUTRALS`).
3. **Roles** for each mode: background, surface, text, muted, border, primary, primary-text, accent, and the
   states (`ROLE_INFO`). Picked from the scales so text pairs meet **WCAG contrast** (`contrast`).
4. **Type scale** from the ratio and base size; **spacing** from the density; radius and shadow tokens.

### Outputs (`designFiles`)

| File | Content |
|---|---|
| `DESIGN.md` | Written for people **and coding agents**: the palette and roles with usage rules, type, spacing, components, dos and don'ts |
| `tokens.css` | CSS custom properties, `:root` plus a dark or light variant (`toCss`) |
| `tailwind.css` | A Tailwind v4 `@theme` (`toTailwind`) |
| `tokens.json` | W3C-style design tokens (`toTokensJson`) |
| `components.css` | The component kit's styles, built from the kit choice (`kitCss`) |
| `components/ds-<name>.html` | A specimen page for each kit component (`KIT_NAMES`), linking `../tokens.css` and `../components.css` (`componentDocument`) |
| `shadcn/…` | shadcn/ui-compatible theme variables (`shadcnFiles`) |

Custom components are sanitised (`sanitizeComponentHtml`: no scripts or handlers; `sanitizeComponentCss`) and
linted (`componentLint` flags raw colours instead of tokens).

## Creating one

| Route | How |
|---|---|
| **Read it from my code** | `readFolder(folder)` reads style files (CSS, Tailwind and the like) for colours, fonts and corners, and shows what it found. No model is used and nothing is sent. Then the guided steps |
| **Presets** | `PRESETS`: named starting points, drawn as real pages. Finished looks on the page are only ones that pass `hasReadableText` |
| **Guided** | Pick a swatch colour, a "text feel" (font trio + weights), corners and density. `withTextFeel` etc. |
| **Simple** | Every field |
| **Describe it** | `generate({prompt, model, current})`: the model returns a `DesignDraft` (JSON parsed with `parseJsonObject`, cleaned by `sanitizeDesign`) |
| **Looks** | `looks({prompt, model, logoColor, avoid})`: several distinct options to pick from |
| **Palette import** | Paste up to 10 colours, or a Coolors URL (`parsePalette`); assign them with `applyPaletteColor` / `paletteToDesign`. `systemPalette` / `coolorsUrl` go the other way |

## Using one

- **In a project's chats:** `projects.instructions` adds "The project follows the design system below: build any
  UI with its tokens and rules" plus `DESIGN.md`. See [projects](../projects/README.md).
- **In mockups and swatches:** the project's `tokens.css` + `components.css` are injected into every board (see
  [swatches](../swatches/README.md)).
- **The Designer agent** has the design skills always on and follows the project's system (see
  [agents-and-subagents](../agents-and-subagents/README.md)).
- **Export:** `export(id, folder)` writes all files.
- **Project sync:**
  - `projectSync(designId)` lists every project with a folder, and for each file in its `design/` folder whether
    it's missing, current, outdated (Cloth wrote it and nobody touched it since) or edited by hand.
  - `projectDiff` shows the unified diff.
  - `writeProject` writes the chosen files and records what was written, so "edited by hand" can be detected
    later.

## Tests

`design`, `design-looks`, `read-code-look`, `design-projects` and `guided-design` (all `tests/<name>.test.ts`).
