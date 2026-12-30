# Architecture

How Cloth is put together: processes, the bridge between them, services, storage, events, startup and shutdown.
Every other spec in `docs/cloth/` assumes this one.

## Stack

| Layer | Technology |
|---|---|
| Shell | Electron (one `BrowserWindow`, sandboxed renderer, `contextIsolation: true`, no Node in the page) |
| Build | electron-vite (`electron.vite.config.ts`): main, preload and renderer bundles in `out/` |
| UI | React 19, Tailwind v4, Phosphor + Lucide icons, `motion/react`, zustand stores, CodeMirror, xterm.js |
| Agent | `@earendil-works/pi-agent-core` + `pi-ai` in the main process (see [ADR 0001](../../adr-0001-agent-runtime.md)) |
| Storage | `node:sqlite` (`DatabaseSync`), one file `cloth.db` in the data folder, plus plain files beside it |
| Phone | Capacitor Android app built from the same renderer code (`src/renderer/src/mobile`, `vite.mobile.config.ts`) |
| Tests | Vitest, `environment: 'node'`, `tests/*.test.ts` (111 files) |

## Processes

```mermaid
flowchart LR
  subgraph Renderer [Renderer - sandboxed page]
    UI[React pages] --> P[api Proxy - lib/api.ts]
    EV[useEvent hooks]
  end
  subgraph Preload
    B[window.cloth: invoke, onEvent, platform]
  end
  subgraph Main [Main process - Node]
    IPC[ipcMain 'cloth:invoke'] --> D[makeDispatch]
    D --> API[createApi - src/main/api.ts]
    API --> S[Services - src/main/services.ts]
    S --> EM[ctx.emit]
  end
  P --> B --> IPC
  EM -->|'cloth:event' channel,payload| B --> EV
  EM --> R[RemoteHost.broadcast - paired phones]
  Phone[Phone app] -->|encrypted WebSocket| R --> D
```

- **Main** (`src/main/index.ts`) owns everything with side effects: database, files, child processes, network,
  Docker, the agent.
- **Preload** (`src/preload/index.ts`, 32 lines) exposes exactly three things on `window.cloth`:
  `invoke(path, args)`, `onEvent(listener)` and `platform`.
- **Renderer** (`src/renderer/src`) is UI only. It never touches Node.

### The single IPC channel

There is one request channel and one event channel, not one IPC handler per feature.

1. The renderer calls `api.chat.send(id, text)`. `lib/api.ts` is a two-level `Proxy` that turns this into
   `window.cloth.invoke('chat.send', [id, text])`.
2. `ipcMain.handle('cloth:invoke')` calls `dispatch(path, args)`. Until the services have loaded, the call
   waits on the `dispatchReady` promise (see Startup).
3. `makeDispatch` splits the path into `ns.method`, checks both with `Object.hasOwn` (so prototype names like
   `constructor` are refused), and runs the function inside `usage.run({ source })`. The source comes from
   `IPC_SOURCE`: `chat → chat`, `rag → knowledge`, `workflows → workflow`, and so on. Usage records made
   anywhere below that call are attributed to it (see [usage](../dashboard/README.md)).
4. The result is wrapped as `{ ok: true, value }` or `{ ok: false, error }`. The renderer proxy throws on
   `ok: false`.
5. `store.ts › attempt(fn, success?)` runs a call, shows an error toast on failure and returns `undefined`. It
   also returns `undefined` for a successful void call, so callers that need a success flag write
   `attempt(async () => (await fn(), true))`.

The whole surface is typed once in `src/shared/api.ts` (`ClothApi`). `src/main/api.ts` (`createApi(services)`)
implements it by delegating to services. The same `dispatch` also serves paired phones (see
[remote](../remote-and-mobile/README.md)).

### Events

`ctx.emit(channel, payload)` sends `'cloth:event'` to every window and broadcasts to paired phones. Channels are
the `EventChannel` union in `core/context.ts`: `chat`, `workflow`, `ingest`, `mcp`, `skills`, `tools`, `web`,
`remote`, `export`, `terminal`, `mcpClients`, `agents`, `mcpCalls`, `containers`, `runs`, `computer`, `updates`,
`boards`, `swatches`, `themes`, `languageServers` and `formatters`. Payload types are in `EventMap`
(`shared/api.ts`).

