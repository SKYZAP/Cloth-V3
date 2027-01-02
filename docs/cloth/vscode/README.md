# Cloth for VS Code

A side panel in VS Code for Cloth's chats and agents. At first start you choose how it runs:
- **In VS Code only:** the extension runs Cloth [without the app](#without-the-app), in a process of its own, with its own
  chats, agents and [models](#models-without-the-app).
- **With the Cloth app** on the same computer: the extension is a **remote screen**, like the phone app. Cloth runs the
  agents and keeps the chats, models and keys.

Either way:
- It talks to Cloth over the phone app's **encrypted WebSocket**, on `127.0.0.1` only.
- It draws its own small interface with VS Code's theme colours, and shares the renderer's logic (`@/lib/*`).

## Code map

| File | Role |
|---|---|
| `src/vscode/extension/main.ts` | Activation: commands, the light bulb, the `vscode://skyzap.cloth/pair` and `/import` links |
| `src/vscode/extension/link.ts` | `ClothLink`: `RemoteClient` to the app or the engine, and the keys for both in VS Code's secret storage |
| `src/vscode/extension/engine.ts` | `Engine`: finds the running engine, or starts one |
| `src/engine/` | The engine: `main` (start and stop), `lock`, `rest`, `secrets`, `electron` (stands in for Electron) |
| `src/vscode/extension/models.ts` | `Models`: adding, checking and removing models, and signing in, without the app |
| `src/vscode/extension/settings-copy.ts` | `CopyFromApp`: fetching the app's settings and adding them to the engine |
| `src/vscode/extension/prompts.ts` | The questions `Models` and `CopyFromApp` ask, as VS Code's own lists, boxes and dialogs |
| `src/vscode/extension/panel.ts` | `Panel`: the webview, its messages, creating chats in the open folder |
| `src/vscode/extension/changes.ts` | `Changes`: a file's change in VS Code's diff view, and opening files |
| `src/vscode/extension/swatches.ts` | `SwatchTabs`: swatches in editor tabs |
| `src/vscode/extension/specs.ts` | `SpecTabs`: the documents of a build, in editor tabs |
| `src/vscode/extension/reports.ts` | The notice that a build is finished or needs you, when the panel is closed |
| `src/vscode/extension/page.ts` | The page around the panel's and a document's script |
| `src/vscode/extension/editor.ts` | The open folder, file and selection; attaching them; the file picker |
| `src/vscode/extension/waiting.ts` | The status bar item: how many chats wait for you |
| `src/vscode/shared/calls.ts` | What the panel may call, and what it gets back |
| `src/vscode/shared/patch.ts` | Putting a diff on, or taking it off, the text of a file |
| `src/vscode/shared/swatch-page.ts` | Which address a swatch tab shows, and the page around it |
| `src/vscode/shared/specs.ts` | Which documents a spec has, and where |
| `src/vscode/shared/messages.ts`, `refs.ts` | Messages between the two halves; labels and ready-made requests |
| `src/vscode/webview/` | The panel: `Connect`, `Chat`, `Cards`, `Build`, `Composer`, `Screens`, `Models`, `AgentForms`; state in `lib/store.ts`. `document.tsx` is the page of a spec's tab |
| `vscode/` | The extension's manifest, readme and icon |
| `scripts/build-vscode.mjs` | Bundles both halves with esbuild, copies the icon and makes the `.vsix` files |
| `scripts/build-engine.mjs` | Bundles the engine, and adds the native packages for one system |
| `src/renderer/src/pages/settings/Editors.tsx` | Settings › Code: Connect VS Code and Copy settings |

## Connecting to the app

1. Settings › Code › **Connect VS Code** calls `remote.connectEditor()`. It pairs a device of kind `editor`
   ([remote-and-mobile](../remote-and-mobile/README.md)) and opens `vscode://skyzap.cloth/pair?d=…`.
2. VS Code asks before connecting, because any web page can open such a link.
3. The code is kept in `SecretStorage` (`cloth.pairing`). Whatever address a code names, the extension only connects to
   `127.0.0.1`.
4. If VS Code doesn't open, **Copy code** in Cloth and paste it in the panel.

**Disconnect** in Cloth removes the key. The command **Cloth: Disconnect from Cloth** forgets the code in VS Code; the
key stays in Cloth until it's removed there.

## Without the app

**Use it in VS Code only**, or the command **Cloth: Use Without the Cloth App**, starts the **engine**: the app's own services (`src/main`) in a background
process, without Electron's windows. The panel, the link and the allowed calls are the same as with the app.

- **One engine for all windows.** Each window looks for it in `engine.json` and starts one if none answers. An engine
  holds a lock on `engine.lock` (an SQLite transaction the system drops when the process ends), so a second one exits.
- **Its own data**, in the extension's global storage under `engine/`: chats, agents, rules and settings. It never opens
  the app's folder. Skills are shared, because they live in `~/.agents/skills`.
- **Keys.** VS Code's secret storage holds two random keys (`cloth.engine`): one for the link, one that seals saved API
  keys. The engine gets them on stdin and never writes them down. If VS Code loses them, chats stay readable and API
  keys must be entered again.
- **It listens on `127.0.0.1` only**, on a free port, for the link key only. Swatches get a free port too, so the app
  can run beside it. It doesn't start the MCP server, the phone link, automations or boards.
- **It rests** a minute after the last window closes. A chat that works keeps it going; one that only waits for an
  answer keeps it for an hour.
- **Restarts.** A window that loses it starts it again. After an update, the first window with the newer version asks the
  older engine to make way, which it does when no chat is running.
- **VS Code's program runs it** (`ELECTRON_RUN_AS_NODE`). The engine removes VS Code's own variables, so commands the
  agent runs don't see them.
- `engine.log` holds what it printed.

Only in the app: computer use, automations, the agent looking at its own swatches, the pictures
inside 3D models, code intelligence (`lsp`) and the bundled Prettier. Agents there aren't offered those tools.

**Models › Connect to the app instead**, or **Cloth: Disconnect from Cloth**, goes back to the choice. The engine's data
stays.

## Models without the app

**Add models** (the panel, or the command **Cloth: Add Models**) asks its questions in VS Code's own lists and boxes, so
an API key never reaches the panel.

1. The providers the app knows ([models-and-providers](../models-and-providers/README.md)). Servers running on this
   computer come first, then accounts set up in its environment.
2. **Sign in**, or an API key. The address is asked only when there is no usual one. A server that needs a key and has
   none asks for it after the first try.
3. The connection is tested before anything is saved. A failed test offers another key or address, or **Add anyway**.
4. The first time, which model new chats use.

**Signing in** runs in the engine, and its events go to every window. Only the window that asked opens the page. When
the browser comes back by itself, the box for pasting a code closes. A device code is copied before its page opens.

The **Models** screen checks a provider, changes its key, removes it (and signs out) and sets the model for new chats.
With the app, models are managed there. When models or the default model change, every connected screen loads them again.

## Copying settings from the app

Settings › Code › **Copy settings** in Cloth copies them once to VS Code, for use without the app. The dialog says what
is copied and has **Include API keys**, off by default. Clicking **Copy to VS Code** is the approval.

1. `remote.copyToEditor(withKeys)` pairs a device of kind `copy` ([remote-and-mobile](../remote-and-mobile/README.md))
   and opens `vscode://skyzap.cloth/import?d=…`. The choice about keys is kept in Cloth, not in the link.
2. VS Code asks before it copies, because any web page can open such a link. If it doesn't open, **Copy settings from the
   Cloth app** in the panel, or the command **Cloth: Copy Settings from the Cloth App**, takes the code.
3. `takeSettings` fetches the copy from `127.0.0.1`. The code works once, for ten minutes, and for nothing else.
4. The engine adds it (`engine.addSettings`), and VS Code says what was copied and what is left to do.

`src/main/settings-copy.ts` does both halves: `packSettings` in the app, `addSettings` in the engine.

| Copied | How |
|---|---|
| Model providers | With their ids and models. Lemonade and models run by the app are left out |
| Agents | Your own, and changes to the built-in ones. Knowledge collections are left out |
| MCP servers | One whose key was left out is added turned off |
| Coding rules | The files of the rules folder |
| Settings | The ones in `COPIED_SETTINGS`. The network certificate is applied at once |

- **Not copied:** chats, memories, knowledge, projects, automations, custom tools and the Hugging Face token.
- **Accounts** aren't copied: their tokens change with use, so a copy could sign the app out. The provider is added with
  **Sign in** on the Models screen, and models and agents that use it work after that.
- **Without keys**, nothing the backup treats as a secret leaves Cloth ([backups](../onboarding-and-settings/README.md)).
- **Copying again** updates what was copied before and keeps the rest. A key already in VS Code stays, unless the
  provider's address changed.
- A provider or account that VS Code already has is used instead of adding it twice. A model that isn't in VS Code is
  cleared, and the default model applies.

## What the panel may do

The webview never holds the pairing code. Each call goes through `checkCall`:
- only the calls in `CALLS`: chats, builds, agents, and reading skills, models and defaults;
- only the fields in `FIELDS` when it creates or changes a chat or an agent, so it can't choose another folder. Of the
  settings, it can change only `buildAutonomous` (**Stop for approvals**).

Changing models is not among them: the panel can only ask the extension to start one of the steps above, and only
without the app.

`forPanel` cuts settings, providers and skills down to what the panel shows, so no key or address reaches it. The
extension itself also calls `projects.list`, `swatches.status`, `swatches.links`, `panel.root`, and `panel.list` and
`panel.read` for the spec folder (`specFolder`). The page allows no network, and scripts only with a nonce.

## The panel

- It opens in the secondary side bar (VS Code 1.106 or later).
- **Home:** the agents to start with, and this folder's recent chats.
- **A chat** shows steps, answers, to-do lists, plans with **Build this**, approvals, questions and changed files. Earlier
  plans fold to one line. A message sent while Cloth works is a nudge; one sent while a question waits answers it.
- **Swatches** get a card with **Preview**, for every format. A failed one stays among the steps.
- **Composer:** `@` hands work to an agent, `/` runs a skill or `build`, `plan`, `undo`, `compact` and `new`. The menus set the way
  of working and the model. The dashed button attaches the open file or the selected lines.
- **Agents:** the list, a new agent made from a description, and editing.
- The open chat and the unsent message are kept with the window's state.

## Building a feature

[Spec to ship](../spec-to-ship/README.md) (Build mode) works the same with and without the app, on the same calls as the
app's own screens. Without the app, specs are in the engine's own data (`engine/config/<project>/specs`).

- **Start:** **Build a feature** on Home, **Build** in the way-of-working menu, `/build <idea>`, or the command **Cloth:
  Build a Feature**. The next message is the idea. It needs a folder on this computer, and text only.
- **The bar** above the message box shows the step (`buildStrip`, shared with the app) and **Stop for approvals**. Off, a
  line there says that nothing stops and commands run without asking. **Leave Build** is in the way-of-working menu.
- **Cards:** a round of questions (an empty answer takes the recommendation), the spec with **Approve and build**, what
  was built, and the review with its findings to fix. Only the newest card has buttons; typing asks for changes.
- **Documents** open in editor tabs: the spec, how it works and the proof with their diagrams drawn, and the screens, whose
  scripts don't run. They load again after each step. The panel names the chat and the spec; the extension reads the
  file, so the panel never gets a file by its path.
- Earlier steps leave the model's context but stay on screen. The spec's files aren't counted as changed files.
- When a build finishes, stops or needs you while the panel is closed, VS Code says so, in the window with its folder.

## In the editor

| Action | Where |
|---|---|
| Ask Cloth | Right-click, or Ctrl+Alt+C (Cmd+Alt+C): attaches the selection, or the file |
| Fix with Cloth | The light bulb on a problem: a new chat with the problem |
| Review Changes with Cloth | Source Control's title bar: a new chat with the Code reviewer |
| See a change | A row in the changed files, or an approval: VS Code's diff view |

**Diffs** come from the change Cloth recorded, not from git. For a finished change, the diff is taken off the file as it
is now (`withoutPatches`); for one that waits for approval, it's put on (`withPatch`). If the file has changed since so
that it no longer fits, only the parts the diff holds are shown.

**Swatch tabs** frame the page from Cloth's own swatch server ([swatches](../swatches/README.md)), on `127.0.0.1` only.
- One tab per swatch. It loads again when the swatch gets a new version or a new link, and says so when it was deleted.
- The secret link stays in the extension; the chat panel only knows the swatch's id.
- The page keeps its sandbox. VS Code's tabs block pop-ups, so the tab has **Open in Browser**.
- A tab isn't restored when VS Code restarts.

**The status bar** shows **Cloth**, or how many approvals and questions wait. The panel's tab has the same number.

## Limits

- With the app, Cloth must be running on the same computer. When it isn't, the panel says so and reconnects by itself.
- In a remote folder (SSH, WSL, a dev container) Cloth can't open the files; the panel says so.
- No suggestions while typing. OpenSpec, squads, boards and automations stay in Cloth.

## Development

- `npm run vscode:build` writes `vscode/dist`. `npm run vscode:package` also writes
  `release/cloth-vscode-<version>-<system>.vsix` for this computer, or for every system with `-- --target=all`. Native
  packages for other systems come from the npm registry and must match `package-lock.json`.
- Install it with **Extensions: Install from VSIX…**, or `code --install-extension <file>`.
- The extension has Cloth's version, from the root `package.json`; the one in `vscode/package.json` isn't used.
- The release workflow attaches one `.vsix` per system to each Cloth release. It isn't on the VS Code Marketplace.

## Tests

- `tests/vscode.test.ts`: allowed calls and fields, what is cut from replies, patches, folders, labels, grouping steps,
  swatch tabs, and a build's cards, steps and documents.
- `tests/vscode-models.test.ts`: adding, checking and removing models, and signing in, with scripted answers.
- `tests/settings-copy.test.ts`: what is copied with and without keys, copying again, the one-time code and what it can't
  do.
- `tests/engine.test.ts`: the packaged engine as a real process: one for several windows, a chat with a command, a
  feature from spec to review, starting a sign-in, a crash, sealed keys, a wrong key, making way for a newer version, and when it rests.
- `tests/remote.test.ts`: editor pairing, this computer only, and closing the port after the last editor.
- The `editors` and `copySettings` checks of the settings journey.
