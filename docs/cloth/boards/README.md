# Boards

A kanban of tickets that Cloth's agents move through stages:
1. **New**
2. **Requirements**: a planner writes them.
3. **Review**: a reviewer checks them against the goal.
4. **Building**: an implementer builds in its own worktree or copy.
5. **PR open / Ready**

Tickets come from one connected tracker (**Plane** or **Jira**), or from a **Cloth board** kept offline on this
computer.

## The page

- **Setup.** With no provider connected, the page is a four-step checklist (`pages/boards/Setup.tsx`), with a
  preview of the board's agent beside it (click its face for another look): GitHub (the
  `gh` CLI, signed in, or skipped), where tickets come from, the code folder, and **Cloth Agent**: the board's own
  agent, which you name and give a look. Cloth Agent is a saved agent with memory on, write access, the shell,
  web and knowledge; setup makes it the board's planner and implementer, and turns on pull requests when GitHub
  is signed in and the folder is a git repository. "Use Cloth's built-in agents instead" skips it. Setup stays
  open (`cloth.boards.setup` in local storage) until it's finished.
- **Empty board.** One action in the middle: Add a ticket.
- **Gathered** (the default layout): tickets as cards gathered in the centre, spreading as more arrive.
  **Columns** is the stage-by-stage alternative. The choice is kept in `cloth.boards.layout`.
- **Holographic cards** (`pages/boards/HoloCard.tsx`, `.holo-*` in `styles.css`): on the gathered board each card
  is full-art (`.holo-full`, `.foil-*`): the working agent's face (else the implementer's) fills a metallic card in
  the state's colour, with the title and merge-confidence score on glass at the top and the state, agent, checks and
  key at the bottom; a rainbow sheen and sparkles follow the pointer, with a slight tilt. Columns use the compact
  card. The state (`cardState` in `shared/boards.ts`) is **To
  do**, **Building**, **In review**, **Failing** or **Done**, from the agents' progress, else a linked PR. Cards
  show the PR's checks, review and merge confidence, and the working agent's face. Past 300 cards (`LIVE_LIMIT`)
  or with reduced motion, cards stay flat and still.
- **Ticket panel** (440 px), in tabs (arrow keys move between them):
  - **Overview:** the note, the goal, merge confidence (with "See what cost points"), and the agents' steps. A
    manual ticket shows its own controls here.
  - **Details** (`pages/boards/Details.tsx`): acceptance criteria, earlier specs, likely files and links, each
    marked *From the ticket*, *Inferred from …* or *Edited by you*. Edit any list; reset goes back to the ticket's or
    the inferred one. Then the requirements.
  - **Pull request** (when there is one or a linked PR): the merge-confidence ledger (`MergeLedger`: each signal,
    what it found and the points it cost; scores made before signals were saved show the score only), then checks
    and review. It opens first when the ticket needs you and has a PR.
  - **Activity** (local tickets with comments): the comments.
  - The actions sit in the panel's footer.

## Ticket details (`details.ts`)

`ticketDetails` fills the gaps in what the tracker says:

| Detail | From the ticket | Inferred from |
|---|---|---|
| Goal | the description (`goalOf`) | the title |
| Acceptance criteria | an "Acceptance criteria" section or a checklist | the requirements agent's requirements |
| Links | URLs in the description | |
| Earlier specs | | `docs/specs/<slug>` whose name or title shares keywords with the ticket |
| Likely files | | file names in the code folder that share keywords (tests and docs last) |

Your edits (`boards.details` in `kv`) win over both. The requirements agent gets the details (`detailsBrief`),
marked by where they came from.

## Pull requests

- **Agents' PRs.** `checkPrs` reads each PR's checks and review decision (`reviewOf`). On each new head commit the PR
  is scored with `mergeConfidence` in the background (`scorePr`), shown on the card and in the panel.
- **Linked PRs.** For tickets agents aren't working on, `linkPrs` lists the repository's open PRs (`gh pr list`)
  and links one whose title or branch names the ticket's key, with its checks and review.
- **Fixing failed checks** is off by default (`checkFixes` 0). Set it in Project settings to have an agent fix the
  PR's failing checks in its worktree and push, up to that many times. It never merges.
- **Answering PR comments** is on (`feedbackRounds` 3). New comments, reviews and inline review comments on a
  ticket's PR go to the implementer, which decides for each one: change the code (Cloth commits and pushes to the
  same PR), answer a question, explain why no change is needed, or hand it to you. The answers go on the ticket, and
  on the PR as one reply when **Reply on the pull request** is on (`prReplies`, off by default). **Answer comments** in the ticket panel reads every comment again.

## Code map

| File | Role |
|---|---|
| `src/main/boards/boards.ts` (1,300+ lines) | `BoardService`: connection, projects, settings, sync, the pipeline (`drive`: plan → review → build → PR, fix checks, auto-merge), apply and close |
| `src/main/boards/trackers.ts` | The `Tracker` interface; Plane (REST, HTML descriptions) and Jira (REST v3, ADF descriptions) clients; state mapping |
| `src/main/boards/local.ts` | The Cloth board: a tracker kept in `kv`, whose states are the stages themselves |
| `src/main/boards/copy.ts` | Building without git: copy the folder, snapshot hashes, work out changes, apply back safely |
| `src/shared/boards.ts` | Types (`TrackerKind`, `GitMode`, `STAGES`, `BoardProjectSettings`, `TicketPipeline`), labels, `goalOf` |
| `src/main/boards/details.ts` | Ticket details: what the tracker says, the gaps inferred (criteria, specs, files) |
| `src/renderer/src/pages/Boards.tsx` | The board UI: gathered or column layout, the ticket panel, connect, project settings, "Open in chat" |
| `src/renderer/src/pages/boards/` | `HoloCard` (the cards), `Details` (ticket details, linked PR, merge confidence), `Setup` (board setup and Cloth Agent) |
| `src/renderer/src/lib/tickets.ts` | Ticket progress, shared with Spec → Ship |

