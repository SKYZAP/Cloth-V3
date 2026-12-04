# Agents and subagents

Saved agents (the Agents page), delegating work with the `task` tool, access levels, tiers, verifiers and how a
subagent run is shown in a chat.

## Concepts

| Term | Meaning |
|---|---|
| **Saved agent** | A named setup: purpose, instructions, model and effort (or a tier), and the same capability switches a chat has. A chat can *be* an agent (`chat.useAgent`), and any agent can take work from another |
| **Subagent** | A run started by the `task` tool, with a fresh context and a scoped toolset (`depth: 1`). It can't ask the user anything, can't delegate further, and returns one report |
| **Access** | `reader` (read and search), `writer` (+ edit files), `operator` (+ run commands). `shared/access.ts` |
| **Role** | Derived: `scout` (reader), `worker` (writer or operator), `verifier` (a `kind: "check"` job) |
| **Tier** | A named model and effort for delegated jobs (Low, Medium, High, Max by default). The delegating agent picks one per job when **auto tiers** is on |

## Code map

| File | Role |
|---|---|
| `src/main/agent/agents.ts` | `AgentService`: CRUD, built-ins (Designer, Researcher, Code reviewer), AI drafting and rewriting of instructions, 7-day activity |
| `src/main/agent/chat.ts` | `taskTool()`, `resolveDelegation()`, `subagentSlot()`, `agentScope()`, `SUBAGENT_INSTRUCTIONS`, `AgentRuntime.run()` (the headless run used by subagents, automations and MCP) |
| `src/main/agent/checks.ts` | `VERIFIER_INSTRUCTIONS`, `parseCheckReport()`, `checkNote()`: verifiers must prove findings |
| `src/main/agent/worktrees.ts` | Git worktrees for Spec → Ship workers and verifiers |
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

### Making one with AI

- `draft(description)` returns a name and purpose (JSON) using `DRAFT_SYSTEM`.
- `generate({description, name, purpose})` writes the instructions with `INSTRUCTIONS_SYSTEM` (second person,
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
| `continueFrom` | Spec → Ship Build: a parked branch to carry on from |

### What happens when it runs

1. **Who and how much.**
   - A named agent uses its own access level; otherwise the job's `access`. (Old `role` values map over.)
   - Access is **capped twice**: by Settings › Subagents `maxAccess`, and by what the chat itself may do. Plan mode
     makes every job a reader.
   - `kind: "check"` becomes a **verifier** only if the chat can run commands and has a folder.
2. **Scope.** `depth: 1`, `subagents: false`.
   - Scouts are read-only. Verifiers read and have a shell. Workers can write, and run commands only when they're
     operators.
   - A named agent's own scope replaces this (`agentScope`), and its MCP servers are started.
   - Spec → Ship reviewers (scouts in Review) lose web, knowledge, MCP, custom tools, computer use and images.
3. **Model and effort** (`resolveDelegation`), first match wins:
   1. An explicit `tier` (with auto tiers on); an unknown tier adds a note and is ignored.
   2. The agent's own model and effort.
   3. The agent's tier.
   4. Settings › Subagents (`model`, `thinking`, or "inherit").
   5. The chat's.

   Verifiers use `reviewModel` when one is set, because a model from another family catches what the builder's
   own misses. Unusable models (provider gone or disabled) fall through.
4. **Concurrency.** `subagentSlot` limits subagents across **all chats** to `maxParallel` (default 4). Extra jobs
   wait, shown as "Queued…", and can be cancelled while waiting.
5. **Workspace.** In a Spec → Ship Build or Review stage, a worker or verifier gets its **own git worktree**:
   - Workers are on a branch that Cloth commits and merges back when they finish.
   - Verifiers get a throwaway copy with the uncommitted changes copied in, deleted afterwards.
   - When the workflow goes on by itself, these trees auto-approve (risky actions still ask in Manual).

   See [spec-to-ship](../spec-to-ship/README.md).
6. **System prompt.**
   - `SUBAGENT_INSTRUCTIONS(role)`: autonomous, can't ask. Scouts cite line numbers; workers keep changes minimal.
     The report starts with `Result: done | partly done | blocked`, then findings or changed files, the
     verification run, and open questions, in under about 300 words.
   - Verifiers instead get `VERIFIER_INSTRUCTIONS` (below).
   - Then the tier's rules, the worktree note, the agent's identity and instructions (or Settings › Subagents
     instructions).
7. **Turn limit.** `maxTurns` = max(settings `maxTurns` (default 100), 80 in a worktree, 40 for verifiers). The
   run is told `OUT_OF_STEPS` when it runs out.
8. **Progress.** `onEvent` streams the subagent's blocks, usage, current tool and changed files into the tool's
   partial result, at most 4 times a second (`throttle(250ms)`). The chat shows this live as an `AgentRunLine`.
9. **Finishing.**
   - Usage is logged (`tool('task')`, plus `agentRun` for named agents) and the agent's activity updated.
   - A worker tree is committed and merged, giving a note like "merged into main (3 files)". A failure keeps the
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

## Verifiers (`checks.ts`)

> You check work by running it, never by reading alone… Prove every finding by running code: a failing test, a
> repro script, or command output.

This is the backbone of Spec → Ship's Review stage, and of any `kind: "check"` job. Verifiers run with operator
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
- **Agents page:** list with activity sparklines, an editor (switches, model, tier, instructions with AI rewrite),
  duplicate and delete. Built-ins can be edited except their fixed fields.

## Settings › Subagents (`SubagentSettings`)

`enabledByDefault`, `model`, `thinking`, `maxTurns` (100), `maxParallel` (4), `maxAccess`, `reviewModel` and
`instructions`.

## Tests

`agents`, `subagents`, `tiers`, `checks`, `reviewer`, `handover`, `worktrees` and `agentCost` (all
`tests/<name>.test.ts`).
