# Onboarding, settings, dependencies and reset

First-run setup, the Settings window and where its settings live, the Dependencies report, and resetting Cloth.

## Code map

| File | Role |
|---|---|
| `src/main/onboarding.ts` | `OnboardingService`: folder scan, language server availability, importing from other coding tools, the best-practice library |
| `src/shared/onboarding.ts` | Steps, languages and frameworks, `OnboardingState` |
| `src/main/deps.ts`, `src/shared/deps.ts` | `DependencyService`: what Cloth ships and which programs it uses from this computer |
| `src/main/core/settings.ts`, `src/shared/settings-defaults.ts` | `SettingsService` and every default |
| `src/main/core/reset.ts` | Reset: mark now, wipe on the next start |
| `src/main/splash.ts` | The startup window for slow starts |
| `src/renderer/src/pages/Settings.tsx`, `pages/settings/` | The Settings window (a page on phones), and one component for each setting |
| `src/renderer/src/lib/settings-rows.ts`, `settings-changes.ts`, `settings-place.ts` | The list of settings with their groups and search words, which settings differ from the defaults, and opening a setting from anywhere |
| `src/main/appearance.ts`, `src/shared/theme.ts`, `src/shared/text-size.ts` | Theme and text size on the window itself |
| `src/main/core/backup.ts`, `backup-file.ts`, `backup-secrets.ts`, `restore-swap.ts` | Backup, restore and moving to a new computer |
| `src/main/core/sent-log.ts` | What Cloth sent out, and asking first |
| `src/renderer/src/components/Onboarding.tsx`, `SetupPage.tsx`, `SetupModel.tsx` | First setup: where Cloth runs, then the model |
| `src/renderer/src/components/SetupLater.tsx`, `SetupExtras.tsx`, `setupAsk.ts` | What setup leaves for later, asked for when it's needed |

## First-run setup

### Steps

Three steps, on every computer: **Where Cloth runs → Your model → First chat** (`ONBOARDING_STEPS`: welcome, model,
modes). Progress is saved as `OnboardingState {completedAt, skipped[], step, where, asked[], cardDismissed,
bestPractices}`. Someone who finished setup, in this or an older version, never sees it open by itself again.
`setupStep` decides which step opens; a setup left half way by an older version starts at the first step.

| Step | What happens |
|---|---|
| **Where Cloth runs** | This computer (first) or an account, with plain trade-offs. Says whether a model fits this computer, and shows a Lemonade Server found here |
| **Your model**, this computer | The best model that fits the memory (`localPlan`); one that is too big is never offered. The button shows the download size, and nothing downloads without it. After the download the **agent check** runs: real file tasks with tools in a throwaway folder. A model that fails can still be used, and the page says what failed. If nothing fits, setup says so and offers an account |
| **Your model**, an account | A provider preset and its API key, then the model. The agent check is optional |
| **First chat** | Saves the default model, marks setup finished and opens a new chat |

"Set up later" and the X ask first, then save the place. Setup carries on there from a new chat or Settings.

### Asked for later

`SETUP_EXTRAS` are single dialogs, opened with `openOnboarding(<id>)`:

| Id | What it does | When Cloth asks by itself |
|---|---|---|
| `folder` | Pick the main working folder (`defaultWorkspace`) | Never; a chat asks for its own folder |
| `langs` | Pick languages and frameworks. `scanFolder(path)` finds them by file extension and project files. See [code-intelligence](../code-intelligence/README.md) | Once, when a chat works in a folder with code and no language is on |
| `deps` | The dependencies report (below) | Never |
| `import` | Copy from other tools on this computer (`sources()`) | Once, on a page for skills, agents or connected apps, when there is something to copy |

`mayAsk` allows a question only for people who finished the new setup, and `asked` makes it once each.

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
| Code editors | no setting: `remote.connectEditor` pairs VS Code, `remote.copyToEditor` copies settings to it | [vscode](../vscode/README.md) |
| Subagents and tiers | `subagents {…}`, `agentTiers` | [agents-and-subagents](../agents-and-subagents/README.md) |
| Knowledge | `chunkSize`, `chunkOverlap` | [knowledge](../knowledge/README.md) |
| Web and network | `webEngine`, `searxngUrl`, `obscuraPath`, `webResults`, `webAllowPrivate`, `webCaCertPath` | [web-search](../web-search/README.md) |
| MCP | `mcpEnabled`, `mcpPort`, `mcpClients` | [mcp](../mcp/README.md) |
| Phone | `remoteEnabled`, `remotePort`, `remoteKeepAwake` | [remote-and-mobile](../remote-and-mobile/README.md) |
| Swatches | `swatchNetwork`, `swatchPort` | [swatches](../swatches/README.md) |
| Design | `defaultDesignId` | [design-systems](../design-systems/README.md) |
| Updates | update check settings | [updates-and-releases](../updates-and-releases/README.md) |

### The window

On a computer Settings is a window over the page you were on (`SettingsWindow`, `useApp.settingsOpen`): `setPage('settings')`
opens it, and going to any page, Quick jump or setup closes it. Phones show the same panel as a page (`SettingsPage`).
Below 700px the menu becomes a row across the top.

