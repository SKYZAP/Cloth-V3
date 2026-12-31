# Cloth for VS Code

A side panel in VS Code for the chats and agents of the Cloth app on the same computer.
- The extension is a **remote screen**, like the phone app. Cloth runs the agents and keeps the chats, models and keys.
- It talks to Cloth over the phone app's **encrypted WebSocket**, on `127.0.0.1` only.
- It draws its own small interface with VS Code's theme colours, and shares the renderer's logic (`@/lib/*`).

## Code map

| File | Role |
|---|---|
| `src/vscode/extension/main.ts` | Activation: commands, the light bulb, the `vscode://skyzap.cloth/pair` link |
| `src/vscode/extension/link.ts` | `ClothLink`: `RemoteClient` plus the pairing code, kept in VS Code's secret storage |
| `src/vscode/extension/panel.ts` | `Panel`: the webview, its messages, creating chats in the open folder |
| `src/vscode/extension/changes.ts` | `Changes`: a file's change in VS Code's diff view, and opening files |
| `src/vscode/extension/swatches.ts` | `SwatchTabs`: swatches in editor tabs |
| `src/vscode/extension/editor.ts` | The open folder, file and selection; attaching them; the file picker |
| `src/vscode/extension/waiting.ts` | The status bar item: how many chats wait for you |
| `src/vscode/shared/calls.ts` | What the panel may call, and what it gets back |
| `src/vscode/shared/patch.ts` | Putting a diff on, or taking it off, the text of a file |
| `src/vscode/shared/swatch-page.ts` | Which address a swatch tab shows, and the page around it |
| `src/vscode/shared/messages.ts`, `refs.ts` | Messages between the two halves; labels and ready-made requests |
| `src/vscode/webview/` | The panel: `Chat`, `Cards`, `Composer`, `Screens`, `AgentForms`; state in `lib/store.ts` |
| `vscode/` | The extension's manifest, readme and icon |
| `scripts/build-vscode.mjs` | Bundles both halves with esbuild and draws the icon |
| `src/renderer/src/pages/settings/Editors.tsx` | Settings › Code › Connect VS Code |

## Connecting

1. Settings › Code › **Connect VS Code** calls `remote.connectEditor()`. It pairs a device of kind `editor`
   ([remote-and-mobile](../remote-and-mobile/README.md)) and opens `vscode://skyzap.cloth/pair?d=…`.
2. VS Code asks before connecting, because any web page can open such a link.
3. The code is kept in `SecretStorage` (`cloth.pairing`). Whatever address a code names, the extension only connects to
   `127.0.0.1`.
4. If VS Code doesn't open, **Copy code** in Cloth and paste it in the panel.

**Disconnect** in Cloth removes the key. The command **Cloth: Disconnect from Cloth** forgets the code in VS Code; the
key stays in Cloth until it's removed there.

## What the panel may do

The webview never holds the pairing code. Each call goes through `checkCall`:
- only the calls in `CALLS`: chats, agents, and reading skills, models and defaults;
- only the fields in `FIELDS` when it creates or changes a chat or an agent, so it can't choose another folder.

`forPanel` cuts settings, providers and skills down to what the panel shows, so no key or address reaches it. The
extension itself also calls `projects.list`, `swatches.status` and `swatches.links`. The page allows no network, and scripts only with a nonce.

## The panel

- It opens in the secondary side bar (VS Code 1.106 or later).
- **Home:** the agents to start with, and this folder's recent chats.
- **A chat** shows steps, answers, to-do lists, plans with **Build this**, approvals, questions and changed files. Earlier
  plans fold to one line. A message sent while Cloth works is a nudge; one sent while a question waits answers it.
- **Swatches** get a card with **Preview**, for every format. A failed one stays among the steps.
- **Composer:** `@` hands work to an agent, `/` runs a skill or `plan`, `undo`, `compact` and `new`. The menus set the way
  of working and the model. The dashed button attaches the open file or the selected lines.
- **Agents:** the list, a new agent made from a description, and editing.
- The open chat and the unsent message are kept with the window's state.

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

- Cloth must be running on the same computer. When it isn't, the panel says so and reconnects by itself.
- In a remote folder (SSH, WSL, a dev container) Cloth can't open the files; the panel says so.
- No suggestions while typing. Build mode, OpenSpec, boards and automations stay in Cloth.

## Development

- `npm run vscode:build` writes `vscode/dist`. `npm run vscode:package` also writes `release/cloth-vscode-<version>.vsix`.
- Install it with **Extensions: Install from VSIX…**, or `code --install-extension <file>`.
- The extension has Cloth's version, from the root `package.json`; the one in `vscode/package.json` isn't used.
- The release workflow attaches the `.vsix` to each Cloth release. It isn't on the VS Code Marketplace.

## Tests

- `tests/vscode.test.ts`: allowed calls and fields, what is cut from replies, patches, folders, labels, grouping steps,
  swatch tabs.
- `tests/remote.test.ts`: editor pairing, this computer only, and closing the port after the last editor.
- The `editors` check of the settings journey: Connect VS Code, and disconnecting.
