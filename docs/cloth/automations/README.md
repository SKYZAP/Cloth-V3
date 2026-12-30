# Automations

An automation is a prompt that an agent runs unattended:
- on a **schedule** (cron);
- when **something changes** (a web page, an MCP tool's answer);
- or **by hand**.

It runs with a fixed set of tools, knowledge, skills and MCP servers, and decides itself how to report: a chat, a
desktop notification, a note in knowledge, or nothing. This is the Automations page (`workflows` in the code).

## Code map

| File | Role |
|---|---|
| `src/main/workflows/workflows.ts` | `WorkflowService`: CRUD, drafting from a description, the scheduler (`croner`), missed runs, watchers, runs, history |
| `src/main/workflows/automation.ts`, `probe.ts` | The drafting instructions and `automationGraph`; the page and MCP check |
| `src/main/workflows/clock.ts` | `RunClock`: which scheduled times have been handled and which were missed |
| `src/main/workflows/engine.ts` | The graph executor (topological order, loops, templates). Automations are a 3-node graph; older free-form flows also run here |
| `src/main/workflows/report.ts` | The reporting tools (`report_in_chat`, `notify`, `save_to_knowledge`) and `REPORT_GUIDANCE` |
| `src/main/workflows/convert.ts` | `flowToAutomation`: turns an old graph flow into an automation (done at every startup, after a backup) |
| `src/main/services.ts` | `workflows.deliver`: reports become chats in the Automation project |
| `src/main/index.ts` | `notifyAutomation`: desktop notifications |
| `src/renderer/src/pages/Workflows.tsx`, `pages/automation/*` | The page: list, New automation (describe → steps → try → turn on), detail, schedule, pickers, access, export |

## Data model

Tables: `workflows` (id, name, description, nodes, edges, cron, cron_enabled, workspace, automation JSON,
timestamps), `workflow_runs`, `workflow_versions` (saved versions).

### `Automation`

| Field | Meaning |
|---|---|
| `prompt` | The task, as an instruction to the agent |
| `agentId` | A saved agent to run as (its instructions and model), or Cloth |
| `tools` | Built-in and custom tools **by name**: the exact list (`onlyTools`) |
| `servers` | MCP servers `{id, tools: string[] \| null}` |
| `collectionIds`, `skills` | Knowledge and skills it may use |
| `watch` | `null`, `{kind: 'url', url, everyMinutes}`, or `{kind: 'mcp', serverId, tool, args, everyMinutes}` |
| `commands` | `null` (no commands), `{mode: 'allowlist', allow: [...]}`, or `{mode: 'container', image, network, empty?}` |

Plus, on the workflow: `cron` + `cronEnabled`, and `workspace` (the folder it works in).

`automationGraph(a)` stores it as `trigger → agent (automation: true) → output` so the same engine runs it.

## Creating one

- **Describe it:** `draftAutomation(description)` asks the default model (`DRAFT_AUTOMATION_SYSTEM`) for JSON:
  name, steps, when to tell you, tools, servers, collections, skills, commands, watch, cron, workspace.
  - The steps and when to tell you become the prompt (`promptFromSteps` in `shared/automation-steps.ts`).
  - Commands are only suggestions: `suggestedCommands` drops anything broad or risky, the draft's automation has
    `commands: null`, and the New automation page shows them as an allowlist you can change.
  - The model is given the catalogue of what exists: built-in tools usable in flows, enabled custom tools, enabled
    MCP servers and their tools, collections, skills.
  - It may pick only from that catalogue. `cleanAutomation` drops anything else.
- **Check it:** the New automation page shows the steps, when it runs, where it works and what it may do while
  you're away. **Try it now** saves it turned off and runs it once. **Turn on** saves it turned on. **Cancel** after
  a try asks before it removes the saved one.
- **Compose by hand** on the page. Pickers for each list, a cron builder (`schedule.ts`, `cronstrue` for the
  description, `validateCron` for the next run).
- **From a chat:** the agent's `automation_create` hub tool.

Every save stores a version (`workflow_versions`).

## Triggers

### Schedule

`startScheduler()` at startup → `schedule(id)` for each workflow:
- a `Cron(expr, {protect: true})` job (no overlapping runs) calls `tick(id)`, which runs it
  only when `RunClock` says a scheduled time is due;
- the next run time goes out on the `workflow` event (`schedule`). A save or a delete sends `changed`, and an open
  Automations list reads itself again;
- `stopScheduler()` at quit.

### Missed runs

`RunClock` keeps, for each scheduled automation, the last scheduled time it handled (`automation.clock` in `kv`). A
time is handled once, so a late timer, waking up and the schedule itself can't run it twice.
- **Asleep:** on wake (`wake()`), a time that passed up to 5 minutes ago (`LATE_MS`) still runs. An older one is missed.
- **Closed:** at startup, every time that passed since is missed.
- `settings.missedRuns` decides (`settleMissed`), 10 seconds after waking or once local models had time to start:
  **ask** shows them on the page with **Run it now** and sends one notification; **once** runs each automation once,
  however many times it missed; **skip** forgets them.
- Running it, skipping it, turning it off or changing its schedule clears its missed runs.

A run that was going when Cloth closed is marked as an error, "Cloth closed during this run."

Cloth has to be running for a schedule to work: see
[Running in the background](../architecture/README.md#running-in-the-background).

### Watches

They're active while `cronEnabled` is on.

**Files changing in a folder** is no longer a trigger (it ran on every save, editor swap file and build). At
startup `retireFileWatches()` turns any automation saved with `{kind: 'files'}` into one that runs on its schedule
or by hand, and keeps its name in `kv` (`automation.retiredFileWatches`). The Automations page shows those names
once (`retiredWatches()`), until **Got it** (`dismissRetiredWatches()`). A drafted automation never gets a files
watch, and an older one read before startup's pass reads with no watch.

**URL / MCP check:** every `everyMinutes` it fetches the page or calls the tool (`probe`).
- It compares the answer with the last one, which is kept in `kv` (`automation.watch.<id>.<hash>`), and runs only
  when it **changed**.
- `checkNow(id)` checks at once; `watchState(id)` reports the last check and any error.

### By hand

**Run now** on the page (`startRun`, trigger `manual`).

An automation runs once at a time: starting it while a run is in progress (Run now, its schedule, a watch) joins
that run instead of starting a second one (`inFlight`).

## A run

`run(id, input, trigger)` → `begin`:
1. Make the `WorkflowRun` record (`wfr_…`, status `running`) and persist it. Runs can be cancelled (`cancel`).
2. Under `usage.run({source: 'workflow', ref: id})`, `executeGraph` runs the nodes. For the automation's agent
   node, the executor:
   - **Scope:**
     - no `sessionId`, so nobody can approve anything;
     - the exact tool list (`onlyTools`), its MCP servers with only the chosen tools, collections, skills;
     - the workspace.
   - **Commands:**
     - none;
     - an **allowlist**: listed commands run without asking, anything else is refused (see
       [permissions-and-safety](../permissions-and-safety/README.md));
     - a **container** on a copy of the folder, or an empty folder of its own (`emptyFolder(id)`, kept between
       runs).
   - **File writes:** only where edits are auto-approved. Risky actions are refused (`NEEDS_PERSON`).
   - **Agent:** the saved agent's instructions and model, or the default model.
   - **Reporting tools** + `REPORT_GUIDANCE`: "open a chat when there's something to read or act on, notify for
     short alerts, save to knowledge for notes worth keeping; report nothing if there's nothing new."
   - The prompt with the input (for example the changed files).
3. Track files the run wrote (`onFile`) and its transcript.
4. When it finishes:
   - set status `ok` or `error`, the output, the node traces;
   - persist; emit `workflow` events.

### Reporting (`report.ts`)

| Tool | Effect |
|---|---|
| `report_in_chat(title, text)` | One chat per automation: later calls in a run, and later runs, add to it. `workflows.deliver` turns the run's transcript + report into a real chat (`chat.fromTranscript`) filed under the **Automation** project, with `origin: {kind: 'automation', workflowId}`; the next run appends to that chat (`chat.automationChat`, `appendTranscript`) while it's still in that project, not archived and not busy, else it opens a new one. Container automations get their chat id up front, the earlier chat's when there is one (`workflows.reportChat`): the run works in that chat's copy and container, so its changes join the ones the chat already reviews, and a changed image or network recreates the container |
| `notify(title, text)` | A desktop notification (`notifyAutomation`). A failed run notifies too |
| `save_to_knowledge(collection, title, text)` | A note in one of the automation's collections. It replaces an earlier note of the same title (`ingestText(…, {replace: true})`), so a refreshing automation keeps one note per title |

You can **reply** in the report chat, which carries on as a normal chat with the automation's context.

## The page

`pages/Workflows.tsx` lists the automations in one table: name with its schedule or watch in words, **Last run** (what
happened and when, or Missed), **Next run**, **Run now** and an **On** switch (`saveAutomation` with `cronEnabled`).
- Search and an All, Active, Paused filter show from 6 automations. On a narrow page each row stacks.
- Above it: whether Cloth keeps running after its window closes, and missed runs with **Run it now** and skip.
- **New automation** opens its own page (`automation/NewAutomation.tsx`).
- The one-time notice about retired file watches, when there is one.
- An automation opens in the inspector.
- **History** (`runs(id)`): runs with input, status, files written and the report chat.
- **Detail:** prompt, access (tools, servers, knowledge, skills, commands), schedule and watch, versions.
- **Export:** package an automation as a standalone Windows app; see [app-export](../app-export/README.md).

## Older graph flows

Before automations, Cloth had a visual flow editor: nodes for triggers, agents, tools, loops, templates and
outputs. `executeGraph` still supports it:
- topological order (`topoSort`), with loops through `body`/`done`/`next` handles (`MAX_LOOP_ITEMS` 1,000,
  `MAX_LOOP_ITERATIONS` 100);
- `{{path}}` templates (`renderTemplate`, `renderArgs`, `lookup`).

`convertFlows()` runs at every startup: each remaining graph flow is backed up and replaced by an automation whose
prompt walks through its steps and whose access is the union of the steps' tools (`flowToAutomation`). The
conversion is deterministic and idempotent. Exported apps keep their graph.

## Tests

`automations`, `automation-draft`, `automation-missed`, `automation-steps`, `automation-triggers`, `automations-page`, `flow-conversion`, `flow-files`,
`flow-tool-args`, `flows-overview` and `loops` (all `tests/<name>.test.ts`).