The renderer subscribes with `useEvent(channel, handler)`. A single bridge listener fans payloads out to a
`Map<channel, Set<handler>>`, and the handler is kept in a ref so re-renders don't resubscribe.

Main also reacts to two event types itself:
- `workflow / automation` with `notify` shows a desktop notification.
- `chat / report` shows a notification only when no Cloth window is focused.

## Services

`createServices(opts)` in `src/main/services.ts` builds the whole back end. Each feature is a class taking a
shared `Ctx`:

```ts
interface Ctx { db; kv; dataDir; skillsDir; sidecarsDir; examplesDir; secrets; emit(channel, payload); log(scope, ...args) }
```

Order matters, because services take each other as constructor arguments.

1. **Foundations:** settings, providers (which own `UsageService`), runs (local models), web, rag, examples,
   skills, skillInsights, the skill registry, custom tools, approvals, checkpoints, lsp, the global rules
   folder, images, MCP clients, agents, swatches, background shells.
2. **The agent:** `AgentRuntime(providers, rag, skills, web, custom, {approvals, checkpoints, lsp, …})`.
3. **Domain:** designs, projects, containers, ports, chat, terminals, panel, workflows. Projects get chat
   lazily through `() => chat`, which breaks the cycle.
4. **Late wiring** of hooks and properties set after construction:
   - `swatches.designFor` gives mockups the project's design system.
   - `background.showIn(terminals)`.
   - `runtime.attachTerminals` and `runtime.attachHub(buildHubAdmin(...))`.
   - `workflows.deliver` files automation reports as chats.
   - `containers.watcher = ports`.
5. **Outward-facing:** `McpHost` (Cloth as an MCP server), `RemoteHost` (phones), `FlowExporter`,
   `BoardService`, `DashboardService`, `UpdateService`, `DependencyService`.
6. **One-off migrations**, all idempotent:
   - `chat.migrateAutoToManual()`;
   - `settings.sealAtRest()` and `providers.sealAtRest()` encrypt old plaintext secrets;
   - `settings.raiseSubagentSteps()`;
   - `seedBuiltinSkills`;
   - `projects.migrateAutomationChats`;
   - `workflows.convertFlows()` turns old graph flows into automations.
7. **Settings listeners** restart whatever depends on a changed setting:
   - the MCP server, on port or enabled;
   - the remote link and the swatch server;
   - the web stack, on engine, SearXNG URL, Obscura path or CA certificate;
   - a theme change emits `themes`.

Tests call `createServices` directly with stand-ins: `docker`, `dockerSpawn`, `run`, `pty`, `updates.fetch`,
`plainSecrets` and an in-memory or temp `dbFile`.

## Storage

### Data folder

| Mode | Data folder |
|---|---|
| Installed | Electron `userData` (`%APPDATA%\Cloth` on Windows) |
| Run from source | `%APPDATA%\Cloth-dev`, so dev runs never touch the installed profile |
| `CLOTH_HOME=<dir>` | That folder (tests, probes and screenshots) |

Contents: `cloth.db` (+`-wal`/`-shm`), `checkpoints/`, `lsp/`, `formatters/`, `images/`, `models/` and
`runtimes/` (local models), `swatches/`, container copy folders, plus Chromium's own folders (Local Storage, caches).
After the one-time move below, `skills.moved/` and `rules.moved/` are the old folders, kept as a backup.

### Config folder and skills folder

What people edit is in plain files outside the data folder, like `~/.claude`, `~/.codex` and `~/.cursor`
(`configLocations` in `core/config-files.ts`):

| Mode | Config folder | Skills folder |
|---|---|---|
| Installed | `~/.cloth` | `~/.agents/skills` (shared with the `skills` CLI and other tools) |
| Run from source | `~/.cloth-dev` | `~/.agents/skills` |
| `CLOTH_HOME=<dir>` | `<dir>/config` | `<dir>/skills` |
| `CLOTH_CONFIG_DIR`, `CLOTH_SKILLS_DIR` | Override either | |

| In the config folder | What |
|---|---|
| `settings.json` | Preferences: only values that differ from `DEFAULT_SETTINGS`. Comments and trailing commas are allowed. See [onboarding-and-settings](../onboarding-and-settings/README.md) |
| `mcp.json` | MCP servers Cloth uses, in the `mcpServers` shape. See [mcp](../mcp/README.md) |
| `agents/*.md` | Saved agents. See [agents-and-subagents](../agents-and-subagents/README.md) |
| `rules/` | Global ast-grep rules. See [code-intelligence](../code-intelligence/README.md) |
| `AGENTS.md` | The user's own instructions, added to every chat's prompt (up to 12,000 characters) after the project notes |

