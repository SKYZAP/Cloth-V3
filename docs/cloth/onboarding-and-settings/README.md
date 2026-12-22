# Onboarding, settings, dependencies and reset

First-run setup, the Settings page and where its settings live, the Dependencies report, and resetting Cloth.

## Code map

| File | Role |
|---|---|
| `src/main/onboarding.ts` | `OnboardingService`: folder scan, language server availability, importing from other coding tools, the best-practice library |
| `src/shared/onboarding.ts` | Steps, languages and frameworks, `OnboardingState` |
| `src/main/deps.ts`, `src/shared/deps.ts` | `DependencyService`: what Cloth ships and which programs it uses from this computer |
| `src/main/core/settings.ts`, `src/shared/settings-defaults.ts` | `SettingsService` and every default |
| `src/main/core/reset.ts` | Reset: mark now, wipe on the next start |
| `src/main/splash.ts` | The startup window for slow starts |
| `src/renderer/src/pages/Settings.tsx` (+ `DependencySettings`, `PhoneSettings`, `WebSearchSettings`) | Settings page |
| `src/renderer/src/components/Onboarding*` / Dashboard card | The setup wizard and the "Finish setup" card |

## First-run setup

### Steps

`ONBOARDING_STEPS`: **welcome → model → folder → langs → deps → import → modes**. Progress is saved as
`OnboardingState {completedAt, skipped[], step, cardDismissed, bestPractices}`:
- Skipped steps and "Set up later" show on the Dashboard until done.
- The wizard reopens where it stopped.

| Step | What happens |
|---|---|
| **Model** | Add a provider (presets) and pick the default chat model. See [models-and-providers](../models-and-providers/README.md) |
| **Folder** | Pick the main working folder (`defaultWorkspace`). `scanFolder(path)` looks through it: languages by file extension, and frameworks named in project files (`package.json`, `pyproject.toml`, `go.mod`, `Cargo.toml`, …). It pre-selects the next step |
| **Languages** | Pick languages and frameworks. `languageServers(ids)` reports which servers are bundled, on PATH, installable (and their prerequisites, such as Java 21 for jdtls), or missing. See [code-intelligence](../code-intelligence/README.md) |
| **Tools check** | The dependencies report (below) |
| **Import** | Copy from other tools on this computer (`sources()`) |
| **Ways to work** | Default permission mode and how chats work (Chat, Spec → Ship, OpenSpec) |

### Importing from other tools

`sources()` finds:

| Source | What it reads |
|---|---|
| Claude Code | `~/.claude.json` MCP servers, `~/.claude/skills`, `~/.claude/agents/*.md` |
| Claude Desktop | Its config's `mcpServers` |
| Cursor | `~/.cursor/mcp.json`, `~/.cursor/skills` |
| Codex | `~/.codex/config.toml` (`mcpFromCodexToml`), `~/.codex/skills` |
| GitHub Copilot | `COPILOT_HOME` (default `~/.copilot`): `mcp-config.json` (`mcpServers`, shared by the Copilot CLI and VS Code), `skills/`, `agents/*.agent.md`. Plus VS Code's own user `mcp.json` (`servers`, JSON with comments; stable and Insiders) via `mcpFromVsCode`. A server name in both keeps the CLI's; servers needing a VS Code `${input:…}` prompt are left out |
| `~/.agents/skills`, `~/.omp/skills` | Skills |

`importItems(selection)` copies only items `sources()` found, never arbitrary paths.
- **Skills** go through `skills.importFrom`.
- **Agents** are created as saved agents.
- **MCP servers** are added switched on, with **every tool call asking first** until that's changed, and started
  at once.
- MCP environment values and headers never reach the renderer: it gets names only, and imports by name.

### The best-practice library

`bestPractices({languages, frameworks, cadence})` creates (or updates, when setup runs again):
- a **Knowledge collection** ("Best practices");
- an **automation** ("Refresh best practices") that searches the web for current guidance on those languages and
  frameworks and saves it there, on the chosen schedule. It runs once straight away.

There is only ever one of each. Setup finds the earlier ones by the ids saved in `settings.onboarding.bestPractices`,
then by name, and saves the ids itself (the setup screen reloads settings afterwards, so its next step doesn't
overwrite them). Each run of the automation **replaces** its note for a language (`save_to_knowledge` replaces a
note of the same title) instead of adding another.