## Storage (`kv`)

| Key | Holds |
|---|---|
| `boards.connection` | The tracker connection: kind, URL, workspace; the token **encrypted** (base64). Empty for a Cloth board |
| `boards.project` | The selected tracker project |
| `boards.settings` | `BoardProjectSettings` per project |
| `boards.pipelines` | `TicketPipeline` per ticket handed to agents |
| `boards.links` | Chat project ↔ board project |
| `boards.details` | Your edits to tickets' details |

**The tracker stays the source of truth for tickets.** Cloth keeps only the pipeline state.

## Project settings (`BoardProjectSettings`)

| Setting | Default | Meaning |
|---|---|---|
| `repo` | none | The code folder the implementer works from (needed to build) |
| `stateMap` | `defaultStateMap` | Stage → tracker state id. Cloth boards map stages to themselves (`LOCAL_STATE_MAP`) |
| `git` | `none` | What finished work becomes: **none** (uncommitted, in its own worktree or copy, until you apply it), **commit** (a local branch, nothing pushed), **pr** (pushed and opened as a pull request with `gh`) |
| `trackerUpdates` | off | Let Cloth write to Plane or Jira (create tickets, move states, write requirements, comment). Off = the tracker is only read |
| `approveRequirements` | off | Stop after the review approves, so you check them before any code |
| `reviewRounds` | 2 (1–5) | Send-backs before the ticket waits for you |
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
- `overview()` returns columns and tickets for the UI.
- At most **2 tickets run at once** (`MAX_RUNNING`).

## The pipeline (`drive`)

A loop of at most 12 steps per ticket, each moving the tracker state first (`moveTo`, only with
`trackerUpdates`).

### 1. Requirements (`plan`)

The **planner** is a read-only agent (`ask` → `runtime.run` with `readScope`: read the repo, optionally research
on the web; 20 turns, 40 when researching).
- Input: the title, link, goal, the ticket text as written, and on a revision the reviewer's notes.
- Output (JSON): requirements, out of scope, research notes, assumptions, commit type and summary.
- With `trackerUpdates`, the ticket's description is rewritten as `## Goal / ## Requirements / ## Out of scope`
  (`describe`).
- `goalOf` reads the goal back out later.

### 2. Review (`review`)

The **reviewer**, also read-only, judges the requirements against the goal and the planner's research:
`{verdict: approve | revise, notes}`.
- **revise** goes back to Requirements, up to `reviewRounds`; then the ticket waits for you.
- **approve** goes to Build, or waits for you with `approveRequirements`.

### 3. Build (`build`)

- No code folder: the ticket waits ("Pick the code folder…").
- **Git repository:**
  - A worktree (`worktree`) on `boards/<key>` (or detached for `none`) from the current branch.
  - Dependencies installed in it (`installDeps`, `installCommand`: npm, pnpm or yarn by lockfile).
  - The **implementer** runs with write access and the command allowlist (`writeScope`, 80 turns), reporting
    `{summary, testing}`.
  - Then, depending on `git`:

    | Mode | Result |
    |---|---|
    | **none** | Changes stay in the worktree; status "needs you" with **Apply** |
    | **commit** | Squashed into one commit (`commitMessage`: conventional type + subject, ticket key) on the local branch; the worktree is removed |
    | **pr** | Push, then `gh pr create` (or update an existing PR) with `prTitle` `[Cloth][KEY] Title` and `prBody` (goal, requirements, out of scope, what was built, testing, files) |

- **Not a git repository** (`buildInCopy`): the implementer works on a **copy** (`copy.ts › copyFolder`, skipping
  installed and generated folders, with a file cap) with a SHA-1 snapshot.
  - `changesIn` lists what changed.
  - `applyCopy` writes it back, **refusing (and changing nothing) when the code folder changed the same files
    meanwhile**.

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
- A merged PR moves the ticket to the `merged` state, and it leaves the board.

### Controls

| Call | Does |
|---|---|
| `pause` / `resume` | Pause or resume a ticket |
| `stopAgents` | Abort its run |
| `fixChecks` | Run a fix now |
| `answerFeedback` | Read every comment and review on the PR again and answer them |
| `setGoal` | Change the goal (restarts from Requirements) |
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
| **Cloth board** | `localTracker(kv)`: projects and tickets in Cloth's storage; states `new`, `req`, `rev`, `build`, `pr`, `merged`, `cancelled`. Always writable |

## With chats

- **Linking a chat project.** `linkChatProject` links a chat project to a board project, so its board shows in
  the project's context.
- **Open in chat.** A ticket's "Open in chat" starts a chat in the linked project and leaves a prompt with the
  ticket (`lib/drafts.ts › leaveDraft`), which lands in the message box.
- **Spec → Ship.** Spec → Ship workflows show their tickets' progress (`lib/tickets.ts`); see
  [spec-to-ship](../spec-to-ship/README.md).

## Tests

`boards`, `board-details` and `tickets` (all `tests/<name>.test.ts`), with stub trackers and git.