- **`ConfigFiles`** reads and writes the folder. Writes are atomic (a temporary file, then a rename). A file that
  can't be read keeps its last good content in use and is listed in `configProblems` (Settings › Backup and updates).
- **Hand edits apply at once.** In the app (`watchConfig`), the folder and `agents/` are watched. A change Cloth
  didn't write itself reloads settings (`SettingsService.reload`, `settings` event) or agents (`AgentService.reload`,
  `agents` event). Tests read the files when asked instead.
- **Secrets never go in these files.** They stay encrypted in `cloth.db` (see `mcp.json` in [mcp](../mcp/README.md)).
- **Moving from an older Cloth, once** (each keeps a backup):
  - settings in `kv 'settings'` go to `settings.json` and `mcp.json` the first time settings are read; the old value
    stays as `kv 'backup.settings'`. Keys this Cloth no longer has are dropped. Bookkeeping (`examplesLoaded`,
    `examplesHash`, `chartModelSlots`, `onboarding`) stays in `kv 'settings.state'`. A secret that can't be
    decrypted at that moment is kept encrypted, not lost;
  - `agents` rows go to agent files with their ids (`kv 'backup.agents'`); retired Scout and Worker stay in the table;
  - `<data>/rules` and `<data>/skills` are copied over and renamed `.moved` (`move-to-config.ts`). A rule file
    already in the new folder wins. A skill already in `~/.agents/skills` with the same `SKILL.md` is left alone;
    one that differs comes over as `<name>-cloth`, and its run history follows.
- **Reset** (Settings › Backup and updates › Reset Cloth) also empties the config folder, but never the shared skills folder.

### SQLite

`core/db.ts › openDb` applies `MIGRATIONS[]` in order, tracked by `PRAGMA user_version`. Each entry is one SQL
string run once; a migration is never edited, only appended. Main tables:

| Table | Holds |
|---|---|
| `kv` | Key → JSON value. Settings (`settings`), one-off migration flags, small per-feature state (`Kv.get/set`) |
| `providers` | Model providers; API keys encrypted |
| `collections`, `documents`, `chunks` | Knowledge base (see [knowledge](../knowledge/README.md)) |
| `sessions` | Chats: `config` JSON, `messages` JSON (pi `AgentMessage[]`), `archive`, `preview`, timestamps |
| `projects` | Projects (+`design_id`) |
| `agents` | Saved agents |
| `workflows`, `workflow_runs`, `workflow_versions` | Automations |
| `tools` | Custom tools (`created_by` user or agent) |
| `skill_runs` | Skill usage log |
| `usage_events` | Append-only usage and cost log |
| `design_systems`, `design_components` | Design systems |
| `runners` | Local model runners |

Stores that are only JSON go in `kv` or in a `config` column, not new columns. That's why `ChatService.update`
must list every config field explicitly (see [chat](../chat/README.md)).

### Secrets

`Secrets.encrypt/decrypt` wraps Electron `safeStorage` (DPAPI on Windows, the Keychain on macOS). When encryption
isn't available it falls back to a `plain:` prefix, so values still round-trip. Encrypted fields are:
- provider API keys;
- MCP client tokens and headers (`core/secret-fields.ts`: `sealer`, `opener`, `mapClient`);
- tracker tokens.

`SettingsService.get()` decrypts MCP clients once per distinct sealed value (`opened` cache) and returns a
`structuredClone`.

### Settings

`SettingsService` stores one `settings` object in `kv`. `get()` merges `DEFAULT_SETTINGS`
(`shared/settings-defaults.ts`) with the stored values, group by group, so a setting added later picks up its
default. `update(patch)` saves and calls each `onChange(next, prev)` listener.

### Renderer-only state

Per-device conveniences live in `localStorage`:
- the unsent message box (`cloth.unsent.<chat>`);
- handed-over drafts (`cloth.draft.<chat>`);
- the Git repo picked per chat (`cloth.git.repo.<chat>`);
- side panel layout.

Losing them never loses data.

## App shell (renderer)