## Settings

`SettingsService` reads `~/.cloth/settings.json` (preferences that differ from the defaults) and `~/.cloth/mcp.json`
(`mcpClients`), and merges them with `DEFAULT_SETTINGS` field by field. Bookkeeping (`examplesLoaded`,
`examplesHash`, `chartModelSlots`, `onboarding`) stays in `kv 'settings.state'`. Saving writes only what differs
from the defaults, so new defaults reach everyone; keys Cloth doesn't know (`$schema`, notes) stay in the file.
Hand edits apply at once. See the config folder in [architecture](../architecture/README.md). The main groups:

| Group | Keys (examples) | Spec |
|---|---|---|
| Models | `defaultModel`, `titleModel`, `embeddingModel`, `imageModel`, `aiTitles` | [models-and-providers](../models-and-providers/README.md) |
| Chat | `defaultPermissions`, `defaultWorkspace`, `autoCompact`, `codeChecks`, `languages`, `chatTheme*` | [chat](../chat/README.md), [code-intelligence](../code-intelligence/README.md) |
| Subagents and tiers | `subagents {…}`, `agentTiers` | [agents-and-subagents](../agents-and-subagents/README.md) |
| Knowledge | `chunkSize`, `chunkOverlap` | [knowledge](../knowledge/README.md) |
| Web and network | `webEngine`, `searxngUrl`, `obscuraPath`, `webResults`, `webAllowPrivate`, `webCaCertPath` | [web-search](../web-search/README.md) |
| MCP | `mcpEnabled`, `mcpPort`, `mcpClients` | [mcp](../mcp/README.md) |
| Phone | `remoteEnabled`, `remotePort`, `remoteKeepAwake` | [remote-and-mobile](../remote-and-mobile/README.md) |
| Swatches | `swatchNetwork`, `swatchPort` | [swatches](../swatches/README.md) |
| Design | `defaultDesignId` | [design-systems](../design-systems/README.md) |
| Updates | update check settings | [updates-and-releases](../updates-and-releases/README.md) |

On desktop (`SettingsDocument`) the page is one 780px column. From 1200px of page width each section's title and
description move to a column on the left that stays in view, and from 1500px a section's groups flow in two columns.
Phones list the sections and open one at a time (`SettingsSplit`).

`settings.update(patch)` saves and notifies listeners. `services.ts` restarts what depends on a changed key.

## Dependencies (Settings › Dependencies)

`DependencyService.list()` / `refresh()`:
- **Bundled** (`source: 'bundled'`): Obscura, SearXNG, OpenSpec. Versions come from the `VERSION` files the
  staging scripts write.
- **On this computer** (`source: 'system'`, each asked for its version with an 8 s timeout): git, gh (signed in?),
  Docker (running?), Node, Python, bash (Git Bash on Windows), PowerShell 7.

Each entry has:
- a status: `ok`, `warn` (there but not usable yet, such as Docker not running or `gh` signed out) or `missing`;
- what uses it, whether it's optional, and where to get it.

The result is kept until checked again.

## Reset (Settings › Reset Cloth)

`scheduleReset(dataDir, {keepModels})` writes `reset-pending.json` and restarts. At the next start, **before
anything opens the data folder**, `runPendingReset` deletes everything in it except:
- the marker and Chromium's lock files;
- optionally `models/` and `runtimes/` (local models, gigabytes).

It also empties the config folder (`~/.cloth`). The shared skills folder (`~/.agents/skills`) stays.

It reports what it couldn't remove. Then Cloth starts as new.

## Splash

`openSplash({delayMs: 1500})` shows a small window with the version and the current step ("Loading the agent and
its tools…", "Starting services…", "Starting the MCP server and the remote link…") only when startup takes longer
than the delay. It closes when the main window is ready. See [architecture](../architecture/README.md) for the
startup sequence.

## Tests

`onboarding`, `deps`, `reset`, `shell-env`, `setup-filter`, `secret-fields` and `config-folder` (settings.json, mcp.json, agent files, moving old data) (all `tests/<name>.test.ts`).
