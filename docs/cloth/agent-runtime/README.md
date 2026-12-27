# Agent runtime and tools

How a Cloth agent is assembled for a run: the tool scope, the system prompt, the pi `Agent`, and every built-in
tool with the conditions it's offered under.

- How a chat drives a run: [chat](../chat/README.md).
- Who may approve what: [permissions-and-safety](../permissions-and-safety/README.md).

## Code map

| File | Role |
|---|---|
| `src/main/agent/runtime.ts › AgentRuntime` | `systemPrompt()`, `toolset()`, `createAgent()`, `setup()` (token cost per tool and skill), `tryTool()`, the `generate_image`/swatch/mockup/theme/computer tools (`task` is in `task-tool.ts`) |
| `src/main/agent/tools.ts` | `ToolScope`, the `BUILTINS` table (each entry has a `when(ctx)` condition), `buildTools()`, usage wrapping |
| `src/main/agent/workspace.ts` | Folder tools: `read`, `ls`, `find`, `grep`, `write`, `edit`, `ast_grep`, `ast_edit`, `lsp`, `git_diff`, `bash`/`powershell`, `shell_output`, `shell_stop`. Path confinement, the change pipeline, `ApprovalService`, `CheckpointStore` |
| `src/main/agent/shell.ts` | Git Bash discovery, a working folder that carries over between commands, `BackgroundShells`, `terminal_read` |
| `src/main/agent/rules.ts` | Folder notes (`AGENTS.md`/`CLAUDE.md`), ast-grep rule checks on changed files |
| `src/main/agent/hub.ts`, `admin.ts` | Hub tools: create tools, skills, agents, automations, MCP servers and providers; read other chats |
| `src/main/agent/strip.ts` | Strip tool results to free context |
| `src/main/agent/unslop.ts` | The writing-style section every system prompt starts with |
| `@earendil-works/pi-agent-core` | `Agent`: the loop, steering, `prepareRequest`, parallel tool execution |
| `@earendil-works/pi-coding-agent` | The base read, ls, find, write, edit, bash and PowerShell tools Cloth wraps |

## The tool scope

`ToolScope` (`tools.ts`) is the single description of what a run may use. It's built from:
- a chat: `ChatService.runScope`;
- an agent or subagent: `agentScope` and the `task` tool;
- an automation;
- a board ticket run.

| Field | Effect |
|---|---|
| `workspace`, `container` | Folder tools exist only with a workspace. A container replaces the host shell with `docker exec` |
| `fileAccess`, `shell`, `autoApprove()`, `permissions()` | Write access, the shell tool, what runs without asking. Derived from the permission mode |
| `sessionId` | Present for chats. Without it (automations), nobody can approve, so writes need an auto policy and commands need an allowlist or a container |
| `depth` | 0 for the chat agent, 1 inside a subagent. Subagents get no `task`, no planning tools, no hub tools and no images |
| `knowledgeEnabled`, `collectionIds` | `rag_search` and the knowledge section |
| `skillsEnabled`, `skillsOff`, `skillsAlways`, `skillNames` | The skill list and `skill_use`. Always-on skills are inlined in the prompt |
| `webEnabled` | `web_search`, `web_fetch` |
| `customTools`, `toolNames` | User-made tools (all enabled, or a named subset) |
| `subagents`, `autoTiers`, `agentId` | `task`, tier picking, which saved agents can take work |
| `codeIntel` | The `lsp` tool and type checks after edits |
| `images`, `computerUse` | `generate_image`, `computer` |
| `mcpServers` | External MCP servers whose tools are added as `mcp__<server>__<tool>` |
| `disabledTools`, `onlyTools` | Name filters. `onlyTools` is an automation's exact list |
| `commandAllow` | An automation's command allowlist: these may run without asking, anything else is refused |
| `workflow()`, `openspec` | Build mode stage and OpenSpec state, which unlock their tools and restrict others (docs-only stages) |

## The system prompt

`AgentRuntime.systemPrompt(scope, extra)` builds sections in a fixed order, so the prefix stays cacheable:

1. **Identity:** "You are Cloth…", today's date, "precise and concise", Markdown, and a hint to use ```mermaid for
   diagrams.
2. **Writing style** (`UNSLOP`).
3. **Knowledge base:** only when collections are in scope; lists each collection with its document count and
   tells the agent to cite `[n]`.
4. **Skills:** the list of skills (name and description) for `skill_use`, minus Off skills. Always-on skills
   follow as `## Skill: <name> (always on)` with their full instructions.