- **Sidebar** (`components/HarnessSidebar.tsx`): New chat, Boards and Automations; the **Chats** list (see
  [projects](../projects/README.md)); then Models, Library and Settings. Library covers agents, skills,
  knowledge, memories, swatches and design, and opens on the one used last. The dashboard is Usage, under Settings.
  The last line says whether Cloth keeps running after its window closes (`keepRunning`), next to the Notifications
  bell. A red dot on Settings means Cloth's own MCP server is on in Settings but isn't running. The pages, their
  names and where each lives are in `lib/nav.ts`, shared with the phone and Quick jump. A saved page that no longer
  exists opens Chat.
- **Quick jump** (`components/CommandPalette.tsx`, ⌘K) groups results as **Chats**, **Messages**, **Go to** and
  **Do** (`lib/quickJump.ts`), and each says where it lives, such as "Library › Skills". Before anything is typed it
  shows the chats that need you, the newest chats, the pages and the actions. Models, skills, agents, automations,
  knowledge and tickets show once something is typed. It starts on the best match; ⌘Enter starts a new chat with the
  text in its message box.
- **Notifications** (`components/Notifications.tsx`), opened from the bell or Quick jump, has two tabs:
  - **Needs you**: pending approvals (Approve once, Allow for session, Deny), questions (pick, type a reply, Skip),
    chats with uncommitted changes (Review changes, Continue chat), board tickets that need review or failed, and
    recent automation runs. Filters: All, Needs approval, Ready for review, Automations. Each row opens in place.
  - **Log**: this session's toasts and errors, with their actions.
  The bell's badge counts waiting approvals and questions plus unread log entries. It opens on Needs you when
  something is waiting, otherwise on the Log if it has entries.

- **Page width** (`components/Page.tsx`): `PageBody` is the scroll area under a page's header. It lines up with the
  header, fills the window up to 2400px, and is the container that column changes measure, so they follow the space
  the page has and not the window. `RowGrid` shows a directory of rows in 1, 2 or 3 columns (from 1080px and
  1640px). Automations, Library and Settings follow this width. Tables gain columns when there is room;
  text to read stays at about 100 characters a line.

## Startup

`src/main/index.ts`, in order. `core/startup-trace.ts › mark()` stamps each step, and `CLOTH_STARTUP_TRACE`
prints the summary.

1. Pick the data folder (above). Register the `cloth-image://` privileged scheme.
2. `requestSingleInstanceLock()`. A second launch shows the first window and quits.
3. `runPendingReset(userData)`: if Settings › Reset left `reset-pending.json`, wipe the folder before anything
   opens it. It can keep `models/` and `runtimes/`, and never touches Chromium's lock files.
4. `app.whenReady()`:
   - If startup takes more than 1.5 s, show the splash window (`splash.ts`). `CLOTH_SPLASH_DELAY` overrides
     this, and smoke and probe runs skip it.
   - Set the AppUserModelId: `dev.cloth.app`, or `.source` when run from source.
   - Register IPC, which waits on `dispatchReady`.
   - Register the `cloth-image` protocol handler, which waits on `servicesReady`.
5. `createWindow()`:
   - 1440×900 (minimum 1024×640), with a hidden title bar. On Windows and Linux Cloth draws the window buttons itself (`WindowButtons.tsx`) over the page's header, which pads itself by `--window-controls` (`styles.css`). Header buttons sit on the same line as the window buttons, 32px from the top. A backdrop that dims the whole window carries `data-dims`, which turns the window buttons light.
   - External `http(s)` links open in the system browser; other window opens are denied.
   - `will-navigate` is blocked unless the URL is the app's own.
6. Wait for `ready-to-show` (capped at 2 s), so the frame draws before the heavy imports block the thread.
7. Dynamically import `services`, `api`, `web/trust`, `computer/host` and `electron-updater`. Meanwhile, on
   macOS and Linux, `loadLoginShellPath()` copies the login shell's `PATH`, so Homebrew, nvm and Docker are
   found when Cloth is opened from the Dock.
8. `createServices(...)`. Then:
   - Apply the network CA certificate (Settings › Web and network) app-wide; re-applied when it changes.
   - Attach computer use; approvals release the screen while a chat waits.
   - Resolve `dispatchReady` and `servicesReady`.
9. Start the background parts:
   - remote attach;
   - the automation scheduler;
   - board polling;
   - an update check if one is due;
   - the MCP server, the remote link and the swatch server.
