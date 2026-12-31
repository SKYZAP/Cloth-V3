# Chat side panel

The panel to the right of a chat. Up to three tabs can be stacked in it: **Setup, Files, Terminal, Git, Agents,
Plan, Swatches**.

## Code map

| File | Role |
|---|---|
| `src/renderer/src/pages/chat/SidePanel.tsx` | The panel: tab bar, stacked sections, resizing; tabs mount on first show and stay mounted |
| `src/shared/panel-stack.ts` | Pure layout logic: `migrate`, `focusOrReplace`, `stackBelow`, `unstack`, `resize`, `shownTabs`, `canStack` (`MAX_STACK = 3`, `MIN_SECTION = 120px`) |
| `src/main/panel/panel.ts` | `PanelService`: the chat's root folder, file listing and reading, terminals, every git operation, commit messages |
| `src/main/panel/files.ts`, `git.ts`, `terminals.ts` | File helpers, the git CLI wrapper, PTY terminals |
| `pages/chat/Setup.tsx`, `setupFilter.ts`, `setupNav.ts` | Setup tab |
| `pages/chat/Files.tsx`, `src/shared/file-links.ts` | File tree and viewer; file paths in chat text that open in it |
| `pages/chat/Terminals.tsx`, `src/shared/terminal-tabs.ts` | Terminal tab (xterm.js) |
| `pages/chat/GitPanel.tsx` | Git tab |
| `pages/chat/AgentsPanel.tsx`, `SwatchesPanel.tsx` | The other tabs; see their own specs |
| `pages/chat/SpecTab.tsx`, `PlansHome.tsx`, `PlanView.tsx`, `PlanParts.tsx`, `usePlanWork.ts` | Plan tab: what is open, the list, one opened item, the shared rows and icons, a build's or change's live progress |
| `lib/planItems.ts`, `lib/planFiles.ts` | Plan tab: names, ticket and task rows, groups and reading a plan or glossary (pure); loading a build's or change's files |
| `src/main/agent/plans.ts`, `src/main/panel/builds.ts` | The plans Plan mode saved in `~/.cloth/plans`; the builds in `~/.cloth/<project>/specs` and the folder's older `docs/specs` (`api.panel.builds`) |

## Plan tab

Tab id `spec`, kept so saved layouts still work. One list, and everything opens inside the panel with a back button: no
pop-ups, and no file paths under names.

- **Card at the top** (`chatItem`): what this chat is working on. A running OpenSpec change, else a running Build, else
  the chat's newest plan, else its finished Build. It shows the name, how many tickets or tasks are done, a bar and the
  current one. Before there are tickets it counts the mode's own steps.
- **Groups:** Plans (all chats, newest first, with dates), Builds (every spec folder in `~/.cloth/<project>/specs` and `docs/specs` with a spec, mockup or
  tickets), OpenSpec (changes) and Specs (finished OpenSpec specs). Unfinished ones show a ring with the count, finished
  ones Done. A long group shows 3 and **Show N more**. **Find a plan** searches names in every group.
- **Names** come from the plan's title or the spec's heading, else from the folder's name (`humanName`).
- **A build or change** shows its tickets or tasks, then **Documents**. A ticket opens to its checks. The icon says its
  state: done, in progress (turning while the chat works), ready, or waiting, whose label names the tickets it waits
  for. Tasks are grouped by the headings in `tasks.md`. The glossary is a table of terms (its "Avoid" words stay in the
  file), decisions fold open, and the mockup is shown as the page it is.
- **A plan** shows its goal, numbered steps, files marked new, changed or deleted, then its diagram and notes.
- **Show in folder** is at the top right of an open item; phones don't have it.
- Opening a plan from the chat (`openPlan`) or starting a Build (`openSpecDocs`) opens that item here.

## Layout

- **State:** `{stack: PanelTab[1..3], sizes: number[] (sum 1), focus}`, plus `open`. Saved in `localStorage`,
  shared across chats and restarts.
