# Build mode and OpenSpec

Two chat modes that take a feature from an idea to committed code with documents, tests and proven checks.
- **Build mode** is Cloth's own staged workflow.
- **OpenSpec** mode drives the bundled OpenSpec CLI.

Build is picked from the Mode button in the message box; OpenSpec with `/openspec`, and a squad with `/squads`.

## Code map

| File | Role |
|---|---|
| `src/main/agent/workflow.ts` | Stage texts (`COMMON`, `STAGES`), `nextStage`, `docsOnly`/`isDocPath`, `workflowSection`, handover text, spec index line, findings log |
| `src/main/agent/chat-text.ts` | `autoAdvances`, `workflowReport` |
| `src/main/agent/chat.ts` | `startWorkflow`, `advanceWorkflow`, `handOver`, `workflowGates`, `indexSpec`, `logFindings`, the wrap-up commit in `run()`'s `finally` |
| `src/main/agent/tools.ts`, `finish-stage.ts` | `ask_questions`, `finish_stage` (its body in `finish-stage.ts`), `openspec`, `openspec_step` |
| `src/main/agent/gate.ts`, `src/shared/limits.ts` | The Done gate (`runGate`) and per-project limits (`.cloth/limits.json`) |
| `src/main/agent/worktrees.ts` | Worker worktrees: create, finish (commit and merge), park, copy working changes for verifiers, clean-up, final commits |
| `src/main/agent/checks.ts` | Verifier report format; see [agents-and-subagents](../agents-and-subagents/README.md) |
| `src/main/agent/openspec.ts` | Bundled CLI discovery (`sidecars/openspec`), `runOpenSpec`, `openspecSection`, `pausesBeforeApply` |
| `src/renderer/src/pages/chat/Workflow.tsx`, `SpecTab.tsx`, `OpenSpec.tsx` | Stage bar and cards, the side panel's Documents tab (Build mode view), the OpenSpec reader |
| `src/renderer/src/lib/stageGate.ts`, `stages.ts`, `tickets.ts` | Gate card logic, stage records, ticket progress (shared with Boards) |

## Build mode

One route for every change: **Grill** (settle the decisions and write the spec) → **Build** → **Review** → **Done**.
The main agent does the work itself; agents run only where they pay for themselves (parallel tickets, and two
independent checks in Review). This keeps it fast and token-lean: each stage's instructions are about 3.5–4.5k
characters, and a small change uses no worker at all.

### State (`SpecWorkflow`, on the chat)

`{ kind: 'spec-ship', stage, slug, autoContinue?, base?, refusals? }`

| Field | Meaning |
|---|---|
| `stage` | `grill → build → review → done` (`FLOW_STAGES`). `spec` and `tickets` survive only in older chats: they follow Grill's text and go on to Build |
| `slug` | The feature's folder name under `docs/specs/`, set when Grill finishes (it must: Grill writes the spec) |
| `autoContinue` | On unless switched off: Build goes on to Review, and a review with nothing left to fix to Done, without waiting. The spec always waits for the person |
| `base` | The commit Build started from; Review and the Done gate diff against it |
| `refusals` | How many times the Done gate refused `finish_stage` in this stage; cleared when the stage changes |

Older chats may still carry `route` or `approveSpec`; both are ignored.

### Documents it writes, in the chat's folder

| Path | What |
|---|---|
| `GLOSSARY.md` | Project terms (bold term, definition, "_Avoid_:" synonyms) |
| `docs/adr/NNNN-slug.md` + `docs/adr/README.md` | Decision records, only for hard-to-reverse, surprising, real trade-offs |
| `docs/specs/<slug>/mockup.html` | When the feature changes the UI: the main screens and states |
| `docs/specs/<slug>/spec.md` | Problem, Solution, acceptance criteria `AC-n` as Given / When / Then, Changes to earlier specs, Decisions, Testing seam, Out of scope, and a `- [ ] AC-n` checklist ticked during Build |
| `docs/specs/<slug>/as-built.md` | Written at the end of Build from the code: how it works, the files, types and functions it added or changed, an `\| AC \| implemented in \| tested by \|` table, and where it differs from the spec. Review updates it when a fix changes it. Shown as the **As built** tab |
| `docs/specs/<slug>/tickets/NN-slug.md` | Only when the work splits into parts that touch different files: What to build, Covers, Blocked by, checklist |
| `docs/specs/<slug>/log.md` | Decision log: `\| stage \| decision \| why \| evidence \|`, real decisions only, append-only |
| `docs/specs/README.md` | One line per spec; **Cloth** adds the line at Done (`indexSpec`) |
| `docs/specs/FINDINGS.md` | Each finished review's findings, so repeats across specs show (`logFindings`) |
| `docs/verify/README.md` | The verification guide: how to launch, drive and check the project. Build adds a short one when it's missing |