5. **Web:** when its pack is open.
6. **Subagents:** top level only, when the plans pack is open. Until then only the saved agents are listed.
   - When to use `task` and when not to; the access levels (reader, writer, operator); `kind: "check"` for
     verifiers.
   - The saved agents that can take work.
   - With auto tiers: plan with `todo_write`, pick the cheapest tier that gets each step right, write briefs that
     stand alone, treat reports as claims to check, send work back at most twice.
7. **External tools:** the MCP servers whose tools are loaded, with an extra note for Playwright.
8. **Images:** when an image model is configured and the pages pack is open.
9. **More tools** (`load_tools`), and **Questions**: `ask_user` instead of guessing. `todo_write` guidance comes with the
   plans pack.
10. **Workspace.** The wording depends on the case:
    - **Folder or container:** for a container, "isolated copy mounted at `/workspace`, changes stay in the copy";
      otherwise "the root is X, use relative paths".
    - **Exploration advice:** batch reads, cite line numbers, prefer `ast_grep`, use `git_diff`.
    - **What changing files means here.** In a chat, Auto and Manual both apply changes without asking (the user
      can undo each one); Manual only stops for risky actions, which the permissions section explains. The
      "the user reviews each change as a diff" wording is used only when the policy isn't `all` (older set-ups).
      Unattended runs are told "nobody is watching". Plan mode and read-only chats are told they can't change files.
    - When writable: texts and formats the request spells out reach the user exactly as written, tests take their
      expected values from the request, plus the formatting and linting behaviour (see
      [code-intelligence](../code-intelligence/README.md)).
    - `lsp` usage when code intelligence is on.
    - **The shell:**
      - bash in a container, bash on macOS/Linux, PowerShell on Windows (plus `bash` when Git Bash exists);
      - the host's quirks (`hostShellNote`; for example macOS's bash 3.2 and BSD tools);
      - the 5-minute default timeout;
      - start servers with `run_in_background`;
      - in a container, servers must listen on `0.0.0.0` (ports are forwarded).
    - **Coding rules:** Cloth's built-in `CODING_RULES` (agents that can write), the folder's `AGENTS.md` or
      `CLAUDE.md` (the first found, up to 12,000 characters), and a note that changed files are checked against
      ast-grep rules. See [code-intelligence](../code-intelligence/README.md).
11. **Instructions:** the project's, the agent's and the chat's own (`extra`).

The permission mode, the Build mode stage and the OpenSpec step are **not** in this prompt. They're appended as
separate system messages when they change (see [chat](../chat/README.md), step 7).

## Building the agent

`createAgent(opts)`:
- `providers.resolve(model)` turns a `ModelRef` into a pi model object with the provider's API style and compat
  flags.
- `thinkingLevel` is the chat's effort when the model reasons, else `off`.
- `tools: toolset(opts, true)`, wrapped so each call is logged as usage.
- `getApiKey` reads the provider's key (decrypted), or `'cloth-local'` for keyless local servers.
- `toolExecution: 'parallel'`: independent tool calls in one step run together.
- `transformContext = pruneScreenshots`: only the latest few computer-use screenshots go to the model.
- `usage.track(agent)` records each assistant message's tokens and cost.

`toolset(parent)` = the `BUILTINS` whose `when(ctx)` is true + workspace tools + `terminal_read` + custom tools +
`task` + `generate_image` + swatch, mockup and theme tools + `computer` + MCP tools. Then `disabledTools` and
`onlyTools` are applied, and `extraTools` added (used by workflows).

## Tool packs

`src/shared/tool-packs.ts` puts every built-in tool in a pack: core, code, web, knowledge, plans, pages, setup, 3d and
audio. A chat starts with **core**, and with **code** too when it has a folder; `ToolPacks` (`packs.ts`) opens the
others when needed.

- **What the model sees and what can run are separate.** The agent holds every allowed tool. Before each request
  `declared()` leaves out the tools of packs that aren't open. A tool called by name before its pack is open still
  runs, and opens the pack.
- **A pack opens when** the model calls `load_tools`, the user's message asks for it (`asks` in the pack, or a tool's
  name), a loaded skill or a system section names one of its tools, or one of its tools is called. It stays open for
  that chat. Opening a pack also adds its part of the system prompt (`pack-guides.ts`).
- **Loaded tools join where they were loaded.** `declared()` replays the chat and puts a pack's tools in a system
  message at the point that opened it, so what was sent before stays the same and stays in the provider's cache. Models
  that can't take tools mid-chat get the full list at the start, as pi-ai does for them.
- **Always open:** `code` in a chat with a folder (unless it is switched off), `plans` in Plan, Build and `/openspec`
  (even if switched off), `knowledge` when the chat has chosen collections, `web` for a saved agent with web on, and
  any pack whose tools a saved agent's instructions name.
