# Boards

A kanban of tickets that Cloth's agents work on. A ticket goes through the same workflow as Build mode in a chat,
[Spec → Ship](../spec-to-ship/README.md): **Spec**, **Build**, **Review**, **Ready** (`TICKET_STEPS`), from start to
finish on its own. With **Stop for approvals** on, **You approve it** comes after Spec. The spec with its state machine, the questions, what was built, the findings and the changed files
are kept on the ticket.

Tickets come from a **Cloth board** kept offline on this computer, or from **Plane** or **Jira**. All three can be set up
at once; the page shows one board at a time.

## The page

- **Setup** (`pages/boards/Setup.tsx`), while there is no board, or a new one has no folder and no tickets:
  1. **Your code:** a folder you used before, or another one. Plane or Jira can be connected here. Continue opens a
     Cloth board named after the folder.
  2. **Your agent:** a name and a look. It becomes a saved agent with memory, write access, the shell, web and
     knowledge, and the board's planner and implementer. When the folder uses git, pull requests can be turned on
     (needs the `gh` CLI signed in).
  3. **First ticket** (Cloth boards): your own words or a suggestion. **Start work** hands it to the agent.
- **Sample** (`shared/board-sample.ts`, `main/boards/sample.ts`, `pages/boards/Sample.tsx`): **Look at a sample
  first** opens a fresh one. No agent runs and no file changes: working tickets move on a timer. It lives in
  `boards.sample` in `kv`. Anyone who has, or had, a board never gets it: a closed Cloth board offers **Open my
  board**.
- **Board** (`pages/boards/Columns.tsx`): **To do**, **Working**, **Needs you** and **Done** (`boardColumn` in
  `shared/boards.ts`). A card shows the title, who works on it, one line of status (`ticketSub`) and one button:
  Start, or what it needs from you (`askWord`). Done shows the latest 20 (`overview().done`). The list view shows the
  same groups in rows and is kept in `cloth.boards.view`. The board's name in the header opens a list of every
  board with where it is from (Local, Plane or Jira) and switches to the one you pick. The header also searches titles, keys and
  branches.
- **Ticket drawer** (`pages/boards/Ticket.tsx`), opening on what needs you:
  - **Ticket:** the agent's questions (each with its suggestion picked), the goal, what you said, the details, and the
    activity.
  - **Spec:** the state machine drawn, the spec, and what was built.
  - **Changes:** each changed file with its diff, code first and older `docs/specs` files last.
  - **Review:** the pull request's checks and merge confidence, then the findings and what the build and review did.
  - The footer holds the next step: Start, Pause, Resume, Approve and build, Send back (with a note), Finish anyway,
    Approve, or Open the pull request. The rest is in the menu at the top.
- **Done tickets** (`pages/boards/Done.tsx`) open on their spec and state machine, with a link to the pull request or
  the tracker's ticket.
- **Board settings** (`pages/boards/Settings.tsx`), a drawer: folder, agent, pull requests, where tickets come from,
  reviews and retries, commands, name and key, and for Plane and Jira whether Cloth updates them and which state each
  stage uses.

## Ticket details (`details.ts`)

`ticketDetails` fills the gaps in what the tracker says:

| Detail | From the ticket | Inferred from |
|---|---|---|
| Goal | the description (`goalOf`) | the title |
| Acceptance criteria | an "Acceptance criteria" section or a checklist | the spec's acceptance criteria |
| Links | URLs in the description | |
| Earlier specs | | `<specs>/<slug>` whose name or title shares keywords with the ticket |
| Likely files | | file names in the code folder that share keywords (tests and docs last) |

The spec's criteria win over the tracker's, and your edits (`boards.details` in `kv`) win over both. The agent that
writes the spec gets the details (`detailsBrief`), marked by where they came from.

## Pull requests

- **Agents' PRs.** `checkPrs` reads each PR's checks and review decision (`reviewOf`). On each new head commit the PR
  is scored with `mergeConfidence` in the background (`scorePr`), shown in the ticket's Review tab.