- **Groups:** organized into three sections in the sidebar — **Core** (General, Chats, Models and spending, Helper agents),
  **Workspace & tools** (Code, Web and network, MCP, Phone), and **System** (Privacy, Programs Cloth uses, Data and updates).
  Multi-topic tabs show section headers, and every setting is visible by default.
- **The list** is `SETTINGS_ROWS`: name, hint, section, search words, group, and whether it needs the computer (`desktopOnly`) or
  another setting (`when`). `Settings.tsx` maps each id to its component, so a setting without one doesn't compile.
- **Pages inside** (`SETTINGS_VIEWS`): anything bigger than one control, such as Archived chats, Reasoning levels, the
  list of what was sent, Pair a phone, Languages, MCP server/add/`mcp.json`/connect/app/exposed tools/activity/review/make a tool/tool editor, and Restore. They replace the list, with Back and a parent-tab breadcrumb.
  Nothing opens a second window except a question before something is deleted. Leaving Pair or Restore cancels the code or
  closes the backup. Pressing Esc steps back out of a sub-view or the Changed settings filter before closing Settings.
- **Find a setting** (Cmd/Ctrl F) shows the single settings that match, and Quick jump lists the same ones. Rows that are
  unavailable on this computer right now (such as Open at login or Go back to before the restore) are filtered out of search.
- **Saved** shows for two seconds after a change. **N changed** shows only the settings that differ from the defaults
  (including phone, web engine and container choices), each with an arrow that puts it back, and **Reset all** asks before reverting them.
  Models, instructions, reasoning levels and connections aren't counted.
- **Inputs** normalize formatting (such as `$` and commas in money or number fields), show inline messages instead of
  silently clearing invalid values, and flush pending edits when leaving. Secret fields have a show/hide toggle.
- An amber dot on Programs Cloth uses means one of them is missing or not ready.

Usage is its own page, opened from Models and spending.

`settings.update(patch)` saves and notifies listeners. `services.ts` restarts what depends on a changed key.

### Theme and text size

`theme` is `system`, `light` or `dark`. The renderer sets `data-theme` on the document, and every colour is a token in
`styles.css` with a value for each theme. The last theme is remembered in `localStorage` and applied by
`public/theme-boot.js` before the page draws, so the wrong theme doesn't flash. `appearance.ts` gives the window
its background and title bar colours. `textSize` is the window's zoom (90%, 100%, 115%, 130%), also changed with
Cmd/Ctrl +, − and 0. It applies to the desktop only.

### Privacy

`sent_log` keeps where something went (the host only), what it was, why, how big and which chat, never the address
or the content. It covers cloud models, web search and pages, connected apps over HTTP, updates, and model and
add-on downloads. This computer is never listed; the local network is, marked as such. Repeats within 10 minutes
are joined, and it holds about 2,000 rows for up to 90 days. Connections made by commands and outside programs that
Cloth runs aren't seen, and the page says so.

`askBeforeSending`: `never` (the default), `chat` (once per chat and place) or `each`. Only chats ask: automations,
boards and buttons outside a chat have nobody to ask. The local network is never asked about.

## Backup and restore (Settings › Data and updates)

- **Back up now** writes a `.clothbackup` file to `Documents/Cloth backups`. The database is copied with SQLite's
  own online backup, so it's safe while Cloth runs.
- **Move to a new computer** writes the same file, encrypted with AES-256-GCM and a key made from the password with
  scrypt. The password can't be recovered.
- **Left out:** API keys and tokens, downloaded models and engines, checkpoints and project folders. Text pasted
  into a chat stays in it. Files whose names don't work on Windows (`notes: draft.md`, `nul.txt`, or two names that
  differ only in capitals) are left out too, and the page names them.
- **Restore** reads and checks the whole file in a separate folder first. Then Cloth restarts and swaps the data in
  before anything opens it. A journal records the swap: if it fails, or the computer stops halfway, the next start
  finishes it or puts everything back. A file another program holds, such as antivirus on Windows, is tried again for
  about 1.5 seconds first. This computer's own keys stay for providers with the same id and address.
- The data from before the restore is kept, and **Go back** returns to it.

None of this can be called from a paired phone.

## Dependencies (Settings › Programs Cloth uses)

`DependencyService.list()` / `refresh()`:
- **Bundled** (`source: 'bundled'`): Obscura, SearXNG, OpenSpec. Versions come from the `VERSION` files the
  staging scripts write.
- **On this computer** (`source: 'system'`, each asked for its version with an 8 s timeout): git, gh (signed in?),
  Docker (running?), Node, Python, bash (Git Bash on Windows), PowerShell 7.

Each entry has:
- a status: `ok`, `warn` (there but not usable yet, such as Docker not running or `gh` signed out) or `missing`;
- what uses it, whether it's optional, and where to get it.

The result is kept until checked again.

## Reset (Settings › Data and updates › Reset Cloth)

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

`settings-sections`, `theme`, `theme-contrast`, `backup`, `sent-log`, `onboarding`, `deps`, `reset`, `shell-env`, `setup-filter`, `secret-fields` and `config-folder` (settings.json, mcp.json, agent files, moving old data) (all `tests/<name>.test.ts`).
