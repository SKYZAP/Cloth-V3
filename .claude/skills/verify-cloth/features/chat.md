# Chat

Conversations with a model: new chat, a message box with slash commands, Mode / Permissions / folder / model menus, a progress strip, streamed
replies that cite knowledge sources, a chat list with filter, and (desktop) the side panel.

## Sub-features

- `new-chat` New chat opens an empty composer.
- `starting-points` it asks "What would you like done?" with four starting points.
- `default-background` the chat background (Crimson flow at 20%) shows without changing any setting.
- `project-group` (desktop) the sidebar shows one project at a time, with its branch; the switcher changes it.
- `folder-branch` (desktop) the folder and the branch or worktree are separate buttons under the message box.
- `send` a message streams a reply; with knowledge on it searches and cites sources.
- `persist` the chat is stored on the PC.
- `slash` typing `/` opens commands and skills.
- `composer-menus` Mode (Chat, Plan, Build) and Permissions (Manual, Auto, Private chat) menus open.
- `approvals-off` a Build with `Stop for approvals` off, in the strip, runs to Done without asking and leaves its files uncommitted;
  the side panel's Plan tab › Decisions (desktop) lists only the records that name this spec.
- `step-details` (desktop) a finished group says how long it took and how many steps failed; a failed command opens to a terminal card with the failing line in red.
- `current-step` (desktop) while a task list runs, the strip names only the current task, with its place in front (`2/3`); `Show the steps` lists them all.
- `stopped` (desktop) a reply you stop says `Stopped` in its stats line, with no failure card.
- `worktree-return` (desktop) a chat that leaves its worktree and comes back still has `Merge back`.
- `container-image` (desktop) the container image box refuses what is not an image name and says why.
- `plan-ready` (desktop) a plan shows on the message box; View Plan opens it in a window; it folds into the strip; Approve and start switches to Chat.
- `plans` (desktop) the side panel's Plan tab lists plans, builds, OpenSpec changes and specs by name, with this chat's work on a card at the top;
  each opens inside the panel with a back button, never in a pop-up.
- `top-bar` (desktop) the header has `Open sidebar` / `Close sidebar` at the far right, and `Chat actions` left of it holds Rename, Move to project, Show overview, Fullscreen and Archive;
  `+` in the message box (`Add files, folders and more`) lists Files and images, Folder, Skills and commands, Agents.
- `overview` (desktop) Show overview lists the files a chat changed, what it made, its checks and its sources, and nothing else.
- `pin` (desktop) a chat's menu has Pin; a pinned chat shows under Pinned at the top of the list; Unpin puts it back.
- `panel-files|terminal|git|agents|documents` side panel tabs (desktop). The sidebar terminal is the only terminal.
- `list-new-chat` (desktop) + beside the Chats title starts a chat; chat rows are 36 px tall.
- `chat-cost` the message box shows what the chat cost, left of the context ring (hidden on boxes under about 340 px).
- `filter` Filter chats narrows the list and clearing brings it back.
- `approval` (desktop) a command with two risks lists both; `Run only the safe part` runs just the start (not on Windows); `Deny` is one click.
  While it waits, an amber glow passes across the strip.
- `model-failed` (desktop) a failed model shows one plain card with the fix; the raw error is behind `Technical details`.
- `done-gate` (desktop) a Build that adds a rule problem is refused twice, the card shows Problems left,
  and Finish anyway starts Review and writes the problems to `log.md`.

## How to get to it (user POV)

- Sidebar › Chat (phones: Chat tab). `New chat` (red +). The message box is labelled `Ask anything`; its placeholder changes with what Cloth is doing.

## Driving it with journeys.mjs

Preconditions:

- Mock LLM provider added and default ([models](./models.md)); knowledge on (default) with the bundled examples.

- **New chat.** Tap `New chat`; textbox `Ask anything` appears.
- **Send.** Fill it with a unique question; tap `Send`; the `[role=log]` transcript gains the question and a reply ending "(mock-chat response)" with "1 source".
- **Persist.** `chat.list` returns at least one chat.
- **Slash.** Fill `/`; a menu with skills/commands appears; clear and Escape.
- **Menus.** `Mode:` and `Permissions:` buttons (match by aria-label prefix) open menus with Chat/Plan/Build and Manual/Auto/Private chat.
- **Approvals off.** On a temp git repo pick Build, turn the `Stop for approvals` switch on the strip off and send `Make order-search`:
  the mock LLM writes the spec, builds and reviews. The workflow reaches `done` and `git log` has only the first commit.
