# App export (Flow Runner)

An automation (or an older graph flow) can be exported as a **standalone Windows app**: an installer (`.exe`
built with NSIS) or a plain folder. The app runs that one flow with its tools, skills and knowledge, and keeps its
own settings and history. The person using it only adds an OpenAI key.

## Code map

| File | Role |
|---|---|
| `src/main/export/exporter.ts` | `FlowExporter`: `preview`, `start`/`run` (the build steps, with progress events), `cancel` |
| `src/main/export/plan.ts` | `planExport(graph, inventory)`: which tools, skills, collections and web access the flow needs; errors and warnings |
| `src/main/export/nsis.ts` | The NSIS installer script (`installerScript`), `pngToIco`, safe file names, four-part versions |
| `src/runner/*` | **Flow Runner**, the app template: its own Electron main (`createServices` from the same code), preload and a small renderer (run form, results, key setup) |
| `electron.runner.config.ts`, `scripts/build-runner.mjs` | Builds the runner template into `build/runner-dist/win-unpacked` (`FlowRunner.exe` + `app.asar`) and stages NSIS into `build/nsis` |
| `src/renderer/src/pages/automation/ExportModal.tsx` | Export dialog: name, version, icon, output, installer or folder; preview; live log |

## Toolchain

Cloth ships everything an export needs, so **exporting needs no network**:
- the runner template (`flow-runner/` in `extraResources`);
- NSIS (`nsis/`);
- optionally Obscura (`sidecars/obscura`), copied in when the flow uses the web.

From source, run `npm run build:runner` first. `ExportToolchain` (wired in `index.ts`) says where each piece is;
an export fails clearly when one is missing.

## Steps (`run`)

Each step emits `export` events (`step` / `log` / `done` / `error`).

1. **What the flow needs.** `planExport` walks the graph's nodes:
   - tools from tool nodes and agents' tool lists (only enabled custom tools);
   - skills;
   - collections (an agent with none picked means all);
   - whether the web is used.

   Missing items become errors; risky or unusual items become warnings. `preview(workflowId)` shows this before
   exporting.
2. **The runner template.** Copy it to a work folder. `app.asar` is copied as a plain file, because inside
   Electron `fs` treats `.asar` files as folders.
3. **The bundle**, `resources/bundle/` (`BUNDLE_FILES`):
   - `manifest` (name, version, Cloth version, what's included);
   - `flow`: the graph, with saved agents' instructions inlined (`withAgentsInlined`);
   - `tools`: the custom tool definitions;
   - `skills/<name>/`: each skill folder, without its registry link file;
   - `knowledge/<id>.json`: `rag.snapshot(id)` (documents and chunks). In the app, knowledge is **keyword
     search**.
4. **Obscura**, when the web is used.
5. **The app's name.** Rename `FlowRunner.exe` to `<App name>.exe`.
6. **Installer or folder.**
   - **Installer:** `installerScript` writes an NSIS script (per-user install, Start menu shortcut, uninstaller,
     app icon from the Cloth icon or a chosen PNG via `pngToIco`, four-part version). `makensis` builds the
     installer into the output folder (default Downloads, or `CLOTH_EXPORT_DIR`).
   - **Folder:** the app folder is copied out as it is. This isn't tied to Windows.

`cancel(id)` aborts between steps and removes the work folder.

## The Flow Runner app

`src/runner/main/index.ts`:
- **Its own data.** It runs the same `createServices` with its own data folder, so each exported app keeps its
  own settings, key and history. It never converts its graph to an automation (`convertFlows: false`).
- **First start:** it imports the bundle (tools, skills, knowledge snapshots) (`install.ts`).
- **The UI:** the flow's name, description and steps; an input form from the trigger; Run; live node traces; the
  output; past runs.
- **Key setup:** the user pastes an OpenAI key. The app creates an `OpenAI` provider, refreshes its models and
  picks a chat model (`chatModels`, `useModel`).
- `smoke.ts` lets CI run an exported app headless.

## Tests

`export` (`tests/export.test.ts`): planning, bundle contents and the installer script.