- **MCP tools** stay hidden until the server is loaded with `mcp_discover`, named in a message, called, or listed by
  the chat's saved agent.
- **Runs outside chats** (automations, exports) and runs given a list of tools get all of theirs from the start,
  except `3d` and `audio` (`chatsOnly`), which they get only when their tools are named or the user turned the pack on.
- **Switches:** `settings.toolPacks`. Every pack is on. There is no page to turn one off; `Settings › MCP` offers **Turn on**
  for a pack that was turned off before. A
  tool an agent, automation or squad names is given to it either way.
- **Cost:** `toolPackReport()` counts the real definitions and system prompt at 4 characters a token, the same as the
  context meter. `tests/tool-packs.test.ts` keeps a new chat with a folder open under 7,000 tokens.

## Built-in tools

"Chat" means `sessionId` is set; "top" means `depth = 0`.

| Tool | Offered when | What it does |
|---|---|---|
| `todo_write` | chat, top | Replace the todo list. The UI shows it in the work bar; subagents can be bound to a `step` |
| `present_plan` | chat, top, Plan mode | Propose a plan; the user approves Auto or Manual (`chat.approvePlan`) |
| `ask_user` | chat, top, approvals available | Ask one question with optional options or multiple choice; the run waits (`PendingQuestion`) |
| `ask_questions`, `finish_stage` | Build mode stages | Grilling rounds and stage gates; see [spec-to-ship](../spec-to-ship/README.md) |
| `openspec`, `openspec_step` | OpenSpec mode | Run the bundled OpenSpec CLI, report a step |
| `rag_search` | collections in scope | Hybrid search over the knowledge base; returns numbered hits to cite |
| `rag_index` | chat, top, knowledge on | Add files or folders to a collection |
| `web_search`, `web_fetch` | web on | See [web-search](../web-search/README.md) |
| `skill_list`, `skill_use` | skills on | List skills; load one's instructions, or one of its bundled files |
| `skill_create` | skills on, chat, top | Write a new skill |
| `tool_create` | custom tools on, chat, top | Make a custom tool (origin: agent) |
| `session_list`, `session_read` | chat (hub) | List and read other chats; "what did we decide in X" |
| `agent_create`, `automation_create`, `mcp_server_add`, `provider_add` | chat, top (hub) | Set Cloth up from the chat. Each goes through `HubAdmin` (`admin.ts`) |
| `read` | workspace | Line-numbered read; `paths` reads up to 10 files at once |
| `ls`, `find`, `grep` | workspace | List, glob and regex search. Skips `node_modules`, `.git`, `dist`, `out`, `build`, `.next`, `target`, `.venv`, `__pycache__` |
| `ast_grep`, `ast_edit` | workspace (`ast_edit` writable) | Structural search and rewrite (`@ast-grep/napi`, with Go, Java, Python and Rust grammars) |
| `git_diff` | workspace | Uncommitted, staged, or against a ref. Capped at 60,000 characters; refs validated by `SAFE_REF` |
| `lsp` | workspace + code intelligence | Definition, references, hover, outline, diagnostics |
| `write`, `edit` | workspace, writable | Through the change pipeline below |
| `bash` / `powershell` | workspace + shell + (chat, allowlist or container) | Run a command; `run_in_background` for servers |
| `shell_output`, `shell_stop` | background shells available | Read new output of, or stop, a background command |
| `terminal_read` | chat with terminals | Read what's on screen in the user's Terminal tabs (never types into them) |
| `task` | subagents on, top | Delegate to a subagent; see [agents-and-subagents](../agents-and-subagents/README.md) |
| `generate_image` | images, chat, top, image model set | See [images](../images/README.md) |
| `publish_swatch`, `publish_mockup`, `look_at_mockup` | swatches on | See [swatches](../swatches/README.md) |
| `chat_theme` | themes available | Make or change a chat theme |
| `computer` | computer use on, model sees images | See [computer-use](../computer-use/README.md) |
| `mcp__server__tool` | server in scope and running | See [mcp](../mcp/README.md) |
| custom tools | custom tools on | See [custom-tools](../custom-tools/README.md). Command-type custom tools are left out in Plan mode and docs-only stages |

## Folder tools in depth (`workspace.ts`)

### Confinement

`confine(root, p, {read})` resolves the path against the workspace and follows links with `realpath`. Anything
that ends up outside is refused. Read-only tools may follow a linked `node_modules` (`DEPENDENCY_DIRS`), because
Build mode worker trees link the chat's.

### The change pipeline

`commit(files, kind)` is shared by `write`, `edit` and `ast_edit`:

