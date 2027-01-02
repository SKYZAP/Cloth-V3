# Build mode and OpenSpec

Two chat modes that take a feature from an idea to finished code with documents, tests and proven checks.
- **Build mode** is Cloth's own staged workflow.
- **OpenSpec** mode drives the bundled OpenSpec CLI.

Build is picked from the Mode button in the message box; OpenSpec with `/openspec`, and a squad with `/squads`.
Build also runs in the VS Code panel ([vscode](../vscode/README.md#building-a-feature)).

## Code map

| File | Role |
|---|---|
| `src/main/agent/workflow.ts` | Stage texts (`COMMON`, `STAGES`), `nextStage`, `docsOnly`/`isDocPath`, `workflowSection`, handover text, spec index line, findings log |
| `src/main/agent/specs.ts` | Where a project's specs live, and finding its verification skill |
| `src/main/agent/stage-facts.ts` | What a stage starts from (base, changed files, verification skill) and what is written down when one ends |
| `src/main/skills/pstack.ts` | The two pstack skills Build uses |
| `src/main/agent/chat-text.ts` | `autoAdvances`, `workflowReport` |
| `src/main/agent/chat.ts` | `startWorkflow`, `advanceWorkflow`, `handOver`, `workflowGates`, `setWorkflowAutonomous` |
| `src/main/agent/tools.ts`, `finish-stage.ts` | `ask_questions`, `finish_stage` (its body in `finish-stage.ts`), `openspec`, `openspec_step` |
| `src/main/agent/gate.ts`, `src/shared/limits.ts` | The Done gate (`runGate`) and per-project limits (`.cloth/limits.json`) |
| `src/main/agent/worktrees.ts` | Worker worktrees: create, finish (bring the changes back), park, clean-up |
| `src/main/agent/checks.ts` | Verifier report format; see [agents-and-subagents](../agents-and-subagents/README.md) |
| `src/main/agent/openspec.ts` | Bundled CLI discovery (`sidecars/openspec`), `runOpenSpec`, `openspecSection`, `pausesBeforeApply` |
| `src/renderer/src/pages/chat/Workflow.tsx`, `OpenSpec.tsx` | Stage cards, the OpenSpec progress and step cards. The documents are read in the [side panel's Plan tab](../side-panel/README.md#plan-tab) |
| `src/renderer/src/lib/stageGate.ts`, `stages.ts`, `tickets.ts` | Gate card logic, stage records, ticket progress (shared with Boards) |

## Build mode

One route for every change: **Grill** (settle the decisions and write the spec) → **Build** → **Review** → **Done**.
The main agent does the work itself; agents run only where they pay for themselves (parallel tickets, and two
independent checks in Review). This keeps it fast and token-lean: each stage's instructions are about 3.5–4.5k
characters, and a small change uses no worker at all.

### State (`SpecWorkflow`, on the chat)

`{ kind: 'spec-ship', stage, slug, autonomous?, base?, refusals? }`

| Field | Meaning |
|---|---|
| `stage` | `grill → build → review → done` (`FLOW_STAGES`). `spec` and `tickets` survive only in older chats: they follow Grill's text and go on to Build |
| `slug` | The feature's folder name in the specs folder, set when Grill finishes (it must: Grill writes the spec) |
| `autonomous` | On when **Stop for approvals** is off: nothing waits for the person (below). A new Build takes it from the `buildAutonomous` setting, which remembers the last choice (off at first) |
| `base` | The commit Build started from; Review and the Done gate diff against it |
| `refusals` | How many times the Done gate refused `finish_stage` in this stage; cleared when the stage changes |

Older chats may still carry `route` or `approveSpec`; both are ignored.

### Documents it writes

`<specs>` is `~/.cloth/<project>/specs` (`specsDir` in `specs.ts`), never the project itself, so a spec can't end up in a
commit or a pull request. Worktrees of one repository share it. `project.json` beside it names the folder it belongs
to; a second project with the same name gets `<project>-2`. Glossary, decision records and the verification skill stay
in the project. Specs from before are still read from `docs/specs`, and one a Build carries on with is copied over
(`bringSpec`).

| Path | What |
|---|---|
| `GLOSSARY.md` | Project terms (bold term, definition, "_Avoid_:" synonyms) |
| `docs/adr/NNNN-slug.md` + `docs/adr/README.md` | Decision records, only for hard-to-reverse, surprising, real trade-offs. Each ends with a `Spec:` line naming its spec |
| `<specs>/<slug>/mockup.html` | When the feature changes the UI: the main screens and states |
| `<specs>/<slug>/spec.md` | Problem, Solution, acceptance criteria `AC-n` as Given / When / Then, a **State machine** (one `stateDiagram-v2`, with the states the change adds or alters outlined in red), Changes to earlier specs, Decisions, Testing seam, Out of scope, and a `- [ ] AC-n` checklist ticked during Build |
| `<specs>/<slug>/as-built.md` | Written at the end of Build from the code: how it works, the files, types and functions it added or changed, an `\| AC \| implemented in \| tested by \|` table, and where it differs from the spec. Review updates it when a fix changes it. Shown as the **As built** tab |
| `<specs>/<slug>/tickets/NN-slug.md` | Only when the work splits into parts that touch different files: What to build, Covers, Blocked by, checklist |
| `<specs>/<slug>/log.md` | Decision log: `\| stage \| decision \| why \| evidence \|`, real decisions only, append-only |
| `<specs>/README.md` | One line per spec; **Cloth** adds the line at Done (`indexSpec`) |
| `<specs>/FINDINGS.md` | Each finished review's findings, so repeats across specs show (`logFindings`) |
| `<specs>/<slug>/proof.md` | Written at the end of Build: what was run through the real entry point and what it showed |
| `<skills>/verify-<app>/SKILL.md` | The project's verification skill: how to launch, drive and check it. It lives in the project's own skills folder, so it is part of the change. Build writes one with `create-verification-skill` when there is none |

### Docs-only stage

During Grill (`docsOnly(w)`; also an older chat's Spec or Tickets), the chat may only write `GLOSSARY.md`,
`GLOSSARY-MAP.md`, `docs/**` and the specs folder, and may run no commands. Anything else throws `DOCS_ONLY_REFUSAL`. Command-type
custom tools are also withheld.

### The stages

The texts are in `workflow.ts` (`COMMON` plus one of `STAGES`) and adapt Matt Pocock's and pstack's skills, credited
in the file header. `COMMON` says: `finish_stage` ends a stage and Cloth starts the next; work alone and ask only for
product calls or irreversible steps; **never commit, push or open a PR**; trust the handover; keep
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
- Ends with `finish_stage({slug, summary, files})`; it's refused without a slug, without the
  spec file, or while the spec has no state diagram (`specGap`; up to `GIVE_WAY` times). The gate waits for the person
  unless the Build is autonomous.

#### Build

- The main agent builds it, test first, one criterion at a time at the agreed seam; pinning criteria first.
- With tickets: one todo item per ticket ("Ticket 01: …"), and a worker per ticket, each in its **own git worktree**
  that starts from the folder as it is, uncommitted files included. When it finishes, its changes land in the folder
  uncommitted, so independent tickets build in parallel. Without tickets, no workers.
- A bug fix starts from one failing command on the exact symptom, then likely causes tested one at a time, then the
  regression test, then the fix.
- Runs the tests it touches as it goes and the full suite once; uses the change once through the real entry point.
- Proves it with the skill `principle-prove-it-works`: uses the change as its user would, with the project's
  verification skill, and writes `proof.md`. A project with no verification skill gets one from
  `create-verification-skill`, which is run once. Both skills come from pstack and are on for a Build even when skills
  are off in the chat. `finish_stage` refuses Build until `proof.md` exists and there is a verification skill, or a line
  `No verification skill: <why>` for a project with nothing to run (`proofGap`). It counts with the Done gate's refusals below, and
  what is still missing is listed on the card as a problem.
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
findings, report). Everything stays uncommitted in the folder.

### Moving between stages

```mermaid
stateDiagram-v2
  [*] --> grill: startWorkflow
  grill --> build: OK (the spec), or auto when autonomous
  build --> review: auto
  review --> done: auto if nothing must be fixed or when autonomous, else OK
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
   limits (`lowered`: never higher); when it refuses it puts back a limits file the agent changed.
3. **Checks.** The folder's configured formatters and linters run on the changed files without fixing
   (`checkProblems`), whatever Code checks' `when` says. A tool that reports problems refuses; a missing or
   timed-out tool is noted. Container chats skip this step.

A refusal is a tool error listing the problems. After two refusals (`refusals`), the third call shows the card
with the problems instead, and `autoAdvances` stops. The person can ask for a fix or choose **Finish anyway**:
`advanceWorkflow` then appends the problems to the spec's `log.md`. The agent has no way to finish anyway.

#### Auto-advance

After a run ends, `autoAdvances(gate, flow)` decides whether to go on: after Build, and after a Review with no
must-fix findings left. Grill waits, because its decisions and the spec are the person's.

#### Stop for approvals

The switch in the strip above the message box. **On** is the route above. **Off** (`autonomous`) runs from the request
to Done without asking:
- `autoAdvances` is always true, so the spec, open findings and the Done gate's problems don't wait. What is left is
  listed on the cards, in `log.md` and in the last report.
- `ask_user` and `ask_questions` are withheld (`StageHooks.unattended`); the agent takes its own recommendation and
  lists it under Assumed.
- Tools run as in Auto, risky ones too, whatever the chat's access. The chat's own access setting is kept.
- Reaching the spending limit pauses the run and turns the switch back on for this chat.

#### No commits

Build leaves its work uncommitted for the person to look at and commit. While a stage runs, commands that commit, push
or change GitHub are refused with `NO_COMMITS_REFUSAL` (`savesToGit` in `risk.ts`), for the chat and its agents, in
every access mode. Once the Build is Done the person can ask for a commit as usual.

#### `advanceWorkflow(id)`

1. `nextStage(stage)`.
2. Entering Build records `base = git rev-parse --short HEAD`.
3. Entering Review lists changed files since `base`, plus untracked files marked "(new, uncommitted)".
4. **Handover.** `handOver` moves the whole conversation to the archive, which the chat still shows. The next run
   starts with `handoverText({slug, gates, said, base, changed, verify, specs})` carried on its first message. This is
   how each stage starts with a fresh context.
5. Entering Done: index the spec and log the findings.
6. Run the stage with its note and default text. The stage is also told through the `workflow` system section
   (`workflowSection`), replaced whenever it changes.

#### Wrap-up at Done

In `run()`'s `finally`, when the stage is `done` and the chat is in `wrapping`, `tidyWorkflow` removes the
feature's worktrees and worker branches. Branches deleted with unmerged work are noted in the log. Folders still in use
are retried later. Nothing is committed or pushed.

#### Reports

`workflowReport` produces a `report` event when the workflow finishes, stops for the person, or fails. Main shows
it as a desktop notification when Cloth isn't in front.

### Worktrees (`worktrees.ts`)

| Function | Does |
|---|---|
| `createWorkerTree(workspace, dir, {slug, label, id, from?, uncommitted?})` | `git worktree add` under `%TEMP%/cloth-worktrees` on a new branch from the current one. With `uncommitted` (Build mode, and verifiers) the branch starts at a snapshot of the folder with its uncommitted files, made with a copied index so the person's branch and staged files don't change. `from` continues a parked branch, merging the latest base in and reporting conflicts. Links `node_modules` so dependencies work |
| `finishWorkerTree(t, message)` | Commit the worker's changes on its own branch, merge into the base branch and remove the tree; returns `{merged, files, error}`. With `uncommitted`, merge the folder's latest state in the tree, then write only the changed files to the folder, uncommitted |
| `parkWorkerTree(t, message)` | On failure: commit what's there to its branch and keep it (`continueFrom`) |
| `removeWorkerTree(t, dropBranch)` | Remove the tree (and its branch) |
| `cleanupWorkflow(workspace, slug)` | At Done: remove leftover trees and branches for the slug |
| `sweepLeftovers()` | Remove stray worktree folders from crashed runs |

A container chat or a folder that isn't a git repository has no worktrees. Workers then share the chat's folder,
and the tool result says so.

### In the UI

People see this mode as **Build**, in three steps: Spec (internally `grill`), Build and Review.

- **Strip** (`lib/strip.ts`) above the message box: Spec, You approve it, Build, Review, and You apply it when the chat runs in a
  container. It also has the **Stop for approvals** switch (**Approvals** on phones); with it off, You approve it is left
  out. Its arrow opens the stages (`WorkBarBody`). Picking another mode stops the
  Build (`stopWorkflow`).
- **Cards:** question rounds (answer, accept recommendations), the spec card (title, summary, what is left
  out, **Open it all**, **See the screens**, **Approve and build**, **Ask for changes**), result cards, review
  findings with their proof, and the Done gate's problems left (Fix the problems / Finish anyway).
- **Plan tab** in the side panel: this Build's progress and tickets, then its documents, read live from the folder; see
  [side-panel](../side-panel/README.md#plan-tab). **Decisions** lists only the shown spec's records (`decisionsOf` in
  `shared/spec-doc.ts`): those that name the spec, or that the spec or as-built names.
- **Boards:** a board ticket runs these same stages without a chat (`main/boards/ship.ts`); see [boards](../boards/README.md).
- **Tickets of a feature:** a Build mode chat's tickets show as cards with progress (`shared/tickets.ts › ticketProgress`).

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
   proposal, design, spec deltas and `tasks.md`. Scenarios quote exact texts and formats from the request.
3. `validate --strict`, at most two fix rounds.
4. Apply `tasks.md` with agents, ticking only checked tasks and reporting `tasks` progress.
5. Tests, build and a breaking check. The agent also triggers every exact text or format the request or the spec
   gives through the real entry point and compares the output with the request; a difference counts as a failure
   even when the tests pass.
6. `archive -y`.
7. Ship: commit on branch `openspec/<name>`. **No push or PR** unless the person asked in this chat; then
   `gh pr create`, never merge.

### Pausing for review

With `waitAfterPropose`, reporting the `apply` step pauses the run (`pausesBeforeApply`). The person's next
message sets `proposalApproved` (in `ChatService.send`).

### Reading changes and specs

The side panel's [Plan tab](../side-panel/README.md#plan-tab) lists the folder's changes and finished specs and opens them in the panel.

## Tests

`specs`, `workflow`, `stageGate`, `stages`, `handover`, `worktrees`, `checks`, `reviewer`, `openspec`, `tickets`,
`gate`, `done-gate`, `limits` and `autopilot` (all `tests/<name>.test.ts`). `src/main/probe-specship.ts` is a live probe (`CLOTH_PROBE`) that drives
a whole workflow against a real model.
