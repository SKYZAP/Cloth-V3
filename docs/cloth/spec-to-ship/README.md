# Spec → Ship and OpenSpec

Two chat modes that take a feature from an idea to committed code with documents, tests and proven checks.
- **Spec → Ship** is Cloth's own staged workflow.
- **OpenSpec** mode drives the bundled OpenSpec CLI.

Both are picked from the mode switch in the composer bar (Chat / Spec → Ship / OpenSpec).

## Code map

| File | Role |
|---|---|
| `src/main/agent/workflow.ts` | Stage texts (`COMMON`, `STAGES`), routes, `nextStage`, `docsOnly`/`isDocPath`, `workflowSection`, handover text, spec index line, findings log |
| `src/main/agent/chat.ts` | `startWorkflow`, `advanceWorkflow`, `handOver`, `workflowGates`, `autoAdvances`, `workflowReport`, `indexSpec`, `logFindings`, the wrap-up commit in `run()`'s `finally` |
| `src/main/agent/tools.ts` | `ask_questions`, `finish_stage`, `openspec`, `openspec_step` |
| `src/main/agent/worktrees.ts` | Worker worktrees: create, finish (commit and merge), park, copy working changes for verifiers, clean-up, final commits |
| `src/main/agent/checks.ts` | Verifier report format; see [agents-and-subagents](../agents-and-subagents/README.md) |
| `src/main/agent/openspec.ts` | Bundled CLI discovery (`sidecars/openspec`), `runOpenSpec`, `openspecSection`, `pausesBeforeApply` |
| `src/renderer/src/pages/chat/Workflow.tsx`, `SpecTab.tsx`, `OpenSpec.tsx` | Stage bar and cards, the Spec side panel tab, the OpenSpec reader |
| `src/renderer/src/lib/stageGate.ts`, `stages.ts`, `tickets.ts` | Gate card logic, stage records, ticket progress (shared with Boards) |

## Spec → Ship

### State (`SpecWorkflow`, on the chat)

`{ kind: 'spec-ship', stage, slug, route?, autoContinue?, approveSpec?, base? }`

