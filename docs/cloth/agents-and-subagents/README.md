# Agents and subagents

Saved agents (the Agents page), delegating work with the `task` tool, access levels, tiers, verifiers and how a
subagent run is shown in a chat.

## Concepts

| Term | Meaning |
|---|---|
| **Saved agent** | A named setup: purpose, instructions, model and effort (or a tier), and the same capability switches a chat has. A chat can *be* an agent (`chat.useAgent`), and any agent can take work from another |
| **Subagent** | A run started by the `task` tool, with a fresh context and a scoped toolset (`depth: 1`). It can't ask the user anything, can't delegate further, and returns one report |
| **Background job** | A `task` run with `background: true`: a chat of its own (the user can open it and reply) whose report comes back to the chat that started it as a message, waking it |
| **Access** | `reader` (read and search), `writer` (+ edit files), `operator` (+ run commands). `shared/access.ts` |
| **Role** | Derived: `scout` (reader), `worker` (writer or operator), `verifier` (a `kind: "check"` job) |
| **Tier** | A named model and effort for delegated jobs (Low, Medium, High, Max by default). The delegating agent picks one per job when **auto tiers** is on |

## Code map

| File | Role |
|---|---|
| `src/main/agent/merge-confidence.ts` | The `merge_confidence` tool: a 0–100 score from measured signals, each with the points it cost |
| `src/main/agent/agents.ts` | `AgentService`: CRUD, built-ins (Designer, Researcher, Code reviewer, Merge confidence), AI drafting and rewriting of instructions, 7-day activity |
| `src/main/agent/task-tool.ts` | `taskTool()` |
| `src/main/agent/runtime.ts` | `resolveDelegation()`, `subagentSlot()`, `SUBAGENT_INSTRUCTIONS`, `AgentRuntime.run()` (the headless run used by subagents, automations and MCP) |
| `src/main/agent/session-config.ts` | `agentScope()` |
| `src/main/agent/checks.ts` | `VERIFIER_INSTRUCTIONS`, `parseCheckReport()`, `checkNote()`: verifiers must prove findings |
| `src/main/agent/worktrees.ts` | Git worktrees for Build mode workers and verifiers |
| `src/shared/access.ts` | Access levels, `capAccess`, `maxDelegatedAccess` |
| `src/shared/settings-defaults.ts` | Default tiers, subagent settings |
| `src/renderer/src/pages/Agents.tsx`, `pages/agents/*` | Agents page: list, editor, "describe → draft → generate", activity |
| `src/renderer/src/pages/chat/AgentsPanel.tsx` | Side panel tab listing a chat's agent runs |
| `src/renderer/src/lib/agentCost.ts` | Cost of a reply including its subagents |

## Saved agents

### Storage

One Markdown file per agent in `~/.cloth/agents/` (`agent-files.ts`), in the shape Claude Code and GitHub Copilot
use:

```markdown
---
name: Code reviewer
description: Reviews code changes …        # the purpose
id: agt_…                                  # kept so chats and usage still find it
builtin: reviewer                          # built-ins only
fileAccess: read                           # then only settings that differ from the defaults
look: { pattern: mesh, hue: 212, seed: 431 }  # its face (see Looks)
---
You review code changes …                  # the instructions
```

- The file is named after the agent (`code-reviewer.md`) and follows a rename. A file written by hand needs only
  `name`; without an `id`, its id is `agt_file_<file name>`.
- A file that can't be read (no front matter, no name, a repeated id) is left out and listed in Settings.
- Files are read once and cached; `reload()` reads them again after a hand edit (the `agents` event).
- Created and updated times are the file's. Effort is normalised as before.
- Agents an older Cloth kept in the `agents` table move into files once (see [architecture](../architecture/README.md)).
  Retired built-ins (`scout`, `worker`) stay in the table and are never listed (`LIVE` filter).
- A built-in whose file is deleted comes back with its starting setup.

### Built-ins (`BUILTINS`)