- `migrate` upgrades older shapes (`{tab}`, the renamed `openspec` tab) and falls back to Setup.
- Clicking a tab replaces the focused section's tab, or focuses the tab if it's already shown.
- A tab can be stacked below another (`stackBelow`) when fewer than 3 are shown. Dividers resize sections, each
  at least 120 px.
- Phones show one tab at a time.
- **Tabs stay mounted.** Each tab's content is one element in a fixed place; showing it in a section only sets
  its grid row. So moving a tab never remounts it: terminals keep running and trees stay expanded.
- `openSetupSection()` and `openAgentRun()` (the `useSetupNav` store) open the panel at a given Setup section or
  agent run from anywhere in the chat.
- The width is set by dragging the panel's left edge; there's no widen button.

## The chat's root

`PanelService.root(sessionId)` returns `{path, container, folder}`:
- **Container chat:** `path` = the container's copy once it exists. Before the first run it's the real folder.
- **Otherwise:** the chat's folder, if it exists.

Files and terminals use `path`. **Git always uses the real `folder`**, because a container's copy is reviewed
through its own changes sheet.

## Setup tab

Everything the chat can use, with what each part costs per request:
- **The budget bar:** servers, built-in tools, skills and knowledge, from `chat.setup(id)` → `AgentRuntime.setup`.
  Token estimates are characters/4 of each tool definition and skill text. Tools marked `later` aren't loaded yet, so
  no count or total includes them: they show "when needed", and the Tools tile says how many are loaded.
- **The agent picker.** Set the chat up from a saved agent, or the default assistant. "Changed" shows when the
  chat differs from its agent in `AGENT_KEYS`.
- **Toggles:** web, subagents (and auto tiers), images, code intelligence, custom tools.
- **Drill-down views:**
  - **Skills:** Off / Auto / Always per skill, with tokens listed vs inlined.
  - **Servers:** per MCP server on/off, its tools, status.
  - **Tools:** per tool on/off, filter by on/off.
  - **Knowledge:** collections.
- Changes made here go through `chat.update(id, patch, {share: true})`, so they become the **shared setup** for
  other chats (see [chat](../chat/README.md)), except keys the chat's project decides.

The same views edit saved agents on the Agents page (`Target`/`Update` types).

## Files tab

- **Tree:** `panel.list(sessionId, dir)` → `listDir` (folders first). Hidden from the tree (`NOISE`):
  `node_modules`, `.git`, `dist`, `build`, `out`, `.next`, `.turbo`, `.venv`, `venv`, `__pycache__`, `target`,
  `.cache`, `coverage`.
- **Viewer:** `panel.read(sessionId, path)` → `readWorkspaceFile`:
  - text up to 1 MB, highlighted in CodeMirror (read-only);
  - images up to 5 MB as data URLs;
  - Markdown rendered.
- `inside(root, rel)` confines paths to the root.
- **Links from the chat.** `file-links.ts › filePathIn` recognises file paths in inline code, links and changed
  file lists (a folder in the path, or a known extension; never URLs or commands). Clicking one calls
  `openWorkspaceFile(path)`, which opens the viewer at that file (and line, if given).
- "Reveal" opens the file in the system file manager; "Copy path" copies it.

## Terminal tab

This is Cloth's only terminal (the bottom drawer is gone). **Ctrl+`**, **⌘J**, `/terminal` and Quick jump's
Terminal open or close it (`useHarness.requestToggleInspector('terminal')`).


- `TerminalService.create(target, {cols, rows})` spawns a PTY with `@lydell/node-pty` (ConPTY on Windows):
  - **Host:** PowerShell 7 (`pwsh.exe`) if installed, else Windows PowerShell; `$SHELL` on macOS and Linux.
    Started in the chat's folder.
  - **Container:** `docker exec -it -w /workspace -e TERM=xterm-256color cloth-<session> sh -c 'command -v bash && exec bash || exec sh'`.
    It keeps the container alive while open.
- **Scrollback:** 256 KB per terminal, kept in main (`buffer(id)`), so a remounted view and the agent's
  `terminal_read` see recent output.