- **Linked PRs.** For tickets agents aren't working on, `linkPrs` lists the repository's open PRs (`gh pr list`)
  and links one whose title or branch names the ticket's key, with its checks and review.
- **Fixing failed checks** is off by default (`checkFixes` 0). Set it in board settings to have an agent fix the
  PR's failing checks in its worktree and push, up to that many times. It never merges.
- **Answering PR comments** is on (`feedbackRounds` 3). New comments, reviews and inline review comments on a
  ticket's PR go to the implementer, which decides for each one: change the code (Cloth commits and pushes to the
  same PR), answer a question, explain why no change is needed, or hand it to you. The answers go on the ticket, and
  on the PR as one reply when **Reply on the pull request** is on (`prReplies`, off by default). **Answer the PR comments** in the ticket's menu reads every comment again.

## Code map

| File | Role |
|---|---|
| `src/main/boards/boards.ts` | `BoardService`: connection, projects, settings, sync, the pipeline (`drive` → `step`), PRs, apply and close |
| `src/main/boards/hub.ts` | `BoardHub`: one `BoardService` for each tracker, and which one is showing. Work on the others carries on |
| `src/main/boards/connections.ts` | The saved boards: each tracker's connection, its projects and the one chosen last |
| `src/main/boards/project-settings.ts` | A board's settings: defaults and limits |
| `src/main/boards/ship.ts` | Runs one Spec → Ship stage for a ticket (`runStage`) and reads the spec: criteria, scope, state machine |
| `src/main/boards/changes.ts` | The changed files and diffs of a ticket's worktree, branch or copy |
| `src/main/boards/report.ts` | Commit messages, PR titles and descriptions, reading checks and logs |
| `src/main/boards/trackers.ts` | The `Tracker` interface; Plane (REST, HTML descriptions) and Jira (REST v3, ADF descriptions) clients; state mapping |
| `src/main/boards/local.ts` | The Cloth board: a tracker kept in `kv`, whose states are the stages themselves |
| `src/main/boards/copy.ts` | Building without git: copy the folder, snapshot hashes, work out changes, apply back safely |
| `src/shared/boards.ts` | Types (`TrackerKind`, `GitMode`, `STAGES`, `BoardProjectSettings`, `TicketPipeline`), labels, `goalOf` |
| `src/main/boards/details.ts` | Ticket details: what the tracker says, the gaps inferred (criteria, specs, files) |
| `src/renderer/src/pages/Boards.tsx` | Picks setup, sample or board, and holds the board's header, menus and drawers |
| `src/renderer/src/pages/boards/` | `Setup`, `Sample`, `Columns`, `Ticket`, `Settings`, `NewTicket`, `ConnectForm`, `Details`, `parts` (shared pieces) and `ticketText` (the words on cards) |
| `src/shared/tickets.ts` | Ticket progress, shared with Build mode |

## Storage (`kv`)

| Key | Holds |
|---|---|
| `boards.connections` | Each tracker that is set up: its connection (kind, URL, workspace; the token **encrypted**, base64), its projects and the one chosen last |
| `boards.connection` | The connection of the board that is showing |
| `boards.project` | The selected project from before boards could be switched; read once and moved to `boards.connections` |
| `boards.settings` | `BoardProjectSettings` per project |
| `boards.pipelines` | `TicketPipeline` per ticket handed to agents |
| `boards.links` | Chat project ↔ board project |
| `boards.docs` | Each ticket's spec, state machine and as-built text |
| `boards.details` | Your edits to tickets' details |

**The tracker stays the source of truth for tickets.** Cloth keeps only the pipeline state.

## Board settings (`BoardProjectSettings`)