10. `web.warm()` starts the search sidecar early. `examples.seedIfNeeded()` seeds the example knowledge (skipped
    in smoke runs).
11. Dev hooks:
    - `CLOTH_PAIR_FILE` writes a pairing link.
    - `CLOTH_SMOKE` runs `smoke.ts` against the live window.

## Running in the background

With `settings.keepRunning` on, closing the window hides it and Cloth stays in the menu bar (macOS) or tray (Windows,
Linux), so automations, boards and chats go on.
- The first time, a dialog says so and offers **Quit Cloth** (`app.toldKeepsRunning` in `kv`).
- The tray menu (`tray.ts`, `tray-menu.ts`) opens Cloth, lists what is running, waiting and next, and quits.
- With it off, closing the window quits on every system, macOS included. Smoke runs always quit.
- **Open at login** (`settings.openAtLogin`, `login-item.ts`): login items on macOS and Windows, an autostart file on
  Linux (`autostart.ts`). It starts with `--hidden`, without a window. Only packaged builds on the normal data folder
  offer it (`AppInfo.canOpenAtLogin`).
- Waking from sleep calls `workflows.wake()`; see [missed runs](../automations/README.md#missed-runs).

## Shutdown

`before-quit` is intercepted once:
- stop the scheduler and boards;
- dispose LSP servers and kill terminals;
- then `Promise.allSettled` stopping the MCP server, web sidecars, remote, swatches, containers, MCP clients,
  local model runners and background shells.

After that the app quits. Docker containers are stopped by name, never pruned.

## Environment variables

| Variable | Effect |
|---|---|
| `CLOTH_HOME` | Data folder |
| `CLOTH_SPLASH_DELAY` | Splash delay in ms (0 = always) |
| `CLOTH_STARTUP_TRACE` | Log startup timings, including first paint |
| `CLOTH_SMOKE`, `CLOTH_PROBE` | Run the built-in smoke test or probes (`smoke.ts`, `probe-*.ts`) |
| `CLOTH_DEV_UPDATES=1` | Let a run from source check and download updates |
| `CLOTH_PAIR_FILE` | Dev: write a phone pairing link to this file |
| `CLOTH_EXPORT_DIR` | Default output folder for exported apps |
| `CLOTH_BUILTIN_SKILLS=off` | Don't seed built-in skills (tests) |
| `ELECTRON_RENDERER_URL` | Set by electron-vite dev: load the page from the dev server |

## Build and packaging

- `npm run dev`: electron-vite with hot reload. `npm run build`: the bundles into `out/`.
- `npm run dist`:
  1. `check-deps`;
  2. stage the sidecars: Obscura, SearXNG and OpenSpec into `sidecars/`;
  3. `build:runner`, the runtime for exported apps;
  4. electron-vite build;
  5. electron-builder.

  Sidecars, `examples`, `flow-runner` and `nsis` ship as `extraResources` (`process.resourcesPath`).
- The release flow is in [updates-and-releases](../updates-and-releases/README.md).

## Conventions worth knowing

- **One feature, one service class** in `src/main/<area>`, with its types in `src/shared/types/<area>.ts` (all re-exported by `src/shared/types.ts`) and its API
  in `shared/api.ts`.
- **Pure logic goes in `src/shared/`** so both sides and the tests can import it without Electron. For example
  `chat-order.ts`, `permissions.ts`, `panel-stack.ts`.
- **Errors cross the bridge as strings** (`errorMessage(err)`), which also handles errors from another realm,
  such as a vm sandbox.
- **No error is dropped silently** (`npm run lint` counts them). Code that carries on after a failure
  uses `@shared/failures`: `.catch(absent(fallback))` for a file that may not exist (other errors are logged)
  and `.catch(warned('what it was doing'))` for cleanup and background work, which logs `[cloth] … failed`.
  Where dropping is right, a `// lint-allow errors/no-swallow: <why>` line inside the catch says why.
  In the renderer, a failure of something the user clicked goes through `attempt()` (a toast), and saved
  view state goes through `remember`/`recall` in `lib/prefs.ts`, which log when storage is full or blocked.
- **IDs** are `prefix + 16 hex chars` (`newId('ses_')`).
- **Tests** build real services against a temp folder and stand-ins for Docker, the PTY, the network and model
  calls (`scripts/mock-llm.mjs` serves a fake OpenAI-compatible model).