| Agent | Fixed (can't be changed) | Seeded |
|---|---|---|
| Designer | none | write access, web, the designer skills always on, design instructions |
| Researcher | read-only, no shell | web + knowledge, research instructions (cite every claim) |
| Code reviewer | read-only, no shell | code intelligence, `REVIEWER_INSTRUCTIONS` (report few findings, each proven, with file, line, failure and fix) |
| Merge confidence | read-only, no shell | code intelligence, `MERGER_INSTRUCTIONS`: calls `merge_confidence`, reads what the numbers point at, adjusts by at most 15 points, and reports the score with a table of every signal. Never merges |

### Looks (`shared/agent-look.ts`)

Every agent has a face: a square of one of the chat background patterns (flow, waves, mesh, swirl, halftone) in
its own colour, with two dot eyes.
- `look: {pattern, hue, seed}`. `create()` gives a new agent `randomLook()`; a duplicate keeps its look. An agent
  saved without one gets `lookFromNumber(hash(id))`, so it always looks the same. Hues stay out of Cloth's
  crimson (20 to 319); Cloth itself is `CLOTH_LOOK`, crimson flow.
- `cleanLook` reads only real looks from a hand-edited file.
- `lookTheme(look)` turns it into pattern settings: four colours of its hue and calm dials.
- In the renderer, `lib/pattern-still.ts` paints stills with **one** hidden WebGL canvas (the chat background's
  shader) and caches them as image URLs, so a page of agents doesn't run out of WebGL contexts.
- `components/AgentFace.tsx` draws the face. The eyes follow the pointer (one shared `pointermove` listener),
  blink every few seconds, glance side to side while the agent works and narrow when its job failed. With reduced
  motion they stay still.
- The new-agent draft shows the face it will get, with **Try another face**; clicking a face in the editor gives
  the agent a new one.

### Making one with AI

- `draft(description)` returns a name and purpose (JSON) using `DRAFT_SYSTEM`.
- `generate({description, name, purpose, look})` writes the instructions with `INSTRUCTIONS_SYSTEM` (second person,
  concrete, at most about 250 words).
- `rewrite(instructions, request)` edits the instructions in place.

### Activity

`jobStarted` and `jobEnded` keep a live view of what each agent is doing. `activity()` returns jobs over 7 days
per weekday for the Agents page.

### Using an agent as a chat

`chat.useAgent(id, agentId)` applies the agent's setup and model, keeping the chat's folder access when the chat
has less. Its instructions join the chat's (`instructions()`), and the chat no longer takes part in the shared
setup.

## The `task` tool

Offered to top-level agents (`depth 0`) when the chat has subagents on. Tagging `@agent` turns it on for that run.

### Parameters

The description adapts to what's allowed.

| Param | Meaning |
|---|---|
| `description` | 3–6 word label shown to the user |
| `prompt` | The complete brief. The subagent can't see the conversation |
| `access` | `reader` (default), `writer`, `operator` |
| `kind` | `build` (default) or `check` (tests or reviews finished work, changes no project files) |
| `agent` | A saved agent's name, when any can take work |
| `tier` | A tier id, when auto tiers is on |
| `model` | Optional: the model the job runs on, as `provider/model` (or a model id only one switched-on provider has). The description lists the user's starred models. An unknown or ambiguous name is ignored with a note in the result. It wins over the tier, the agent's own model and the review model |
| `step` | Which todo item this job is for (chat, top level) |
| `continueFrom` | Build mode Build: a parked branch to carry on from |
| `background` | Run as a [background job](#background-jobs): a chat of its own that reports back. Offered in a top-level chat that isn't in a container, Build mode or OpenSpec |
| `worktree` | A job that changes files works in a git worktree of its own (see step 5). Offered when jobs may change files and the chat has a folder and no container; not in Build mode's Build and Review, which always use one |

### What happens when it runs

1. **Who and how much.**
   - A named agent uses its own access level; otherwise the job's `access`. (Old `role` values map over.)
   - The most a job may be is the lower of Settings › Helper agents `maxAccess` and what the chat itself may do (Plan
     mode makes it a reader).
   - An explicit `access` above that is **refused** with the reason ("at most a Writer (Settings → Subagents limits
     what delegated jobs may do) … Ask for "writer" or less"), so the agent plans around it instead of being quietly
     capped. A named agent above it runs at the limit, with a note in the result.
   - `kind: "check"` becomes a **verifier** only if the chat can run commands and has a folder.
2. **Scope.** `depth: 1`, `subagents: false`.
   - Scouts are read-only. Verifiers read and have a shell. Workers can write, and run commands only when they're
     operators.
   - A named agent's own scope replaces this (`agentScope`), and its MCP servers are started.
   - Build mode reviewers (scouts in Review) lose web, knowledge, MCP, custom tools, computer use and images.
3. **Model and effort** (`resolveDelegation`), first match wins:
   1. An explicit `tier` (with auto tiers on); an unknown tier adds a note and is ignored.
   2. The agent's own model and effort.
   3. The agent's tier.
   4. Settings › Helper agents (`model`, `thinking`, or "inherit").
   5. The chat's.

   Verifiers use `reviewModel` when one is set, because a model from another family catches what the builder's
   own misses. Unusable models (provider gone or disabled) fall through.
4. **Concurrency.** `subagentSlot` limits subagents across **all chats** to `maxParallel` (default 4). Extra jobs
   wait, shown as "Queued…", and can be cancelled while waiting.
5. **Workspace.** In a Build mode chat's Build or Review stage, or with `worktree: true` in any chat, a worker or
   verifier gets its **own git worktree** (`createWorkerTree`):
   - Workers are on a branch that Cloth merges back when they finish. In Build mode the changes land in the folder
     uncommitted; elsewhere they are committed and merged. A merge that conflicts, or a chat
     folder now on another branch, keeps the work on its branch and says so.
   - Verifiers get a throwaway copy that includes the uncommitted changes, deleted afterwards.
   - In Build mode these trees auto-approve, since they are copies. Outside it the chat's own approvals apply.
   - Outside Build mode the tree starts from the last commit and nothing is committed first,
     so the person's uncommitted files stay as they are and aren't in the copy. A folder that isn't in a git
     repository on a branch refuses `worktree` with an error, rather than sharing the folder.

   See [spec-to-ship](../spec-to-ship/README.md).
6. **System prompt.**
   - `SUBAGENT_INSTRUCTIONS(role)`: autonomous, can't ask. Scouts cite line numbers; workers keep changes minimal.
     The report starts with `Result: done | partly done | blocked`, then findings or changed files, the
     verification run, and open questions, in under about 300 words.
   - Verifiers instead get `VERIFIER_INSTRUCTIONS` (below).
   - Then the tier's rules, the worktree note, the agent's identity and instructions (or Settings › Helper agents
     instructions).
7. **Turn limit.** `maxTurns` = max(settings `maxTurns` (default 100), 80 in a worktree, 40 for verifiers). The
   run is told `OUT_OF_STEPS` when it runs out.
8. **Progress.** `onEvent` streams the subagent's blocks, usage, current tool and changed files into the tool's
   partial result, at most 4 times a second (`throttle(250ms)`). The chat shows this live as an `AgentRunLine`.
9. **Finishing.**
   - Usage is logged (`tool('task')`, plus `agentRun` for named agents) and the agent's activity updated.
   - A worker tree is merged, giving a note like "merged into main (3 files)", or in Build mode "its changes are now in
     the chat's folder, uncommitted (3 files)". A failure keeps the
     branch and tells the parent how to `continueFrom` it.
   - A verifier tree is removed.
   - The report becomes the tool result. Notes are added: tier note, tree note, merge result, check verdict.
   - `details.subagent` keeps the whole nested run: blocks, usage, files, outcome, verdict.
   - File changes made outside a worktree also appear on the `task` trace and can be undone there.

### Outcome and verdict

- `parseOutcome(text)` reads the `Result:` line: `done | partial | blocked`.
- For verifiers, `parseCheckReport(text)` requires `Result: pass | issues | blocked` and findings in the form
  `### Finding` / `Criterion` / `Command` / `Observed` / `Expected` / `Fix before ship`.
  - A finding without a command and its output is **dropped as unproven**.
  - A report not in this shape is a `gap`, never a pass.
  - `checkNote` tells the parent how many findings were proven.

## Background jobs

`task` with `background: true` returns at once. The job runs as a **chat of its own**, and its report comes back to
the chat that started it, which carries on. Built on `JobLauncher` (`AgentRuntime.attachJobs`), set by the
`ChatService`.

- **Starting** (`startJob`):
  - A new chat in the same project and folder, with `origin: {kind: 'job', parentId, toolCallId, job, access}`.
  - It takes the parent's setup (knowledge, skills, web, custom tools, MCP servers, tools switched off), the job's
    model and effort, and `JOB_INSTRUCTIONS(role)` plus the tier's rules as its system prompt. A named agent's setup
    applies (`useAgent`).
  - Never more than the parent: Auto stays Auto, anything else becomes Manual. `scope()` caps the job's chat to
    `access` (a Reader can't write, a Writer runs no commands), whatever its mode. No subagents of its own, no
    computer use.
  - With `worktree: true` the chat works in a worktree of its own (like a chat's own worktree, `chat-worktree.ts`):
    the user merges it back, keeps the branch or discards it with `JobBranchPanel` (below), or opens a pull request
    from that chat's Folder menu.
  - Its first message is the brief, marked `<job-brief from="…">` (`UiMessage.jobFrom`).
  - At most `maxParallel` of one chat's jobs run at once; past that, `task` refuses and says to wait.
- **Reporting back** (`jobEnded`, when a run in the job's chat ends):
  - Its last reply (or the failure, or that the user stopped it) is kept for the parent under
    `jobReports:<parentId>`, so it survives a restart.
  - The parent's agent reads it at its next step if it's working (`deliver()`, with nudges). Otherwise, after
    `wakeDelayMs` (1.5 s, so jobs ending together come as one message), a run starts in the parent with
    `jobReportMessage()`.
  - That message lists the jobs in `<job-reports jobs="…">` (`UiMessage.jobReports`) and carries their reports, cut
    to 24,000 characters in all (the whole report stays in the job's chat).
  - Reports that arrive after a run's last step wake the chat again when the run ends. If the user stopped the run,
    they wait for the next message instead.
  - Every run in the job's chat reports back, so replying there carries the job on.
- **Stopping** the parent stops its running jobs, and those don't report back (`stoppedWithParent`). Stopping a job
  itself reports "stopped".
- **In the UI:**
  - The call shows as `BackgroundJobLine`: who, the job, its branch, whether it still runs, and **Open its chat**.
  - The returned reports show as `JobReportsLine` pills. A job on a branch gets **Merge…**, which opens
    `JobBranchPanel` under the pill.
  - `JobBranchPanel` shows the job's branch, the files it changes against its base (committed or not, from
    `worktrees.status().files`, marked `+` add, `~` change, `−` remove) and **Merge into <base>**, **Keep the branch**
    and **Discard…** (`worktrees.finish`). It sits at the end of the job's own chat while that chat has a branch.
    The buttons wait while the job is still working. Once the branch is closed the panel says so.
  - The brief carries `JobBriefNote`, naming the chat that started the job.
  - In the chat list, jobs sit indented under the chat that started them (while it's listed).

## Verifiers (`checks.ts`)

> You check work by running it, never by reading alone… Prove every finding by running code: a failing test, a
> repro script, or command output.

This is the backbone of Build mode's Review stage, and of any `kind: "check"` job. Verifiers run with operator
access in their own copy, so their probe scripts never reach the real folder.

## Tiers

Stored in Settings (`agentTiers`), defaults in `settings-defaults.ts`:

| id | Name | Effort | Use for |
|---|---|---|---|
| `light` | Low | low | Mechanical edits, renames, builds and tests, small isolated fixes |
| `medium` | Medium | medium | Standard features, bug fixes with a known cause |
| `careful` | High | high | Delicate multi-file refactors, edge cases, invariants |
| `heavy` | Max | xhigh | Unclear causes, unfamiliar or messy code |

Every tier's instructions include the base rules: do exactly the brief, don't make design decisions the brief
doesn't settle, verify and say which command you ran. A tier's `model: null` means the delegating chat's model.

With **auto tiers** on, the chat agent's prompt tells it to plan with `todo_write`, delegate steps with `step` and
`tier`, write briefs that stand alone, check reports, and send work back at most twice.

## Headless runs (`AgentRuntime.run`)

`run({model, prompt, systemPrompt, scope, thinking, signal, maxTurns, onEvent, history?, extraTools?})` builds an
agent, prompts it and returns `{text, turn, messages}`. It's used by:
- subagents;
- automations ([automations](../automations/README.md));
- board ticket runs ([boards](../boards/README.md));
- Cloth's MCP server tools ([mcp](../mcp/README.md)).

`RunProgress` reports `files` changed so far and `current` activity.

## In the UI

- **Transcript:** `AgentRunLine` shows each subagent run (agent or role, tier, step, live tool, files, cost) and
  expands to its full nested transcript.
- **Agents tab** in the side panel (`AgentsPanel.tsx`): every agent run in the chat, newest first.
  `openAgentRun()` jumps to one.
- **Cost:** a reply's cost shows its own cost plus its subagents' (`agentCost.ts`); the context meter's `cost`
  includes them.
- **Agents page** (Library › Agents):
  - **Cards:** face, name, purpose, what it's doing now or when it last worked, what it can do in plain words, and
    **Start chat**. The words come from the agent's real access, tools and connections (`agentAbilities` in
    `shared/abilities.ts`): Reads only, Reads, Edits, Runs commands, Web, Connected apps.
  - **Compare what they can do** opens the side-by-side table (`CompareTable`).
  - **Squads** (below), marked experimental, with **Try /squads**.
  - An agent opens in the inspector: the editor (switches, model, tier, instructions with AI rewrite), duplicate
    and delete. Built-ins can be edited except their fixed fields.

### Sharing an agent as one file

**Share as a file…** writes a `.cloth-pack` file (`shared/agent-pack.ts`, `main/export/agent-pack.ts`): the agent, the
skills and the automations picked. Models, collections, connected apps, approvals and secrets are never in it.

**Import file** reads it and shows what it holds before anything is added: what the agent may do, each skill's safety
findings and each automation. Nothing runs on import. The agent asks before every action, automations arrive off, and
a skill you already have is never replaced. Knowledge arrives off, because an agent with Knowledge on and no collections
picked searches all of them; the import window says so when the agent was made to use it. If one part can't be added, everything added so far is taken back. Phones
don't show either button, because the file dialogs open on the computer.

## Settings › Helper agents (`SubagentSettings`)

`enabledByDefault`, `model`, `thinking`, `maxTurns` (100), `maxParallel` (4), `maxAccess`, `reviewModel` and
`instructions`.

## Tests

`agents`, `library-skills` (sharing), `library-knowledge` (what an agent can do), `subagents`, `background-jobs`, `tiers`, `checks`, `reviewer`, `merge-confidence`, `handover`, `worktrees` and `agentCost` (all
`tests/<name>.test.ts`).

## Merge confidence

`merge_confidence` (a read-only workspace tool, so any agent with a folder can call it) scores a change from 100
down. With no arguments it scores the current branch and uncommitted work against the default branch (`origin/HEAD`,
else `main` or `master`); `base` picks another; `pr` scores a GitHub pull request through `gh`.

| Signal | Measured by | Costs |
|---|---|---|
| Size | lines added and removed | 5 over 200, 10 over 500, 20 over 1000 |
| Spread | top-level areas touched | 4 over 3, 8 over 6 |
| Legacy code | `git blame` of the lines it replaces | 5 when over 20% are a year old, 10 over 50% |
| Blast radius | other files naming a changed file (`git grep`) | 5 over 10, 10 over 30 |
| Tests | test lines against code lines | 25 when code that can be tested has none, 5 under 1 in 5, 3 when nothing changed is normally tested (styles, text, configuration) |
| CI | the PR's checks | 25 failed, 5 still running |
| Risky areas | auth, schema, dependencies, CI, secrets, payments | 5 each, at most 15 |
| Spec coverage | an `as-built.md` that names the changed files | 5 for over 100 code lines with none |
| Review | the PR's review decision | 15 changes requested, 5 not approved |
| Revertability | a trial merge (`git merge-tree`), deletions, schema | 10 conflicts, 5 schema, 3 over 5 deletions |

80 and up is high, 60 to 79 medium, under 60 low. The Merge confidence agent starts from this baseline, reads the
change, and moves it by at most 15 points with a reason.

In a chat, a `merge_confidence` result shows as a ledger (`components/MergeLedger.tsx`, from the tool's `merge`
trace): the score and verdict, then each signal that cost points with what it found, and the ones that cost nothing
on one row. Board scores save their signals too (`PrConfidence.signals`), so a ticket's Pull request tab shows the
same ledger. The types are in `shared/merge.ts`.

## Memory

An agent with **Memory** on (`memory: true`; the Memory row on its page) keeps notes across chats:
- It gets the `remember` tool: `note` adds a line, `forget` removes the lines containing some text.
- Its notes are added to its system prompt as "Your memory" in every job: its own chat, a subagent job, a board step.
- They live in `<config>/agent-memory/<agent id>.md`, at most 12,000 characters (`MEMORY_MAX`; the oldest go
  first), and are deleted with the agent.
- Each note `remember` adds ends with where it came from: `<!-- 2026-12-04 chat:<id> -->` (`memoryLine` in
  `shared/memory.ts`). The model reads the notes without it (`memoryForPrompt`).
- On the agent's page, Memory shows the notes as a ledger, newest first: the note (**New** for this week's), where
  it was learned (the chat, a link; "A job"; or "Written by hand") and the date, and **Forget**. **Edit as text**
  edits the file as before (save, discard, clear).

Board setup's Cloth Agent has memory on.

## Squads (experimental)

A squad (`src/main/agent/squads.ts`, `shared/squads.ts`; `squads` in `kv`) is a named team of saved agents, one
per role: product manager, business analyst, tech lead, developer and QA, plus optionally UX designer, security
reviewer and release / DevOps.
- **Make a squad** creates an agent per role (`ROLES`: a first name, a purpose, instructions, file access and shell,
  memory on, a look of its own). They are ordinary agents: rename them, change their look, model or instructions
  on their pages. Deleting a squad, or removing a role, keeps the agents.
- **Manage squads** on the Agents page opens them in a dialog (`SquadsModal`), with **Make a squad**
  at its foot. Each squad shows as its stages: Grill, Build, Review and Done, each with what it does,
  who leads it (face, name, role; click to open the agent), the model it runs on, and buttons to add the optional
  roles that would join it. Under them, **Meet with the squad** has the ceremonies.
- **Talk to squad** opens the pitch: the squad's faces (the product manager and analyst, who ask first, lit), the
  feature, and the project folder; **Pitch it** starts a Build mode chat with the squad (`squads.talk`); see
  [spec-to-ship](../spec-to-ship/README.md) for who leads each stage.
- **The squad's chat** (`pages/chat/SquadRoom.tsx`) opens with the squad room: the squad's name, Grill → Build →
  Review → Done with the current stage lit, who is on it now ("Priya and Ben are asking") and who takes over next.
  In Grill the composer says who to answer.
- **Estimate**, **Stand-up** and **Retro** (`SQUAD_RITUALS`) open a chat with the squad in its instructions and a
  first message to edit and send. Retro adds the agreed changes to `FINDINGS.md` in the project's specs folder.