| Setting | Default | Meaning |
|---|---|---|
| `repo` | none | The code folder the implementer works from (needed to build) |
| `stateMap` | `defaultStateMap` | Stage → tracker state id. Cloth boards map stages to themselves (`LOCAL_STATE_MAP`) |
| `git` | `none` | What finished work becomes: **none** (uncommitted, in its own worktree or copy, until you apply it), **commit** (a local branch, nothing pushed), **pr** (pushed and opened as a pull request with `gh`) |
| `trackerUpdates` | off | Let Cloth write to Plane or Jira (create tickets, move states, write the spec, comment). Off = the tracker is only read |
| `approvals` | off | **Stop for approvals**. On: the agent may ask questions, the spec waits for you before any code, and so do problems a review leaves open. Off: nothing waits until the work is finished |
| `reviewRounds` | 2 (1–5) | Builds that may end with open must-fix findings before the ticket waits for you (`approvals`), or finishes with them listed |
| `checkFixes` | 0 (0–5) | Fixes an agent pushes for failing PR checks before handing over |
| `feedbackRounds` | 3 (0–5) | Rounds of answering new PR comments and reviews before handing over; 0 turns it off |
| `prReplies` | off | Post the agent's answers to PR comments as a reply on the PR from your GitHub account |
| `autoMerge` | off | Experimental: merge once checks pass and the code review approves (needs `pr`) |
| `agents` | none | Saved agents to use as planner, reviewer and implementer (default: the default model with built-in roles) |
| `commands` | `npm test`, `npm run`, `npx tsc`, `npx vitest`, `pnpm test`, `pnpm run`, `yarn test` | Command prefixes the implementer may run, unattended. Package install and view commands are always allowed. Bare `node` is deliberately excluded (`node -e` runs anything) |

## Sync

- `start()` syncs every 60 s (`SYNC_MS`), and also on demand.
- `sync()` reads the selected project's tickets (`RawTicket`), PR states (`checkPrs`) and pipelines, and emits
  `boards`.
- `overview()` returns open tickets, the latest finished ones and the settings for the UI.
- At most **2 tickets run at once** (`MAX_RUNNING`).

## The pipeline (`drive`)

A loop of at most 12 steps per ticket, each moving the tracker state first (`moveTo`, only with `trackerUpdates`).
Every step runs in the ticket's own place, made once by `workspace()`: a **worktree** on `boards/<key>` (detached for
`none`) in a git repository, or a **copy** of the folder without git (`copy.ts`, with a SHA-1 snapshot). Without a code
folder the ticket waits.

`runStage` (`ship.ts`) runs the Build mode stage with its own prompts, tools and Done gate, plus `TICKET_NOTE`: nobody
is watching, and never commit. With `approvals` on, `ANSWERS_NOTE` adds that `ask_questions` reaches the person on the
ticket; off, both question tools are withheld. An agent that stops early is told what is missing, up to 3 tries.
After each stage the ticket's documents are read into `boards.docs`, so they stay when the worktree is gone.

| Step | Stage | Agent | Ends with |
|---|---|---|---|
| **Spec** (`req`) | `grill`, no shell | planner | Questions for you, or `<specs>/<slug>/spec.md`. With `approvals` it waits for **Approve and build**. The acceptance criteria become the ticket's requirements; with `trackerUpdates` the spec goes into the tracker's ticket, with the state machine as a list of moves |
| **Build** (`build`) | `build` | implementer | Changed files (dependencies are installed first by lockfile) and `as-built.md` |
| **Review** (`rev`) | `review` | reviewer | Findings. Open must-fix findings go back to Build up to `reviewRounds`, then the ticket waits for you, or goes on with them listed when `approvals` is off |

