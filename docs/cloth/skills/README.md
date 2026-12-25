# Skills

Skills are folders of instructions (`SKILL.md` plus optional files and scripts) that agents load on demand. They
use the same format as Claude Code and other agents' skills. Cloth stores them as plain folders, can import from
other tools, installs from the skills.sh registry, and checks them for quality and safety.

## Code map

| File | Role |
|---|---|
| `src/main/skills/skills.ts` | `SkillService`: the skills folder, `SKILL.md` parsing and serialising, CRUD, AI generation, bundled files, discovering and importing from other tools, export |
| `src/main/skills/registry.ts` | `SkillRegistry`: skills.sh search, preview, install, update, link and unlink, security audits, repo groups |
| `src/main/skills/insights.ts` | `SkillInsights`: usage stats, quality checks, safety scan, trigger checks |
| `src/main/skills/builtin.ts`, `everyday.ts` | Skills Cloth ships, with their bundled files, seeded once |
| `src/main/skills/packs.ts` | Which built-in skills belong to a group |
| `src/main/agent/tools.ts` | `skill_list`, `skill_use`, `skill_create` |
| `src/main/agent/chat-text.ts` | `/skill` invocation blocks |
| `src/main/agent/runtime.ts` | Always skills in the system prompt |
| `src/renderer/src/pages/Skills.tsx`, `pages/skills/*`, `pages/chat/slash.tsx` | Skills page; the `/` picker in the message box |

## Storage

Each skill is a folder in the skills folder, `~/.agents/skills/<name>/`. The `skills` CLI and other tools share it,
so a skill added in any of them shows up in all. `<data>/skills` from an older Cloth moves there once (see
[architecture](../architecture/README.md)). Each folder holds:
- `SKILL.md`: YAML frontmatter (`name`, `description`, others kept as they are) + Markdown body.
- Any bundled files: references, scripts, assets.
- `evals.json`, optional: kept on update.
- `.cloth-source.json`: where it came from (`SkillSource`: registry, id, hash, installedAt, url, linkedBy).

Names must match `^[a-z0-9][a-z0-9-]{0,63}$`; `slugify` makes one from any title. Small per-skill state (trigger
lists and runs, review marks, unlink flags) lives in `kv`.

## How agents use skills

| Mode (per chat, or the shared setup) | Effect |
|---|---|
| **Auto** (default) | Listed in the system prompt (`- name: description`). The agent loads one with `skill_use(name)` before a task it covers |
| **Always** | Full instructions in the system prompt (`## Skill: X (always on)`) |
| **Off** (not for built-in skills) | Not listed and can't be loaded with `skill_use`, but `/name` still invokes it |

- **`skill_use(name, file?)`** returns `instructions(skill)`: the body with `${CLAUDE_SKILL_DIR}` /
  `${SKILL_DIR}` replaced by the folder path (so Claude Code skills' scripts run), plus a line naming the bundled
  scripts and where to run them. With `file`, it returns that bundled file instead.
- **`/name` in the message box** wraps the skill's whole text in `<skill-invocation>` on the user message (see
  [chat](../chat/README.md)). The transcript shows a skill chip instead.
- **`skill_create`** lets the agent write a new skill (`createSkill` in `hub.ts`).
- Each load is logged as usage (`via`: `auto`, `slash`, `mcp`, `workflow`).

## Managing skills

| Call | Does |
|---|---|
| `create(input, {files, unique})` | Write `SKILL.md` (and files). `unique` picks a free name |
| `generate({request, model, name?})` | The model writes a skill from a description (`parseGeneratedSkill`) |
| `update(name, input)`, `remove(name)` | Edit or delete |
| `readFile` / `writeFile` | Bundled files, confined to the folder |
| `discover(extra)` | Find skills in other tools' folders: `~/.claude/skills`, `~/.agents/skills`, `~/.codex/skills`, `~/.cursor/skills`, `~/.omp/skills`, plus extra paths, marking ones already imported |
| `importFrom(path, overwrite)` | Copy a skill folder (or every skill under a folder) in |
| `exportTo(name, targetRoot)` | Copy a skill out, for example into a project's `.claude/skills` |

