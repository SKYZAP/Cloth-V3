# Chat

The main surface of Cloth. A chat is one conversation with an agent: its settings, its message history, its runs,
and the list it sits in.

This spec covers the chat as data (sessions), how one turn runs from start to finish, streaming to the UI, the
queue and nudges, summarising (compaction), attachments, titles, and the chat list and header.

What the agent can *do* inside a turn is covered elsewhere:
- tools: [agent-runtime](../agent-runtime/README.md);
- permissions: [permissions-and-safety](../permissions-and-safety/README.md);
- subagents: [agents-and-subagents](../agents-and-subagents/README.md);
- Build mode and OpenSpec: [spec-to-ship](../spec-to-ship/README.md).

## Code map

| File | Role |
|---|---|
| `src/main/agent/chat.ts` | `ChatService`: sessions, runs, queue, titles, rewind |
| `src/main/agent/runtime.ts` | `AgentRuntime`: system prompt, tool scope, building the pi `Agent` |
| `src/main/agent/chat-messages.ts` | `toUiMessages()`, which turns stored messages into UI messages |
| `src/main/agent/chat-text.ts` | Markers in user messages (skills, agents, plan approval, job reports) and titles |
| `src/main/agent/session-config.ts` | What a chat stores and the defaults it starts from |
| `src/main/agent/compaction.ts` | Summarising: budget, where to cut, the summary prompt, carrying the summary |
| `src/main/agent/attachments.ts` | Attachments to model content (images, text, PDF/DOCX/HTML extraction) |
| `src/shared/types/chat.ts` | `ChatSession`, `UiMessage`, `UiBlock`, `ToolTrace`, `ChatEvent`, `ContextUsage`, `NudgeInput` |
| `src/shared/chat-order.ts` | `ordered()`: the order chats show in within a group |
| `src/renderer/src/pages/Chat.tsx` | Chat list: groups, drag, context menu |
| `src/renderer/src/pages/chat/ChatView.tsx` | One open chat: header, transcript, composer |
| `src/renderer/src/pages/chat/Transcript.tsx` | User and assistant turns, token counts, the summary divider |
| `src/renderer/src/pages/chat/*` | Header switcher (`Switcher.tsx`), side panel tabs, composer bar, plan and stage cards |
| `src/renderer/src/lib/queue.ts` | Messages queued while a chat is busy, and nudges |
| `src/renderer/src/lib/drafts.ts` | Unsent message box per chat; drafts handed over from Boards |
| `src/renderer/src/lib/copy.ts` | Copying replies and selections as Markdown + HTML |
| `src/renderer/src/components/ContextMenu.tsx` | The generic right-click menu |

## Data model

### Storage: the `sessions` row

| Column | Content |
|---|---|
| `id` | `ses_` + 16 hex |
| `title` | Shown in the list; `'New chat'` until named |
| `config` | JSON `SessionConfig`: everything in `ChatSession` except id, title, preview and timestamps |
| `messages` | JSON pi `AgentMessage[]`: the history sent to the model, stored exactly as pi produced it |
| `archive` | JSON `AgentMessage[]`: turns summarised away, kept so the UI can still show them |
| `preview` | Start of the latest reply or question (`previewOf`), for the chat list |
| `created_at`, `updated_at` | ms; `updated_at` moves on every saved message, so the list sorts by activity |

The messages are pi's own format, not a Cloth format. That means a session replays into the next turn byte for
byte, with tool calls, tool results, thinking, usage and `stopReason` intact. `toUiMessages()` derives the UI
view each time it's needed.

### `ChatSession` fields that drive behaviour

- **Model and effort:**
  - `model: ModelRef {providerId, modelId}`.
  - `thinking`: effort, normalised by `shared/effort.ts`.
  - `contextLimit`: overrides the model's context window for summarising, the context meter and the request budget.
- **Where it works:**
  - `workspace`: the folder.
  - `container`: work in Docker on a copy instead; see [workspaces-and-containers](../workspaces-and-containers/README.md).
  - `projectId`.
- **What it may do:**
  - `permissions` (`auto | manual | plan`), and `access`, the mode Plan returns to.
  - `fileAccess`, `shell` and `autoApprove` are derived from `permissions` and kept for older screens.
- **Capabilities:** `knowledgeEnabled` + `collectionIds`, `skillsEnabled`/`skillsOff`/`skillsAlways`, `webEnabled`,
  `customTools`, `subagents`, `autoTiers`, `codeIntel`, `imagesEnabled`, `computerUse` (+`computerConsent`),
  `mcpServers` (null = every switched-on server) and `disabledTools`.