- **Step details.** In an Auto chat on a temp folder send `Run this command: node fail.js`; open `Worked for`, then `Ran`.
- **Current step.** In an Auto chat send `Make a to-do list, then wait: A; B; C`: the mock LLM writes the list with B in progress and waits 6 s.
  `section[aria-label=Progress]` has B and neither A nor C until `Show the steps` is tapped.
- **Stopped.** Send the same to-do message and tap `Stop` while the strip shows a step. The transcript has the line `Stopped` and no `[role=alert]`.
- **Worktree return.** On a temp git repo with a commit: `Branch: main` › `Worktrees` › `New worktree`; the button becomes `Worktree: cloth/chat/…`.
  Pick the `main` row there, then the `cloth/chat/` row; `Merge back` shows again.
- **Container image.** Make a chat with `container` set, open `Folder:`, tap `Change`, type `--privileged` in `Docker image` and press Enter: the reason shows and
  nothing is saved. `python:3.12` saves. No Docker needed.
- **Plan.** In a Plan chat send anything: the mock LLM calls `present_plan`. `section[aria-label="Plan ready"]` shows on the message box; `View Plan` opens a dialog, Escape closes it;
  `Fold the plan` leaves `section[aria-label=Progress]` with `Show the plan`; `Approve and start` leaves Plan mode.
- **Starting points.** `main` has the heading and the four cards. Don't tap the folder and files cards: they open native dialogs.
- **Project group.** `projects.create` (one with a git folder) and `chat.create` with its `projectId`, twice, reload. The `Project:` button opens the switcher; its `menuitemradio` rows pick a project.
  Only that project's `[data-chat-row]`s show, and `Other chats` holds the rest.
- **Folder and branch.** A chat on a temp folder has a `Folder:` button only. After `git init` and a commit, `Branch: main` shows; type a new name in its menu and press Enter. The folder menu has `Run commands in`.
- **Top bar.** `Chat actions` opens a menu with those items; `Open sidebar` (or `Close sidebar`) exists; `Add files, folders and more`
  opens the + menu. Don't tap `Files and images`: it opens a native dialog the harness can't close.
- **Overview.** In an Auto chat on a temp git repo whose `package.json` has a `test` script that prints `Tests  3 passed (3)`, send `Run this command: npm test`,
  then `Chat actions` › `Show overview`. `[role=region][aria-label="Chat overview"]` has `Changes` (with `Review 1 file`) and `Checks` (`3 passed`), and no other section.
- **Pin.** Fire `contextmenu` on the open chat's row (`[aria-current=page][data-chat-row]`), choose `Pin`; it shows in
  `section[aria-label=Pinned]` and `chat.list` has `pinnedAt`; do the same on the pinned row and choose `Unpin`.
- **Side panel.** `Open sidebar` in the top bar, then Files, Terminal, Changes, Agents and Plan each become the selected tab in
  `[role=tablist][aria-label="Inspector views"]`; a tab that isn't open is added from `Open new tab` (desktop only).
- **Approval.** In a Manual chat on a temp folder send `Run this command: mkdir made && npm install ./cloth-nowhere && git push`
  (the mock LLM calls the shell with it). The card says `that does 2 things`; the safe part makes `made` only. Send another and tap `Deny`: the
  `Denied.` row appears and nothing ran.
- **Plans.** In a chat on a temp folder with older `docs/specs/*`, `docs/adr`, `GLOSSARY.md` and `openspec/`, open the Plan tab. Rows are `[data-item="<kind>:<id>"]`
  (`plan:`, `build:`, `change:`, `spec:`); the chat's own running Build is `build:` with no id. Open one, a ticket, then each row under `Documents`;
  `All plans` goes back. OpenSpec rows come last: its CLI takes a second or two.
- **Failed model.** Send `Fail with 401: mock key refused`; the mock answers with that status.
- **Done gate.** Make a temp git repo with an ast-grep `no-console` warning rule, commit, add a `console.log`.
  Create a chat on it (`chat.create`), set `workflow` to Build with `base`, open it with Quick jump, send `Build it`.
  The mock LLM calls `finish_stage` until the card shows `Problems left`; tap `Finish anyway`; the workflow reaches
  `review` and the spec's `log.md` has a `Finished anyway` line.
- **Filter.** Phones: Back to the list first. Desktop: the `Filter chats` button above the Chats list shows the box. `Filter chats` = `zzzz-no-match` hides every stored title; clearing shows them again.

## Gotchas

- On phones the list is hidden while a conversation is open; Back shows it.
- On phones the Mode and Permissions buttons always show their names; below 440 px they drop their icons and the context ring its number. The model name still truncates.
- `Send` becomes `Stop` only while Cloth is working. With text typed, `Send when done` also shows, so match `Send` exactly.
- The reply's stats line wraps between items, never inside one.
- AI chat titles come from the mock LLM and look odd.