### Shared skill switches

`chat.setSharedSkills(names, mode)` sets Off, Auto or Always in the shared setup, which applies to every chat not
set up from an agent. The Skills page's switches use this.

## The Skills page (renderer)

`skillLibrary` (`pages/skills/shelves.ts`) sorts every skill into:
- **Groups:** two or more skills that came together, a built-in group or one GitHub repository. A card lists its skills;
  a downloaded group has one switch for all of them, and a ··· menu with Open on GitHub and Remove this group.
- **Single skills:** the rest, one card each.

Every card says where the skill came from: **Built in**, **Downloaded from** a repository (its registry source, or the
skills CLI's lock file) or **Yours**. The filter by the search box narrows to one of these. **Check for updates** asks
skills.sh about every downloaded skill when pressed, and adds an Update button to the cards that have one.

A skill opens in a drawer on the right, with Overview, SKILL.md and Files. Agent pack files are imported from Add skills,
Local folders.

## The skills.sh registry (`registry.ts`)

It uses the same public endpoints as the official `skills` CLI:

| Endpoint | Used by |
|---|---|
| `GET https://skills.sh/api/search?q=…&limit=…` | `search` |
| `GET /api/download/{owner}/{repo}/{id}` → `{files: [{path, contents}], hash}` | `preview`, `install`, `update`, `updateDiff` |
| The skill's page `/{owner}/{repo}/{id}`, or `GET /tele/audit?source=…&skills=…` | `audits` (security audits from third-party scanners) |

All requests go through `fetchWithWebCa`, which trusts the network CA from Settings.

### Install

`install(id)`:
1. Download the snapshot.
2. Name the skill from its frontmatter.
3. A reinstall goes into the same folder. A name clash with a different source gets a qualified name
   (`setQualifiedName`: `pdf` from `acme/agent-skills` becomes `agent-skills-pdf`).
4. Write the files and `.cloth-source.json`.

### Update

- `checkUpdate` compares hashes.
- `updateDiff` shows the per-file changes.
- `update` rewrites the files in place, keeping `evals.json` and the link.

### Link and unlink

`linkCandidates` / `link` attach a hand-imported skill to its registry entry. Candidates come from the official
CLI's lock file (`skillsLockFile`, `lockSources`) and by matching text (`normalise`). `unlink` detaches it.

### Groups

`groups()` lists skills that came from the same GitHub repository.

## Insights (`insights.ts`)

The Skills page shows these for each skill (`insight(name)`).

### Usage

`usage(name)`: total loads, by `via`, loads per week for 6 weeks, chats used in, last used. From `usage_events`.

### Checks

Quick local checks:
- **Description:** missing; under 40 characters; over 1,024 characters; says when to use it ("Use when …").
- **References:** referenced files that are missing.
- **`${CLAUDE_PLUGIN_ROOT}`:** only works inside Claude Code plugins.
- **Runtimes:** scripts needing runtimes that aren't installed.
- **Size:** a warning over about 6,000 tokens.
- **Overlap:** other skills whose descriptions share many words with this one.

### Safety scan

Regexes over scripts and docs, flagging lines to read:

| Kind | Looks for |
|---|---|
| `network` | `fetch(`, `requests`, `curl`, `Invoke-WebRequest`… |
| `shell` | `subprocess`, `child_process`, `eval(`… |
| `files` | `writeFile`, `rm -rf`, `Remove-Item`… |
| `injection` | "ignore previous instructions", "do not tell the user", "exfiltrat"… |

A finding is "not proof of harm: a list to read". `markReviewed` records that the person has read them.

### Trigger checks

Does the skill load for the right requests?
- `draftTriggers(name, model)` writes example prompts that should and shouldn't load it. `saveTriggers` stores
  them.
- `runTriggers(name, model)` asks the model, given **all** installed skills' descriptions, which one it would load
  first for each prompt (temperature 0). It records pass or fail per prompt (`SkillTriggerRun`). This catches
  descriptions that lose to a competing skill.

## Built-in skills

`BUILTIN_SKILLS` currently holds **`verify-guide`**, **`3d-modeling`**, **`threejs-environments`**, **`3d-webgl-environments`**, and **`3d-game-toolkit`** (combining Sculta `.glb` props, eroded terrains, Poly Haven CC0 assets, PBR baking, glTF optimization, offline WAV synthesis, Rapier heightfields, and `look_at_swatch`).

`threejs-environments` builds interiors with the toolkit (`texture_generate`, `level_layout`, `decal_place`,
`light_bake`, `reflection_capture`, `walk_test`; see [3D toolkit](../3d-toolkit/README.md)). For rooms a page makes at
run time it has `createLightBake`, a drop-in recipe that path-traces ceiling panels and their bounces on the GPU. Its analytical GI (`applyMacroRealism`) ignores walls, so it is
the fallback for outdoor, curved or moving geometry.

`3d-webgl-environments` (`src/main/skills/webgl-environments/`) builds walkable 3D worlds of any kind in raw WebGL 2 with
no engine or asset files. `SKILL.md` (`guide.md`) is a short guide: which foundation fits the place, rules that hold for
every world, and how to check the result. The agent then loads one bundled file, each a complete page whose code blocks
join, in order, into one working script:

| File | For | How the place is made |
|---|---|---|
| `grid.md` | Rooms, corridors, mazes, pools | A seeded floor plan of 30 cm cells, tuned in `LAYOUT`, with rooms dealt from `ROOMS` and materials from `LOOKS`. Light is traced at load. Live ray tracing (`LIVE`, `?rays=`) and water (`?water=`) are off until asked for |
| `dungeon.md` | Dungeons and other places with a goal | A planner that replaces the one in `grid.md`: rooms, corridors, a start, a locked goal and a key that can always be reached |
| `open-world.md` | Land under a sky, and cities | `height(x, z)` and `builds(i, j)`, drawn in tiles around the player; `WORLDS` holds meadow, desert, snow, islands and city |
| `freeform.md` | Caves, floating islands, curved shapes | `field(x, y, z)`, above zero in air, turned into triangles with baked light; `WORLDS` holds caves and islands |

`shared.md` is not shipped as a file: `index.ts` puts its parts (plumbing, sky, camera look, controls, frame loop) where a
page says `{{name}}`, so each page is complete on its own.

The everyday ones (`everyday.ts`): `code-review`, `write-tests`, `release-notes`, `summarise-documents`, `check-my-app`.

The 3D skills are the **3D and games** group (`PACK_SKILLS`).

Built-in skills are always on. `Skill.builtIn` marks them (`isBuiltinSkill`: a name Cloth ships, a description Cloth
wrote and no registry source), and `allowedSkill` lets them through whatever `skillsOff` holds, so an Off saved
earlier has no effect. Setup offers Auto and Always for them, and the Skills page has no switch or delete button for them.
Having the 3D pack off (`settings.toolPacks`) leaves the 3D skills on; an automation lists them only when `toolPacks['3d']` is true.
A built-in whose description the user rewrites is theirs, and can be turned off.

`seedBuiltinSkills` adds each built-in once and remembers it in `kv` (`builtin.skillsSeeded`), so a skill the user
deletes or edits stays that way. `refreshDescriptions` replaces only a description Cloth shipped before. `CLOTH_BUILTIN_SKILLS=off` skips seeding (tests).

## Over MCP

Cloth's own MCP server exposes skills to other agents; see [mcp](../mcp/README.md).

## Tests

`skills-library`, `library-skills`, `skill-insights`, `registry`, `builtin-skills` and `slash` (all `tests/<name>.test.ts`).