1. Drop files whose content doesn't change. For each remaining file, make a unified diff and count lines added and
   removed (`makeDiff`).
2. In a docs-only stage, refuse anything outside the docs paths.
3. **Risk check.** `pathRiskResolved` checks a write that a link leads out of the folder. Never applied in a
   container.
4. **`ask()`**, one approval for the whole batch:
   - Plan mode refuses (`PLAN_REFUSAL`).
   - With a command allowlist, unknown commands are refused, and risky ones need the person
     (`NEEDS_PERSON` when there's nobody).
   - A chat in Auto clears the risk.
   - An auto policy (`all`, or `edits` for file changes) returns at once.
   - Otherwise `approvals.request(...)` waits for Allow, Deny or Always.
   - Deny throws a message telling the model not to retry.
   - Always switches the chat to auto for edits or for everything.
5. **Checkpoint** each file (`CheckpointStore.record(sessionId, checkpointId, {abs, before, after})`), then write.
   The `FileChange` is pushed onto this call's state and every parent's, so a subagent's changes also appear on
   the `task` call.
6. **Notes appended to the tool result**, so the model fixes problems in the same turn:
   - **Type check:** for up to 5 changed files in a language with a server, error diagnostics with a 12 s
     timeout. Skipped while jdtls is importing.
   - **Coding-rule violations** (ast-grep rules, `rules.ts`).
   - **Formatter and linter output**, when Settings › Code is set to "Cloth runs them".

`runAsCall` and `withCallState` keep a per-call `AsyncLocalStorage` with the tool call id, abort signal,
checkpoint id, `changes` and `notes`. That's how deep helpers attach diffs and notes to the right trace.

### Shell tools

`shellTools`:

| Platform | Shells offered |
|---|---|
| Container | `bash`, via `docker exec` (`scope.container.exec`) |
| Windows | `powershell` (pi's PowerShell operations), plus `bash` through Git Bash when `findGitBash()` finds it. It looks in Program Files and LocalAppData, next to `git.exe`, then any `bash.exe` on PATH that isn't WSL's launcher or a Store alias |
| macOS / Linux | `bash` |

- **Working folder:** each command is wrapped by `withCwdReport` to print a marker with the final folder.
  `CwdReportFilter` strips it from the output, and the next command starts there (`shellCwd`) as long as it's
  still inside the workspace.
- **Risk:** `commandRiskResolved(command, {root, cwd, shell, home})` from `risk.ts` decides whether a command is
  risky; see [permissions-and-safety](../permissions-and-safety/README.md).
- **Timeout:** 300 s by default (`DEFAULT_COMMAND_TIMEOUT`), adjustable per call.
- **Output cap:** 8,000 characters (`capOutput`), keeping the start and the end.

### Background shells

`BackgroundShells` (`shell.ts`) runs commands started with `run_in_background: true`:
- At most 8 per chat. The first look waits 1.5 s and returns early output.
- Output is kept up to 1,000,000 characters.
- `shell_output(id, filter?)` returns output since the last read; `shell_stop(id)` kills the command.
- Each one appears as a tab in the chat's Terminal panel (`showIn(terminals)`).

### `terminal_read`

`terminal_read` returns the visible text of the user's own terminal tabs in this chat (`terminalText` strips ANSI
codes). It's read-only.

## Hub tools (`admin.ts`)

`buildHubAdmin({chat, projects, agents, workflows, settings, providers})` gives the agent narrow ways to act on
Cloth itself:

| Tool | Does |
|---|---|
| `session_list` / `session_read` | List chats; read one's messages |
| `agent_create` | Save an agent |
| `automation_create` | Create an automation |
| `mcp_server_add` | Add an MCP client server |
| `provider_add` | Add a model provider. Keys are left for the user to enter |

Hub tools run only in chats. Most are top level only (`session_list` and `session_read` are also open to
subagents).

## Setup cost

`AgentRuntime.setup(scope, servers)` returns every tool the chat *could* have (its definition's token estimate,
characters/4, whether it's on, and `later` when its pack isn't open yet), every skill (tokens when listed vs when always on), and the knowledge
section's tokens. The Setup tab and the context meter use it.

## Usage

`withUsage` logs every tool call (`usage.tool(name, builtin|custom, ms, ok)`), plus skill loads through
`skill_use`. See [dashboard](../dashboard/README.md).

## Tests

`workspace`, `read-tool`, `shell`, `rules`, `ast`, `hub`, `hub-admin`, `tools-page`, `tools-where` and `planning` (all `tests/<name>.test.ts`). Folder tools are tested against temp folders with stub approvals.