- **Identity:** `agentId` (set up from a saved agent), `systemPrompt` (the chat's own instructions), `origin`
  (made by an automation), and `titleSource`/`titleTurns`.
- **Lifecycle:** `archivedAt`, `pinnedAt`, `sortOrder`, `workflow` (Build mode) and `openspec` (OpenSpec mode).

### UI messages

`UiMessage { id: 'm<timestamp>', role, blocks: UiBlock[], usage, model, error, skills, agents, attachments, summary, archived, planApproval, workflowStage }`.

A `UiBlock` is one of `text`, `thinking` or `tool` (a `ToolTrace`). A `ToolTrace` carries the call's args,
status, result and duration, plus whichever extras apply:
- `changes` (file diffs, which can be undone);
- `subagent` (a nested run with its own blocks);
- `image`, `swatch`, `computer`, `plan`, `questions`, `stageGate` or `openspecStep`.

`toUiMessages(messages, pendingToolCalls?, partials?)`:
- folds an assistant message and its `toolResult` messages into one assistant `UiMessage`;
- pairs each tool call with its result by id;
- marks calls still pending as `running`;
- pulls skill, agent, attachment and summary blocks back out of user messages (see "User messages" below).

## Creating a chat

`ChatService.create(config)` layers its settings, later layers winning:

1. `DEFAULT_CONFIG`, the default chat model and `subagents.enabledByDefault` from Settings.
2. The **shared setup** (`kv 'chat.sharedSetup'`). These are the setup switches the user last changed in any chat
   not set up from an agent: `SHARED_KEYS` = skills, web, custom tools, subagents, code intelligence, images,
   knowledge, MCP servers, disabled tools, auto tiers and context limit.
3. The project's chat config (`projects.chatConfig`): its folder and defaults.
4. Whatever the caller asked for.

Then:
- **Folder:** with no folder, project or container given, the chat gets Settings' `defaultWorkspace`, if it still
  exists.
- **Permissions:** what was asked for, else the project's, else `defaultPermissions`, else `manual`
  (`resolvePermissions`).
- **Effort:** the effort last picked for this model (`kv 'chat.effortByModel'`).

### Picks carry over (`rememberPicks`)

What the user picks in one chat carries over to later chats:
- Picking a model makes it the default chat model.
- Picking an effort remembers it for that model.
- Picking Auto or Manual makes it the default mode for new chats.

Plan mode doesn't carry over, and neither do changes OpenSpec makes itself.

### Updating (`update`)

`update` rebuilds the whole `SessionConfig` from an **explicit field list** plus the patch. **A new config field
must be added to that list, or `update` silently drops it.**

Other rules in `update`:
- Old-style `fileAccess`/`shell`/`autoApprove` patches become a permission mode.
- `computerUse: false` revokes consent.
- A `title` without a `titleSource` counts as typed by the user, so AI titles stop touching it.
- With `{share: true}`, the shared keys in the patch become the shared setup and are copied into every other chat
  that isn't an agent's (`shareSetup`). Keys the chat's project decides are skipped. Other chats change without
  their `updated_at` moving, and a `setup` event tells lists to reload.

## One turn, end to end

`send(id, text, skills, attachments, agents)` → `run(id, message, title)`.

```mermaid
sequenceDiagram
  participant UI as ChatView
  participant CS as ChatService
  participant RT as AgentRuntime
  participant A as pi Agent
  participant LLM as Provider
  UI->>CS: chat.send(id, text, skills, files, agents)
  CS->>CS: unarchive, busy check, build user message
  CS-->>UI: event start, message (the user's)
  CS->>CS: runScope, start MCP servers, instructions
  CS->>RT: systemPrompt(scope, instructions)
  CS->>CS: auto-compact if over threshold
  CS->>RT: createAgent(model, scope, thinking, history, prompt)
  CS->>A: system sections: permissions, stage, OpenSpec step
  CS->>A: prompt(message)
  loop each step
    A->>LLM: request (prepareRequest may summarise or trim)
    LLM-->>A: stream text, thinking, tool calls
    A-->>CS: message_update (batched every 40ms)
    CS-->>UI: event message (assistant turn so far)
    A->>A: run tools (approvals may pause)
    A-->>CS: tool_execution_end, message_end
    CS->>CS: saveMessages; deliver nudges at turn_end
  end
  CS-->>UI: event end (error?)
  CS->>CS: auto-advance workflow, final commit, report, retitle
```

### Steps in detail

1. **Before anything else:**
   - Writing in an archived chat unarchives it.
   - An OpenSpec run paused for review counts this reply as approval.
   - `busy(id)` refuses a second run.
2. **The user message** (`userMessage`). A plain message is a string. Otherwise it's an array of content blocks:
   - each `/skill` adds `<skill-invocation name="…">` with the skill's full instructions and its list of bundled
     files;
   - each `@agent` adds `<agent-mention name="…">`, telling the agent to hand the request to that agent with `task`;
   - each attachment adds its content (see Attachments);
   - then the text. A message that is only `/skill` becomes "Apply the /x skill.", and attachments alone become
     "Have a look at the attached file."
3. **Title from the first message.** A chat still called "New chat" takes the first 60 characters of the message
   at once (`titleSource: 'first-message'`).
4. **Shown immediately.** `start` and the user message are emitted before any preparation, so the message appears
   at once. Preparation runs under an `AbortController` kept in `starting`, so Stop works even during setup.
5. **Scope and prompt:**
   - `runScope(id)` turns the chat's switches into a `ToolScope`.
   - Tagging an agent forces `subagents` on for this run.
   - The chat's MCP servers are started on demand (`mcp.ensure`), in parallel with loading the instructions.
   - `instructions(session)` = the project's part ("This chat belongs to the project X", its instructions and
     its design system's Markdown) + the agent role ("You are working as the X agent…" + its instructions) + the
     chat's own `systemPrompt`. The folder's `AGENTS.md`/`CLAUDE.md` is added separately, in the Coding rules
     section of the system prompt.
   - `runtime.systemPrompt(scope, instructions)` builds the final system prompt; see
     [agent-runtime](../agent-runtime/README.md).
6. **Pre-flight compaction.** With `autoCompact` on, if estimated history + the incoming message's tokens
   (chars/4 + 2,000) exceed the threshold, summarise first. The user message is emitted again afterwards, because
   the UI reloads after summarising.
7. **Building the agent.** `runtime.createAgent({model, scope, thinking, history, systemPrompt})`. Then three
   **system sections** are appended as `SystemMessage`s, each only when its text differs from what the agent was
   last told:
   - `permissions`: the permission mode, phrased for this folder or container;
   - the Build mode stage;
   - the OpenSpec step.

   This keeps the cached prompt prefix stable, and tells the model about a mode change mid-conversation without
   rewriting earlier history.
8. **`prepareRequest`** runs before every model call:
   - **Cut-off recovery.** A previous reply cut off by the output limit before saying or doing anything
     (`cutOffEmpty`) is dropped, and `finishTurns` (`agent/finish-turn.ts`) allows one automatic continue.
   - **Mid-turn compaction.** If the last message is a tool result and the estimated history exceeds the
     threshold, summarise. The latest step stays whole (`splitTurns`). `retryAbove` stops it summarising again
     until the history grows by another tenth of the window.
   - **Last-resort trimming.** If the latest tool results alone would leave no room, they're trimmed *for the
     request only* (`fitToolResults`). The stored history keeps them whole.
   - `datedSummaries` stamps each summary with when it was made, so usage the provider reported before the
     summary doesn't size the reply's limit.
9. **Streaming.**
   - `message_update`, `tool_execution_start` and `tool_execution_update` events schedule a `pushTurn` at most
     every **40 ms**.
   - `pushTurn` converts the messages since the start of the turn, plus the message still streaming, plus partial
     tool details, into the assistant `UiMessage`, and emits it whole. The UI replaces the turn; it isn't sent as
     deltas.
   - `message_end` and `tool_execution_end` also **save** the full history.
   - Each assistant message gets `genMs`, the time from its first output token to its end, which the UI turns into
     tokens per second.
10. **End** (`finally`):
    - save the history and release computer use;
    - for an `openai-compatible` provider (LM Studio and similar), re-read the model's real context size, since
      it's only known once the model has loaded;
    - return unread nudges to the queue;
    - emit `end`. An error the transcript already shows is only marked `failed: true`, so it is reported once.
11. **After the run:**
    - Build mode auto-advance, workflow clean-up and the final commit (see [spec-to-ship](../spec-to-ship/README.md));
    - a `report` event, which becomes a desktop notification when Cloth isn't in front;
    - `retitle`.

Usage made by the run is attributed with `usage.run({source: 'chat', ref: id})`.

### Comparing the output with the request

`finishTurns` (`agent/finish-turn.ts`) also asks the model to check exact wording, because tests it wrote can expect the
same wrong text. When the model is about to end its reply, Cloth sends it one hidden message with the exact texts from the
request and asks it to run the program, trigger each one, compare what comes out and fix any difference.

- **When:** files changed in this run, the chat can write and run any command, and `exactTexts` finds something. That means
  text in backticks or quotes that reads like a message or a format; commands, code, names and fenced blocks don't count. An
  approved plan uses the requests made before it.
- **Not when:** Build or OpenSpec is running (they have their own checks), a nudge is waiting, or it already ran in this run.
- The message is `<output-check>`. The UI, titles, side questions and memories skip it, so the reply stays one turn, and
  `lastReplyText` keeps the summary that came before it.

### When the model fails or is stuck

- **Stopped.** A reply the person stops says Stopped in its stats line (`UiMessage.stopped`). It is not a failure, so no card shows.
- **Failed.** The reply keeps the raw error. `FailureCard.tsx` shows it in plain words with the fix as the main button
  (`shared/model-failure.ts › modelFailure`): start Lemonade and carry on, open Models, use another model, or try again. The raw
  text is behind Technical details. A model whose server was never started fails the same way, with the message kept.
- **Stuck** (`agent/stuck.ts › StuckWatch`), for models on this computer or network only: the same step failed 3 times, 3 steps
  failed in a row, the same step gave the same result 3 times in a row, or the reply stayed empty after its retry. What the
  person denied doesn't count, nor does waiting on a command.
- **Offer** (`agent/stronger.ts › StrongerOffers`, `StuckCard.tsx`): names a stronger model the user already has (heavy tier,
  careful tier, default, starred, other cloud models, then larger local ones; none means no offer) and shows the exact text:
  the last message, the last error and up to 4 files touched. Files that look secret (`.env`, keys) are left out, and
  so are the files of container chats. Nothing is sent until **Send this once**, which stops the run, asks that model one time and sends its advice
  to the chat. The chat keeps its own model. The offer goes away when the model succeeds, on a new message, or on
  **Keep trying here**.
- Events: `stuck` with the offer or null. API: `chat.stuckOffer`, `askStronger`, `dismissStuck`.

### Stop, rewind, resend

- **`abort(id)`** stops the running agent, or cancels the `starting` controller. A run stopped during setup still
  saves the user message.
- **`rewind(id, uiMessageId)`** cuts the history at that message. If it was the first user message carrying a
  summary, the summary is kept in `carry` and re-attached to the next message, so an earlier compaction isn't lost.
- **`resend`** = rewind + run the same content again.
- **Regenerate** in the UI resends the user message before the reply.
- **`undoChange(id, toolCallId)`** restores a file from its checkpoint; see
  [permissions-and-safety](../permissions-and-safety/README.md).

## Queue and nudges

A message written while the chat is working can go two ways:

| Composer action | What happens | Where it lives |
|---|---|---|
| **Enter** (nudge) | `chat.nudge(id, input)`. Held in main and handed to the agent at the next `turn_end` with `agent.steer()` (`steeringMode = 'all'`). The agent reads it before its next model call and carries on | Main process, `HeldNudge[]`; `nudges` events keep the UI in step |
| **Send when done** | `enqueue(sessionId, m)` in `lib/queue.ts`. Sent as a normal message once the chat is free (`drain`) | Renderer zustand store, not saved across restarts |

How a nudge travels:
- One written while the run is still preparing is delivered together with the first message.
- When the agent reads it, it appears in the transcript where it landed (the `message_end` of that user message).
- A run that ends or is stopped before reading it **returns** it (`returnNudges` → event `nudges.returned`), and
  the renderer moves it to the queue.
- `drain` runs when a reply ends, plus a fallback effect whenever `running` turns false.

## Summarising (compaction)

`compaction.ts`. Triggered automatically (above), or by hand with `chat.compact(id, {instructions})` or `/compact`.

### Budget

`budget(window)`:

| Value | Formula | Meaning |
|---|---|---|
| `threshold` | 0.75 × window (`AUTO_COMPACT_AT`) | Summarise once the history reaches this |
| `keep` | min(20,000, 0.3 × window) | Recent tokens kept verbatim |
| `reserve` | window − threshold | Room for the reply, tool results and the summary call |

### Estimating

`estimateHistory(messages, since)` uses the last provider-reported usage plus the estimated tokens after it. Usage
reported before `compactedAt:<id>` (kv) is ignored, because it describes the longer history.

### Cut

`planCompaction(messages, keep, {steps})` finds the cut with `findCut`:
- never inside a tool call / tool result pair;
- with `splitTurns`, it may cut *inside* a turn, between steps.

The plan holds `older` (to summarise), `previous` (an earlier summary, which is folded in) and the kept tail.

### Summary call

`summarize(providers, model, older, {previous, instructions, contextWindow})`:
- uses `pi-coding-agent`'s `serializeConversation`;
- the system prompt asks for a context checkpoint in a fixed format that keeps exact paths, names, commands,
  errors and decisions, with In Progress and Next Steps sections.

### Result

`compactedHistory`: system messages, then the summary wrapped in `<conversation-summary>` riding on the first kept
user message as a text block, then the kept messages.
- A mid-turn summary uses a preamble telling the model to carry on without stopping to report.
- The summarised messages are appended to the `archive` column.
- The UI shows them marked `archived`, and shows the summary on the message that carries it.

### Strip tool results

`stripToolResults(id)` is the cheaper alternative. It replaces every tool result's output with a short note, so
the model sees that it was removed, while the UI still shows the original. It sets `compactedAt`.

### Events

Summarising emits `compacting` and then `compacted` (with `error` on failure, except when stopped).

## Context meter

`chat.contextUsage(id)` returns `ContextUsage`:
- `tokens`, `window` (and `estimated` when the provider doesn't report a size; 32,768 is the fallback) and
  `threshold`;
- a breakdown into system, tools, skills, summary, user, assistant and tool results, scaled to the total;
- the chat's `cost`, including agents it handed work to.

`refreshLimits` re-queries the provider for the model's window and output limit in the background. This is why
changing the model no longer blocks the UI.

## Attachments

`attachments.ts`, limits:

| Limit | Value |
|---|---|
| Attachments per message | 10 (`MAX_ATTACHMENTS`) |
| Image size | 5 MB; PNG, JPEG, GIF, WebP become `ImageContent` |
| File size | 100 MB |
| Text kept per file | 120,000 characters (marked truncated beyond that) |

- PDF, DOCX and HTML are extracted to text with the knowledge base's extractors.
- Other files are read as UTF-8 text.
- Files are wrapped as `<attached-file name="…">…</attached-file>`. `parseFileBlock` reverses this so the
  transcript shows a chip instead of the text.
- The composer takes files from the picker, drag and drop, or paste (`clipboardData.files`).
- **Attach** opens the system picker straight away: `app.pickAttachments()` shows one native dialog for files,
  photos and videos, and on macOS folders too (Windows and Linux can't pick files and folders in one dialog).
  `readPickedFiles` in `attachments.ts` reads the picks; a folder adds the files inside it, sorted, skipping hidden
  files, `.git` and `node_modules`, up to the 10-file limit. On phones Attach opens the phone's file picker.

## Titles

`retitle(id)` runs after each successful run:
- It runs when AI titles are on (Settings `aiTitles`) and the user hasn't typed a title.
- It's due after the first user message, and once more when there are at least 4, since the subject is clearer
  by then (`titleTurns`).
- It sends an excerpt (first two user messages, the first reply, the last two user messages, each clipped) to
  `titleModel` or the chat's model with `TITLE_SYSTEM`: 2–6 specific words, sentence case, no generic words.
- `cleanTitle` strips quotes and punctuation.
- If the user renamed the chat meanwhile, the AI title is discarded.

## The chat list (renderer)

### Groups

The list is headed **Chats** and shows one project at a time (`ProjectSwitcher.tsx`). The card at the top has the project's
name and, under it, the branch its folder is on (`projects.branch`, else the folder's name). Clicking it lists every
project and **Other chats**, the chats in no project. Each row says **Needs you**, spins while a chat runs, or gives the time
of its newest chat; Other chats gives its number of chats. Without any project there's no card, only the chats.

`shownGroup()` picks the project: the one picked in the switcher, else the open chat's. Opening or starting a chat goes
back to following the open chat. Archiving or deleting the open chat keeps the project on show. **New chat** starts in the
project on show (`newChatHere`), from the sidebar's New chat row, the + beside **Chats**, or Ctrl+N. Filtering
searches all projects and shows the matches under each project's name.

A chat's row says **Needs you**, spins while it runs, or gives how long ago it changed (`timeShort`). Within a group, `ordered()` puts unplaced chats first (newest `updatedAt` first), then placed chats
by `sortOrder`.

### Pinned

Pinned chats show in a **Pinned** section at the top of the list, in the order they were pinned
(`splitPinned` in `shared/chat-order.ts`), and leave their project or ungrouped group while pinned. Pin and Unpin
are on the chat's menu and on the row's hover buttons. `chat.pin(id, on)` writes `pinnedAt` into the config
without touching `updated_at`, like reordering. Pinned rows can't be dragged; unpin first. The phone list shows
the same section. It sits above the project card, whatever project is on show.

### Manual order

Drag a row (a ghost follows the pointer) to reorder it. `chat.reorder(ids, clear)` writes `sortOrder` into the
config **without touching `updated_at`**, because reordering isn't activity.
- Dragging over the project card opens the switcher. Dropping on a project there moves the chat to that project, clears its order and adopts the project's folder.
- **Esc** cancels a drag.
- **Alt+↑/↓** moves the open chat.
- "Sort by date" on the project card's menu (right-click or **···**) clears the order.

### Context menu

`ContextMenu.tsx` is generic, shown through a portal and kept inside the window. Entries are `item`, `sub`,
`confirm` or `sep`.

### Export

"Export chat…" on a chat's menu, and "Export N chats…" on the project card's menu, call `chat.exportChats(ids, name)`.
The save dialog picks the format by extension (`main/agent/chat-export.ts`):
- **JSON** (`format: 'cloth.chats'`): each chat's full `ChatSession` and every `UiMessage`, tool calls and results included.
- **Markdown**: a settings table, then the conversation with thinking and tool calls folded into `<details>`.
  Fences grow past any backticks in a result.

On a chat:
- Rename (inline, also **F2**);
- Pin / Unpin;
- Move to a project (submenu);
- Archive / Unarchive;
- Delete, confirmed inside the menu.

The **menu key** and **Shift+F10** open it from the keyboard.

### Delete

`chat.remove(id)`. The UI shows a "deleted" toast and forgets the chat's unsent draft.

## The chat header (renderer)

`Switcher.tsx › Breadcrumb` shows **project / chat**, and each part opens a searchable popover (↑↓, Enter):
- **Project:** picking one opens its newest chat, or creates one if it has none.
- **Chat:** Recent and Archived tabs, plus "New chat in …". **Ctrl+P** toggles it.

Chats with no project show "Chats" as the first part.

On a phone the header shows the chat's name with where it works under it, such as "cloth-site on your Mac", and the ··· menu
opens the side panel (Files, changes and more).

At the far right (desktop), **Open sidebar / Close sidebar** (⌘⇧D) shows or hides the side panel. The **··· menu** left of it
(`HeaderMenu.tsx`) has the rest:
- Rename, which turns the title into a text box; Write a new title with AI, for a title Cloth or you wrote before;
- Move to project; Chat setup, which opens the Setup tab; Archive or Unarchive; Delete;
- **Show overview** (desktop) toggles the chat overview (below);
- **Fullscreen** (desktop) hides the app sidebar and the side panel so only the chat shows. The header then has an Exit
  fullscreen button;
- **Open folder** (desktop) opens the chat's folder in the system file manager (`app.openPath`).

### The chat overview

`ThreadOverview.tsx` floats over the chat, or sits in the side panel once pinned. `chatOverview` (`lib/overview.ts`) reads
the chat's messages, subagents' included, and a section shows only when it has something:

| Section | Holds |
|---|---|
| Changes | Each file the chat changed with its lines added and removed, undone changes left out; the branch; **Review N files**, which opens Changes with everything uncommitted in the folder |
| Made in this chat | Swatches and plans, each once, newest first |
| Checks | The latest test, type and lint commands the chat ran, with their result. A pass turns into "Changed since" once a file changes after it. A failure hidden by a pipe is read from the output. A failed command that ran two checks is one row, since it can't tell which failed |
| Sources | Web pages read, and documents and pages the replies cite |

A new chat says "Nothing here yet" with its folder and branch.

## The new-chat screen (renderer)

An empty chat (`NewChat.tsx`) asks "What would you like done?" with four starting points. On the desktop, Chat opens on
it when no chat is open.
- **Ask about a folder** and **Fix or build something** use the chat's folder, or ask for one and set it, then put a
  first message in the box to finish or send.
- **Write from my files** picks files, attaches them and drafts the request.
- **Do something regularly** opens a new automation.

It works before a model is set up: the message can be written, and a notice offers **Set up a model**, or a model picker
when there are models but no default. A chat made before there was a default model takes the default once there is one.

## The transcript and composer (renderer)

### Rendering

- User bubbles, and assistant turns made of Markdown text, collapsible thinking, tool trace cards and activity
  groups (`lib/activity.ts › groupTurn`, `planRun`).
- **Steps** (`components/Activity.tsx`, `StepDetails.tsx`, `lib/step-details.ts`): a finished group is one line,
  "Worked for 6.3s", with what was done or how many steps failed. It opens to a row for each step: Thought, Edited with
  its line counts, Ran, and Explored for reads and searches that follow each other (`stepRows`). A row opens under a thin
  line to what fits the step: a command in a terminal card with the failing lines in red, a diff with **Undo**, sources, or
  the arguments and the answer. An answer that is a list of names shows as two columns, five first (`resultItems`), with
  **View raw** and **Copy**. Plan runs and agent runs use the same rows.
- **Your messages are Markdown too** (`Markdown` with `user`): headings, lists, links, bold, code and tables, with
  the line breaks as typed (`.prose-user` keeps them; Markdown would join them) and nothing scrolling sideways (long
  lines, links and code blocks wrap). `/skill` and `@agent` tags show as tokens (`tagLinks` in
  `shared/message-tags.ts` turns them into `#skill:` / `#agent:` links outside code; in code they stay as written).
- **Pasting keeps formatting** (`markdownFromPaste` in `lib/copy.ts`): formatted text from a web page, a document or
  an email (headings, lists, quotes, code, tables, links, bold, italic) comes into the message box as Markdown, as one
  undoable step. Plain text, text that is already Markdown (a copy from a chat or a README) and code from an editor
  (styled spans) paste as they are. Google Docs' whole-copy `<b>` isn't taken as bold. Copying from the transcript
  already gives Markdown and HTML (`copySelection`).
- Special cards: plans, question rounds, stage gates, OpenSpec steps, swatches, agent runs and changed files with
  Undo.
- **A swatch shows once**, at its latest version: when a swatch is published again, the earlier cards for it are
  left out of the transcript (`olderSwatchTraces` in `lib/activity.ts`, passed down through the `OlderSwatches`
  context).
- **The step in progress.** While a turn streams, its last activity group shows one live line with what Cloth is
  doing, in the present tense (`liveStep` in `ToolTrace.tsx`): Reading `src/App.tsx`, Running `npm test`, Using the
  skill `frontend-design`, Using playwright `browser navigate · http://…`, Asking `Code reviewer`. Finished steps
  read in the past tense (`toolVerb`). The same wording is used in plan runs, agent runs and subagent cards.
  - A step is named as soon as the model starts writing the call: a tool call in the reply still streaming in comes
    through as `status: 'running'` with `writing: true` (`toUiMessages`), its arguments filling in as they arrive,
    so a long file write shows "Writing `path`" rather than waiting for the call to finish.
  - Between steps it says Thinking (the model is reasoning) or Working (a short pause before the next step). The
    reply itself shows as it streams.
  - **Timers count from the real start** (`lib/since.ts › useSince`): each tool trace carries `startedAt`, the time
    the reply that made it began (`toUiMessages`). The live line counts from its group's first step, a plan run's
    header from the run's first step, an agent run from its hand-off. So switching tabs, or reloading, shows the
    same time instead of starting again from 0. A stretch with no step yet (only thinking) counts from when it was
    first seen this session (`firstSeen`).
  - **A hand-off shows as an agent run from the start.** The `task` tool reports the run (no steps, "Starting")
    as soon as the job is set up, before any queue wait or worktree; a queue wait says "Queued" (`queued`).
    While the call is still being written, or pending in a running chat (also after a window reload, since
    `messages()` passes the running chat's pending calls), `toUiMessages` fills in a run from the call's own
    arguments (`pendingRun`). A reply in history cut off mid-call gets no placeholder.
- Under each reply: model name, token counts, cost (with agents' share) and sources.

### Scrolling

- "Stick to bottom" while the user is near the end (within 120 px).
- Scrolling up by hand releases it.
- **Jump to latest** shows only when there's something below.

### Copy

The copy button and Ctrl+C on a selection both write Markdown as `text/plain` and clean HTML as `text/html`
(`lib/copy.ts`):
- Empty text blocks around tool calls are dropped, so a copy starts with the first real line.
- A selection inside one code block copies the plain code.
- Buttons, icons and hover cards are left out (`data-nocopy`).

### The message box

- `/` opens one menu in three groups (`shared/slash.ts`): ways to work (`/plan`, `/openspec`, `/squads`), this chat
  (`/undo`, `/compact`, `/fork`…) and skills. `@` opens the agent and file picker.
- `/openspec` and `/squads` show as a chip in the box; its × leaves that way of working. A message that starts with
  `/plan` or `/openspec` switches first, then sends the rest.
- **Enter** sends. While Cloth works it adds a message Cloth reads after the current step; while Cloth waits for an
  answer or an approval it answers that. **Alt+Enter** or **Send when done** queues it. The placeholder says which.
- Skills and agents named inline are highlighted.
- Unsent text is saved per chat in `localStorage 'cloth.unsent.<id>'`: 300 ms after typing stops, when leaving
  the chat, and on window unload. It's restored when the chat opens and cleared when the message is sent or the
  chat is deleted.
- Boards' "Open in chat" leaves `cloth.draft.<id>`, which takes precedence once.

### Composer bar

`ComposerBar.tsx`: **+** (files and images, folder, skills and commands, agents), **Mode** (Chat, Plan, Build),
**Permissions** (Manual or Auto, and the Private chat switch), what the chat has cost, the context ring, and one button that says **Send**, or
**Stop** while Cloth works. The cost is `ContextUsage.cost`, so it counts agents the chat handed work to; a model with no
price shows $0.00, and a box under about 340 px hides it. Knowledge, skills and tools are set in the Setup tab. On a narrow box the icons and the
context number go, never the names.

The quiet line under the box (`QuietLine.tsx`) has a folder button, a branch button and, on the right, the
model with its reasoning level. The folder menu picks the folder, and its **Run commands in** picks this computer or a
container and offers to set up a container runtime when none is there. The branch button shows only for a git folder. Its
menu has Branches (find, switch, create) and Worktrees (start, switch, merge back, leave). In a container, branches can't
be switched. Changing the model applies straight away; the context ring updates
when the provider answers.

### The strip and its glow

The strip above the box (`Strip.tsx`, worked out by the pure `buildStrip` in `lib/strip.ts`) says one thing at a time,
in this order: an approval or question, the running step, a plan or stage waiting for the user, changes
waiting in a container, how the last run ended, Ready. With a task list it names only the task
being worked on, with its place in the list in front, such as "3/5 Run the tests". Its arrow opens the details (`WorkBarBody`: tasks, agents,
stages, cost; or the OpenSpec steps).

A faint glow passes across the strip, behind its text (`StripGlow.tsx`): blue while working, amber while waiting for the
user, one green pass when done, none when idle. The message box itself never animates; its border takes the same colour.
The glow only changes `transform`, in `cqw` and not `%`, so the compositor runs it and it keeps moving while a reply
streams in. It stops while the window is hidden, and with reduced motion only the coloured border is left.
Once done, the borders go back to grey and only the tick stays green, so no green lines cross where the strip meets the box.

A plan waiting for approval takes the strip's place (`PlanPopup.tsx`); see
[permissions-and-safety](../permissions-and-safety/README.md).

### Private chat

`privateChat` on a session keeps it on this computer (`src/main/agent/private-chat.ts`). In every run, and in every job
the chat starts:
- only models at a local address are used, for replies, titles, side questions and summaries; another model is refused
  with a plain message. Models a local server relays to a cloud (`…:cloud`, `…-cloud`) count as not local;
- web tools, custom tools, connected apps, image generation and computer use are off;
- knowledge collections searched through a hosted embedding model are left out;
- a stronger hosted model isn't offered.

It belongs to that chat and isn't shared with others; a fork keeps it. Commands the agent runs in the folder can still
use the network: Permissions decides those.

## API surface (`chat.*`)

| Group | Calls |
|---|---|
| Sessions | `list`, `get`, `create`, `update`, `remove`, `reorder`, `pin`, `useAgent`, `retitle` |
| Messages | `send`, `resend`, `messages`, `rewind`, `abort` |
| Nudges | `nudge`, `unnudge`, `nudges` |
| Context | `contextUsage`, `compact`, `stripToolResults`, `setup` |
| Approvals and questions | `pendingApprovals`, `resolveApproval`, `pendingQuestions`, `answerQuestion`, `undoChange` |
| Workflows | `approvePlan`, `startWorkflow`, `advanceWorkflow`, `stopWorkflow`, `setWorkflowAutonomous` |

Events go out on `chat`, with the `ChatEvent` union: `start`, `message`, `end`, `title`, `setup`, `approval`,
`approval-done`, `question`, `question-done`, `compacting`, `compacted`, `report` and `nudges`.

## Tests

`chat-strip`, `private-chat`, `chat-archive`, `chat-order`, `chat-picks`, `chat-shared-setup`, `chat-titles`, `chat-cost`, `auto-compaction`, `context-limit`, `cut-off-reply`, `strip-tool-results`, `nudge`, `send-ready`, `reply-speed` and `attachments` (all `tests/<name>.test.ts`). They drive `ChatService` with stubbed providers, or `scripts/mock-llm.mjs`.

## Known gaps

- The send-when-done queue lives in the renderer and is lost on restart. Nudges are lost too if the app quits
  mid-run.
- `configOf`'s explicit field list (`session-config.ts`) is easy to forget when adding a config field.
- The 32,768-token fallback window can trigger early compaction on models whose window the provider doesn't
  report. Setting a context limit on the chat fixes it.