### Docs-only stage

During Grill (`docsOnly(w)`; also an older chat's Spec or Tickets), the chat may only write `GLOSSARY.md`,
`GLOSSARY-MAP.md` and `docs/**`, and may run no commands. Anything else throws `DOCS_ONLY_REFUSAL`. Command-type
custom tools are also withheld.

### The stages

The texts are in `workflow.ts` (`COMMON` plus one of `STAGES`) and adapt Matt Pocock's and pstack's skills, credited
in the file header. `COMMON` says: `finish_stage` ends a stage and Cloth starts the next; work alone and ask only for
product calls or irreversible steps; **never push or open a PR unless asked in this chat**; trust the handover; keep
command output small; where the documents live; and end every summary with "Assumed: …" and "Unverified: …".

#### Grill

- Reads the spec and ADR indexes and the glossary, then the files the request touches itself, in one call. Read-only
  scouts only for large areas whose files it can't name.
- Asks in **rounds** with `ask_questions`, only what changes the result and isn't settled by the request or the code.
  Each question has a title, context and a recommendation worded so "yes" accepts it. A fully specified request gets
  no round.
- Writes glossary terms, decision records (rarely) and, when the UI changes, `mockup.html`.
- Writes `spec.md`. Existing behaviour the change touches and that must keep working gets its own criteria, which
  Build pins with tests first (this replaces the old Preserve route). A bug is specified by its symptom.
- Cuts tickets only when the work splits into independent parts.
- Ends with `finish_stage({slug, summary, files})`; it's refused without a slug. The gate always waits for the person.

#### Build

- The main agent builds it, test first, one criterion at a time at the agreed seam; pinning criteria first.
- With tickets: one todo item per ticket ("Ticket 01: …"), and a worker per ticket, each in its **own git worktree**
  on a branch, merged back when it finishes, so independent tickets build in parallel. The documents are committed
  first (`commitWorkflowDocs`). Without tickets, no workers.
- A bug fix starts from one failing command on the exact symptom, then likely causes tested one at a time, then the
  regression test, then the fix.
- Runs the tests it touches as it goes and the full suite once; uses the change once through the real entry point.
- Last, writes `as-built.md` from the code as it now is, for someone maintaining it without the chat.
- Ticks the checklist (spec or tickets); `finish_stage` is refused while a ticket has unticked criteria and isn't
  listed in `unfinished`.

#### Review

Proves the change works, tries to break it, fixes what that proves, and reports. The main agent reads the spec and
the diff, then starts **two verifiers** (`task` with `kind: "check"`) in parallel, each in a throwaway copy with the
change as it stands:

| Check | Does |
|---|---|
| Spec | Drives every criterion through the real entry point; reports missing, different or untested ACs (split over two checks past about ten criteria) |
| Break | Inputs, states and sequences the ACs don't cover, plus what depends on what changed (callers, stored data, formats); for a bug fix, undoes the fix and confirms the regression test fails |

Meanwhile the main agent reviews the diff itself against the repo's documented standards and for duplication,
unclear names, unrequested work and code/spec drift (the `standards` axis; judgement calls).

- Only reproducible findings a real caller can reach count.
- Proven findings that break a criterion or working behaviour are fixed by the main agent (a large one by a worker):
  a failing regression test first, then the fix. It reruns those commands and the full suite itself. At most two
  rounds.
- `finish_stage({findings, rounds, attention, summary})`: each finding has its axis (`spec`, `break`, `standards`;
  `safety` only in older chats), must-fix, what, where, proof (command, observed, expected) and status. `attention`
  is the main agent's own note of weak evidence or gaps.

#### Done

Wrap-up from the handover (update earlier specs it changed, offer decision records, propose a fix for repeated
findings, report), then Cloth's own commit (below).

### Moving between stages

```mermaid
stateDiagram-v2
  [*] --> grill: startWorkflow
  grill --> build: OK (the spec)
  build --> review: auto
  review --> done: auto if nothing must be fixed, else OK
  done --> grill: startWorkflow again (next feature)
```

#### `startWorkflow(id, idea?)`

- Needs a folder.
- A chat that already finished a feature hands over a short note on the earlier one instead of its whole
  conversation (`nextFeatureNote`).
- Leaves Plan mode for the chat's access, because the documents need writing.
- Starts a run with a hidden `<workflow-stage name="grill">` note plus the idea, or a default prompt.

#### `finish_stage`

Records a `StageGate` on the tool trace. The UI shows a card: the spec after Grill (the glossary, decisions and
tickets stay in Documents), then summary, files, findings, rounds, attention, and the Done gate's problems and new ignore comments.

#### The Done gate (`gate.ts`)

When Build or Review finishes, `finish_stage` runs `runGate` on the whole change since `base`
(`git diff --name-only --relative <base>` plus untracked files):

1. **Rule problems.** The ast-grep rules run on each changed file at `base` and now (`changeProblems`). Matches
   are keyed by rule and matched text across all changed files, so code that moved between files is not new. A new
   `warning` or `error` refuses. A match on or under an `ast-grep-ignore` (or `ast-grep-ignore: <rule>`) line
   is skipped; ignores the change adds are listed on the card.
2. **Limits.** `hint` problems and file size (`size/max-lines`) are counted per file against
   `.cloth/limits.json` as it was at `base` (`overLimits`). A file with no entry starts at its count at
   `base`; new files at 0, and at `maxLines` (default 1,000, 0 turns it off) for size. A rule's total may move
   between changed files, so splitting a file passes; size may not move. When the gate passes it writes the lowered
   limits (`lowered`: never higher); when it refuses it puts back a limits file the agent changed. The wrap-up
   commit at Done includes it.
3. **Checks.** The folder's configured formatters and linters run on the changed files without fixing
   (`checkProblems`), whatever Code checks' `when` says. A tool that reports problems refuses; a missing or
   timed-out tool is noted. Container chats skip this step.

A refusal is a tool error listing the problems. After two refusals (`refusals`), the third call shows the card
with the problems instead, and `autoAdvances` stops. The person can ask for a fix or choose **Finish anyway**:
`advanceWorkflow` then appends the problems to the spec's `log.md`. The agent has no way to finish anyway.

#### Auto-advance

After a run ends, `autoAdvances(gate, flow)` decides whether to go on: after Build, and after a Review with no
must-fix findings left. Grill always waits, because its decisions and the spec are the person's. With
`autoContinue !== false` and no error, `advanceWorkflow` runs at once.

#### `advanceWorkflow(id)`

1. `nextStage(stage)`.
2. Entering Build records `base = git rev-parse --short HEAD`.
3. Entering Review lists changed files since `base`, plus untracked files marked "(new, uncommitted)".
4. **Handover.** `handOver` moves the whole conversation to the archive, which the chat still shows. The next run
   starts with `handoverText({slug, gates, said, base, changed, verifyGuide})` carried on its first message. This is
   how each stage starts with a fresh context.
5. Entering Done: index the spec and log the findings.
6. Run the stage with its note and default text. The stage is also told through the `workflow` system section
   (`workflowSection`), replaced whenever it changes.

#### Wrap-up at Done

In `run()`'s `finally`, when the stage is `done` and the chat is in `wrapping`:
1. `cleanupWorkflow` removes the feature's worktrees and worker branches. Branches deleted with unmerged work are
   noted in the log. Folders still in use are retried later.
2. `commitWorkflowFinish(workspace, slug, files)` commits the wrap-up's edits and every file the chat and its
   agents changed since Grill (`workflowFiles`, undone changes excluded).

Nothing is pushed.

#### Reports

`workflowReport` produces a `report` event when the workflow finishes, stops for the person, or fails. Main shows
it as a desktop notification when Cloth isn't in front.

### Worktrees (`worktrees.ts`)

| Function | Does |
|---|---|
| `createWorkerTree(workspace, dir, {slug, label, id, from?})` | `git worktree add` under `%TEMP%/cloth-worktrees` on a new branch from the current one. `from` continues a parked branch, merging the latest base in and reporting conflicts. Links `node_modules` so dependencies work |
| `finishWorkerTree(t, message)` | Commit the worker's changes, merge into the base branch, remove the tree; returns `{merged, files, error}` |
| `parkWorkerTree(t, message)` | On failure: commit what's there to its branch and keep it (`continueFrom`) |
| `copyWorkingChanges(t)` | For verifiers: copy the base folder's uncommitted and untracked files into the tree |
| `removeWorkerTree(t, dropBranch)` | Remove the tree (and its branch) |
| `cleanupWorkflow(workspace, slug)` | At Done: remove leftover trees and branches for the slug |
| `sweepLeftovers()` | Remove stray worktree folders from crashed runs |

A container chat or a folder that isn't a git repository has no worktrees. Workers then share the chat's folder,
and the tool result says so.

### In the UI

People see this mode as **Build**, in three steps: Spec (internally `grill`), Build and Review.

- **Steps card** (`BuildSteps.tsx`, `lib/buildSteps.ts`) where the Build starts in the transcript: the step it is on, whose turn it
  is, and **Documents**, which opens the side panel.
- **Strip** (`lib/strip.ts`) above the message box: Spec, You approve it, Build, Review, and You apply it when the chat runs in a
  container. Its arrow opens the stages and the toggle for auto-continue (`WorkBarBody`). Picking another mode stops the
  Build (`stopWorkflow`).
- **Cards:** question rounds (answer, accept recommendations), the spec card (title, summary, what is left
  out, **Open it all**, **See the screens**, **Approve and build**, **Ask for changes**), result cards, review
  findings with their proof, and the Done gate's problems left (Fix the problems / Finish anyway).
- **Documents tab** in the side panel (`SpecTab.tsx`), Build view: whether Build and Review run by themselves, and the feature's documents (spec, as built, tickets, mockup, log), read live
  from the folder.
- **Boards:** a Build mode chat's tickets show as cards with progress (`lib/tickets.ts › ticketProgress`); see
  [boards](../boards/README.md).

### Squads (experimental)

A chat can run Build mode with a **squad** (`SpecWorkflow.squadId`; Agents page › Squads › **Talk to squad**).
Each stage keeps its own instructions; the squad adds who is speaking and who leads (`squadSection` in
`shared/squads.ts`, sent with the workflow section, so it changes with the stage):

| Stage | Led by | Runs on the model of |
|---|---|---|
| Grill | product manager and business analyst ask (each question names who asks); UX writes the mockup; the tech lead writes the spec | tech lead, else product manager |
| Build | developer; UX checks the UI against the mockup | developer |
| Review | QA; security reviewer as one of the checks | QA |
| Done | product manager; release adds the changelog, migrations and rollback | product manager, else release |

The chat opens with the squad room (who is on the current stage, who's next); see
[agents-and-subagents](../agents-and-subagents/README.md#squads-experimental).

A role with no model of its own leaves the chat's model as it is. The leading roles' own instructions (editable on
each agent's page) are added under "Who leads now".

## OpenSpec mode

A chat runs OpenSpec end to end: Set up → Propose → Validate → Apply → Verify → Archive → Ship → Done.

### State (`OpenSpecRun`, on the chat)

`{ step, change, waitAfterPropose, awaitingReview?, proposalApproved?, tasks?: {done, total}, pr?, startedAt }`.

### The CLI

The OpenSpec CLI is staged into `sidecars/openspec` at build time (`scripts/stage-openspec.mjs`) and run on
Electron's own Node:
- `bundledOpenSpec()` finds the entry point.
- `runOpenSpec(cwd, args, signal, 5 min)` runs it.
- The agent is told never to install it.

### Tools

- `openspec`: run the CLI with arguments. Offered with a folder and no container.
- `openspec_step({step, change?, tasks?, pr?})`: report progress. The UI shows step cards, and the state is
  saved on the chat.

### What the agent is told

`openspecSection` sends a system section, replaced when the step changes, with the 7 numbered steps:
1. `init --tools none` if needed.
2. Read existing specs; map the code; `new change`; fetch every artifact's instructions in parallel; write the
   proposal, design, spec deltas and `tasks.md`.
3. `validate --strict`, at most two fix rounds.
4. Apply `tasks.md` with agents, ticking only checked tasks and reporting `tasks` progress.
5. Tests, build and a breaking check.
6. `archive -y`.
7. Ship: commit on branch `openspec/<name>`. **No push or PR** unless the person asked in this chat; then
   `gh pr create`, never merge.

### Pausing for review

With `waitAfterPropose`, reporting the `apply` step pauses the run (`pausesBeforeApply`). The person's next
message sets `proposalApproved` (in `ChatService.send`).

### OpenSpec reader

`OpenSpec.tsx` opens a change or spec as tabs: proposal, design, tasks, and each spec delta.

## Tests

`workflow`, `stageGate`, `stages`, `handover`, `worktrees`, `checks`, `reviewer`, `openspec`, `tickets`,
`gate`, `done-gate`, `limits` and `autopilot` (all `tests/<name>.test.ts`). `src/main/probe-specship.ts` is a live probe (`CLOTH_PROBE`) that drives
a whole workflow against a real model.