- **Events** on `terminal`: `opened`, `data`, `exit`, `closed`. `terminal-tabs.ts › terminalsAfter` keeps the tab
  list in step.
- **Auto-start:** the first time the tab is shown and the chat has no terminals, a shell starts (`autoStart`).
  Closing the last one afterwards leaves the tab empty.
- **Background commands** the agent starts with `run_in_background` appear as extra tabs: output only, with a
  Stop button (`attach`).
- **Keys** (`clipboardKey`): on Windows and Linux, Ctrl+C copies when text is selected (or with Shift), otherwise it reaches the shell as an interrupt; Ctrl+V pastes. On macOS, Cmd+C / Cmd+V / Cmd+A. Terminals
  are killed with their chat (`killSession`) and at quit (`killAll`).

## Git tab

`GitPanel.tsx` + `PanelService` git methods + `git.ts`, which runs the real `git` CLI with timeouts.

### Repository picker

- `panel.gitRepos(sessionId)` finds every repository in the chat's folder: its own (`repoRoot`), and `.git`
  folders or files (submodules) up to **two levels down**.
- It skips build and dependency folders (`SKIP_DIRS`), takes at most 24, deduplicates by root, and reports for
  each: branch, change count, ahead and behind.
- The picker (`RepoBar`) switches between them. **All repositories** lists every repo's changes, grouped;
  clicking a file switches to that repo.
- The choice is remembered per chat in `localStorage 'cloth.git.repo.<id>'`.
- Every git call takes an optional `repo` (a path relative to the folder, confined with `inside`).

### Status

`gitStatus` parses `git status --porcelain=v2 --branch -z --untracked-files=all` (`parseStatus`) into staged, unstaged and untracked
files, plus branch and upstream with ahead and behind.

### Actions

| Action | Implementation |
|---|---|
| View diff | `gitDiff(root, file, staged)`: `git diff --no-color --no-ext-diff [--cached] -- path` (renames include the old path) |
| Stage / unstage | `git add -A -- paths` / `git restore --staged -- paths` (`git rm --cached` before the first commit) |
| Discard | `git restore --worktree -- paths` for tracked files; untracked files are deleted. The UI asks first |
| Commit | `git add -A` first when committing all, then `git commit -F -` with the message on stdin; returns the short hash |
| Generate message | `commitMessage`: `diffForMessage` (staged, or all) → the chat's model with `COMMIT_SYSTEM` (imperative subject of at most 72 characters, optional body) |
| History | `gitLog(root, 15)` |
| Push / pull | `git push`; when there's no upstream, `git push -u origin <branch>` / `git pull --ff-only` (2-minute timeouts) |
| Init | `gitInit(folder)` for a folder that isn't a repo yet |
| Branches | The branch name at the top opens a switcher. `gitBranches`: `git for-each-ref --sort=-committerdate` over `refs/heads` and `refs/remotes` (`parseBranches`): local branches, then remote ones with no local branch of that name (each remote's `HEAD` left out). Typing filters; Enter switches to an exact match or creates the branch |
| Switch | `gitSwitch(root, name, remote)`: `git switch <name>`; a remote branch switches to the local one of that name, else `git switch --track origin/<name>`. Uncommitted changes come along; when they would be overwritten, the error says to commit or discard them first |
| New branch | `gitCreateBranch(root, name)`: checked with `git check-ref-format --branch` and against existing branches, then `git switch -c <name>` from where you are |

The panel refreshes on chat `message` and `end` events, so changes the agent makes appear on their own.

## API (`panel.*`)

`list`, `read`, `absolute`, `openTerminal`, `gitStatus`, `gitRepos`, `gitInit`, `gitDiff`, `gitStage`,
`gitUnstage`, `gitDiscard`, `gitCommit`, `gitLog`, `gitPush`, `gitPull`, `gitBranches`, `gitSwitch`,
`gitCreateBranch`, `commitMessage`, and terminal
`write`/`resize`/`kill` (through the `terminals` namespace).

## Tests

`panel`, `panel-stack`, `terminals`, `file-links` and `setup-filter` (all `tests/<name>.test.ts`).