Then `deliver` lists the spec in `<specs>/README.md`, logs the findings in `<specs>/FINDINGS.md` (`<specs>` is `~/.cloth/<project>/specs`, outside the code folder, so a pull request never has the spec's files), and by `git`:

| Mode | Result |
|---|---|
| **none** | Changes stay in the worktree or copy until you **Approve**, whatever `approvals` says |
| **commit** | One commit (`commitMessage`) on the local branch; the worktree is removed |
| **pr** | Push, then `gh pr create` (or update an existing PR) with `prTitle` and `prBody` (goal, criteria, state machine, what was built, testing, files) |

`applyCopy` **refuses (and changes nothing) when the code folder changed the same files meanwhile**.

The ticket's note and the pull request's **Still open after review** list what the review left open, and `autoMerge` leaves
such a pull request to you.

Tickets that were being checked or built before this flow start again at Spec, paused.

### 4. PR open

`checkPrs` reads each PR's checks (`gh pr view --json statusCheckRollup`).
- **Comments and reviews** (`respond`, `main/boards/feedback.ts`): each poll reads the PR's comments and reviews
  (`gh pr view --json comments,reviews`) and, after a new review, its inline comments (`gh api …/pulls/N/comments`).
  - Only people who can write to the repository count (`OWNER`, `MEMBER`, `COLLABORATOR`): anyone else's comment
    could steer an agent that has write access and a shell. Cloth's own replies carry `<!-- cloth:pr-reply -->` and
    are skipped.
  - `pr.feedbackAt` is how far it has read. New PRs start when they open; PRs opened before this start at the first
    poll, so old threads aren't answered (use **Answer comments** for those).
  - The implementer gets the ticket, the new comments with ids, and the earlier ones for context, and ends with a
    reply per comment (`changed`, `no change`, `answered`, `needs you`). Changes are committed and pushed; the
    answers are noted on the ticket, and posted on the PR as one reply when `prReplies` is on. A `needs you` answer, or none at all, leaves the ticket waiting for you.
  - Up to `feedbackRounds` rounds a PR (`pr.responses`); then new comments only make the ticket wait for you.
- **Failing checks:** `fix` downloads the failed jobs' logs (`checkLogs`, `cleanLog`), gives them to an
  implementer in the worktree to fix and push, up to `checkFixes` times; then it hands over to you.
- `tryAutoMerge` merges when checks pass and the review approves (experimental).
- A merged PR moves the ticket to the `merged` state, and it goes to Done.

### Controls

| Call | Does |
|---|---|
| `pause` / `resume` | Pause or resume a ticket. Resume also approves a waiting spec, accepts the suggestions for open questions, or finishes with the problems left |
| `answer` | Your answers to the questions; a blank one accepts the suggestion |
| `sendBack` | Your note: back to Spec while the spec waits, otherwise back to Build |
| `docs` / `changes` | The ticket's documents, and its changed files with diffs |
| `stopAgents` | Abort its run |
| `fixChecks` | Run a fix now |
| `answerFeedback` | Read every comment and review on the PR again and answer them |
| `setGoal` | Change the goal (starts again from Spec) |
| `applyChanges` | `none` mode: copy the worktree's or copy's changes into the code folder; `commit` mode: merge the branch |
| `finish` | Mark done; `close` comments on the ticket and removes the worktree |
| `closeTicket` / `deleteTicket` | Close or delete |
| `createTicket` | Create in the tracker or on the Cloth board |

## Trackers

`Tracker` covers: list projects, states and tickets; create tickets; set state, description and comment; create,
rename and delete projects.

| Kind | Details |
|---|---|
| **Plane** | REST with an API key. Descriptions are HTML (`textToHtml`/`htmlToText`). `projectIdentifiers` suggests ticket key prefixes |
| **Jira** | REST v3, email + API token. Descriptions in Atlassian Document Format (`textToAdf`/`adfToText`) |
| **Cloth board** | `localTracker(kv)`: projects and tickets in Cloth's storage; states `new`, `req`, `build`, `rev`, `pr`, `merged`, `cancelled`. Always writable |

## With chats

- **Linking a chat project.** `linkChatProject` links a chat project to a board project, so its board shows in
  the project's context.
- **Open in chat.** A ticket's **Open in a chat** starts a chat in the linked project and leaves a prompt with the
  ticket (`lib/drafts.ts › leaveDraft`), which lands in the message box.
- **Build mode.** Build mode workflows show their tickets' progress (`shared/tickets.ts`); see
  [spec-to-ship](../spec-to-ship/README.md).

## Tests

`boards`, `boards-ship`, `board-details`, `board-sample` and `tickets` (all `tests/<name>.test.ts`), with stub trackers and git.