| Field | Meaning |
|---|---|
| `stage` | `grill → spec → build → review → done`. `tickets` survives only in old chats, where it behaves like `spec` |
| `slug` | The feature's folder name under `docs/specs/`, set once a spec or mockup is written |
| `route` | `quick` (Grill writes a short spec, no tickets: Grill → Build → Review), `standard` (all stages), `preserve` (Standard, with today's behaviour pinned by tests first). Chosen by the agent at Grill; the person can overrule |
| `autoContinue` | On unless switched off: go to the next stage without waiting when nothing needs the person |
| `approveSpec` | Stop for an OK on the spec and tickets even when auto-continuing |
| `base` | The commit Build started from; Review diffs against it |

### Documents it writes, in the chat's folder

| Path | What |
|---|---|
| `GLOSSARY.md` | Project terms (bold term, definition, "_Avoid_:" synonyms) |
| `docs/adr/NNNN-slug.md` + `docs/adr/README.md` | Decision records, only for hard-to-reverse, surprising, real trade-offs |
| `docs/specs/<slug>/mockup.html` | When the feature changes the UI: all main screens and states |
| `docs/specs/<slug>/spec.md` | Problem, Solution, acceptance criteria `AC-n` as Given / When / Then, Changes to earlier specs, Decisions, Testing seam, Out of scope |
| `docs/specs/<slug>/tickets/NN-slug.md` | Vertical slices in dependency order: What to build, Covers (AC numbers), Blocked by, checklist |
| `docs/specs/<slug>/log.md` | Decision log: `\| stage \| decision \| why \| evidence \|`, append-only |
| `docs/specs/README.md` | One line per spec; **Cloth** adds the line at Done (`indexSpec`) |
| `docs/specs/FINDINGS.md` | Each finished review's findings, so repeats across specs show (`logFindings`) |
| `docs/verify/README.md` | The verification guide: how to launch, drive and check the project (the `verify-guide` skill has its format) |

### Docs-only stages

Until Build (`docsOnly(w)`: grill, spec, tickets), the chat may only write `GLOSSARY.md`, `GLOSSARY-MAP.md` and
`docs/**`, and may run no commands. Anything else throws `DOCS_ONLY_REFUSAL`. Command-type custom tools are also
withheld.

### The stages

The texts are in `workflow.ts` and adapt Matt Pocock's and pstack's skills, credited in the file header. Every
stage gets `COMMON`:
- `finish_stage` ends a stage, and Cloth starts the next one;
- work alone, ask the person only for product calls or irreversible steps;
- **never push or open a PR unless asked in this chat**;
- keep the decision log;
- each stage starts fresh from a handover;
- keep command output small;
- end every summary with "Assumed: …" and "Unverified: …".

#### Grill

- The agent picks the route and maps the code with read-only agents.
- It asks in **rounds** with `ask_questions`. Each question has a title, context and a recommendation worded so
  "yes" accepts it. Only questions whose prerequisites are answered go in a round.
- It writes glossary terms and decision records as they settle, and a mockup when the UI changes.
- On the Quick route it writes the spec here; a bug is specified by its symptom.
- It ends with `finish_stage({route, summary, files, slug?})`.

#### Spec

- Writes `spec.md` from what was settled, in one to two pages, with no code or paths.
- Then cuts the tickets in the same stage, so the person approves both together.

#### Build

- One todo item per ticket ("Ticket 01: …").
- Workers each get their **own git worktree** on a branch, merged back when they finish, so independent tickets
  build in parallel. The documents are committed first (`commitWorkflowDocs`).
- Note the project's checks first; run tests as you go and the full suite at the end; exercise the change once
  through the real entry point.
- Bug fixes follow a 6-step diagnosis: a red feedback loop, shrink it, ranked causes with predictions, test one at
  a time with tagged logs, a regression test at a real seam, then clean up.

#### Review

Proves the change works, tries to break it, fixes what that proves, and reports. The checks are **verifiers**
(`task` with `kind: "check"`), each in a throwaway copy with the change as it stands:

| Axis | Who | Checks |
|---|---|---|
| Spec | verifiers, one per group of criteria | Each AC driven through the real entry point; missing, different or untested ACs |
| Break | 1–2 adversaries | Inputs, states, timing and sequences the ACs don't cover |
| Safety | verifier (Standard and Preserve) | The facts the change's safety rests on, beyond the diff (callers, stored data, wire formats) |
| Standards | read-only reviewer | Documented repo standards, project checks no worse, Fowler smells, scope creep, code vs spec drift; judgement calls |

- Only reproducible findings count.
- Proven findings that change behaviour go to operator workers, who turn the finding's command into a failing
  regression test first, then fix.
- A second-opinion scout reads the log and findings and flags weak evidence (`attention`).
- `finish_stage({findings, rounds, attention, summary})`: each finding has its axis, must-fix, what, where, proof
  (command, observed, expected) and status.

#### Done

Wrap-up, then Cloth's own commit (below).

### Moving between stages

```mermaid
stateDiagram-v2
  [*] --> grill: startWorkflow
  grill --> spec: OK (standard, preserve)
  grill --> build: OK (quick)
  spec --> build: auto, or OK if approveSpec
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

Records a `StageGate` on the tool trace. The UI shows a gate card: summary, route, files, findings, rounds,
attention.

#### Auto-advance

After a run ends, `autoAdvances(gate, flow)` decides whether to go on. It does when:
- the spec stage finished and `approveSpec` isn't set;
- Build finished;
- Review finished with no must-fix findings left.

Grill always waits, because its decisions are the person's. With `autoContinue !== false` and no error,
`advanceWorkflow` runs at once.

#### `advanceWorkflow(id)`

1. `nextStage(stage, route)`.
2. Entering Build records `base = git rev-parse --short HEAD`.
3. Entering Review lists changed files since `base`, plus untracked files marked "(new, uncommitted)".
4. **Handover.** `handOver` moves the whole conversation to the archive, which the chat still shows. The next run
   starts with `handoverText({route, slug, gates, said, base, changed, verifyGuide})` carried on its first
   message. This is how each stage starts with a fresh context.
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

- **Stage bar** (`Workflow.tsx`): Grill, Spec, Build, Review, Done, with the route. Toggles for auto-continue and
  approve-spec, and Stop (`stopWorkflow`).
- **Cards:** question rounds (answer, accept recommendations), stage gates (Approve / Revise / Fix), and review
  findings with their proof.
- **Spec tab** in the side panel (`SpecTab.tsx`): the feature's documents (spec, tickets, mockup, log), read live
  from the folder.
- **Boards:** a Spec → Ship chat's tickets show as cards with progress (`lib/tickets.ts › ticketProgress`); see
  [boards](../boards/README.md).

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

`workflow`, `stageGate`, `stages`, `handover`, `worktrees`, `checks`, `reviewer`, `openspec`, `tickets` and
`autopilot` (all `tests/<name>.test.ts`). `src/main/probe-specship.ts` is a live probe (`CLOTH_PROBE`) that drives
a whole workflow against a real model.
