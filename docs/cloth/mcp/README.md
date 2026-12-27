# MCP (Model Context Protocol)

Cloth works with MCP in both directions:
- **As a client**, it runs external MCP servers (stdio programs or HTTP servers with OAuth) and gives their tools
  to chats, agents and automations.
- **As a server**, it shares its own skills, knowledge, web search and tool and skill creation with other apps
  (Claude Code, Cursor and so on) over local HTTP.

## Code map

| File | Role |
|---|---|
| `src/main/mcp/client.ts` | `McpClientService`: start and stop servers, list tools, turn them into agent tools, approvals, the call log, presets, CA certificate for child processes |
| `src/main/mcp/oauth.ts` | `McpOAuth`: the MCP authorization flow (discovery, dynamic client registration, PKCE, refresh) through the system browser |
| `src/main/mcp/server.ts` | `McpHost`: Cloth's own MCP server on `127.0.0.1:<mcpPort>/mcp` |
| `src/main/mcp/keys.ts` | `ConnectedApps`: a key for each app, what each may do, moving old setups over |
| `src/shared/mcp-setup.ts` | The setup text for each app (`appSetup`) and app names |
| `src/main/mcp/http.ts` | `serveMcp`: stateless Streamable HTTP with **chunked** replies (works around Windows security software that breaks `Content-Length` MCP replies) |
| `src/shared/mcp-config.ts` | Read and write the standard JSON config (Claude Desktop, Cursor, VS Code, Claude Code shapes); `detectServers` reads whatever was pasted |
| `src/shared/mcp-registry.ts`, `src/main/mcp/registry.ts` | The GitHub MCP Registry (`https://github.com/mcp`, `https://api.mcp.github.com/v0.1/servers`): browse and search it, parse official/org/star metadata, prioritize official servers first, and turn an entry into ways to run it (`fromRegistryEntry`, `fillWay`, `rankRegistry`) |
| `src/shared/mcp-select.ts` | `pickedServers`: which servers a chat uses |
| `src/renderer/src/pages/settings/Mcp.tsx`, `pages/mcp/*` | `Settings › MCP`: external servers, `mcp.json`, Share Cloth (including `mcpPort`), connected apps, exposed tools, custom tools (`ToolMaker`), waiting tool review and activity as in-Settings rows and sub-views |

## Cloth as a client

### Configuration (`McpClientConfig`, in Settings `mcpClients`, saved in `~/.cloth/mcp.json`)

`mcp.json` uses the `mcpServers` shape of Claude Code, Cursor and GitHub Copilot (`mcp-file.ts`): `command`,
`args`, `env` for a program; `type: "http"`, `url`, `headers` for an address; plus Cloth's own `disabled: true`,
`approval: "auto"`, `rules` and `oauth`. A VS Code style `servers` object is read too.
- **Secrets** (values whose names say they hold one, as in `shared/secret-fields.ts`) are written as
  `${secret:<server>.<env|headers|url|oauth>.<name>}`. Their values are in `kv 'mcp.secrets'`, encrypted. A plain
  value typed into the file works, and moves out of it the next time Cloth saves.
- **Ids** are kept by server name in `kv 'mcp.ids'` (chats remember servers by id); a server added by hand gets one.

| Field | Meaning |
|---|---|
| `name` | Short name and tool prefix: tools are named `mcp__<name>__<tool>` |
| `transport` | `stdio` (default) or `http` |
| `command`, `args`, `env` | stdio. `${VAR}` is expanded from the environment (`expandVars`) |
| `url`, `headers` | http |
| `oauth` | http: optional `clientId`/`clientSecret`, a fixed `callbackPort`, `scope` |
| `enabled` | On: every chat, agent and automation may use it. Off: never started |
| `approval` | `ask` (each call asks, in every mode, until "Always allow here") or `auto` |
| `rules` | `read` and `change`, each `allow`, `ask` or `off` (`shared/mcp-rules.ts`). `read` is for tools that declare `readOnlyHint`, `change` for the rest. Without it both follow `approval` |

Secret values (env, headers, OAuth client secret and tokens) are encrypted at rest (`secret-fields.ts`).

**Adding servers** (`Settings › MCP › Add server`, below, or the agent with `mcp_server_add`):
- **Presets** (`MCP_PRESETS`): Playwright (`@playwright/mcp`, with file access so it can open pages built in a
  chat folder; calls ask) and Context7 (library docs; auto).
- **GitHub MCP Registry** (`https://github.com/mcp`, via `https://api.mcp.github.com/v0.1/servers` in `mcp.registrySearch`).
  Browsing loads and caches the latest catalog; searching queries organization and domain publisher prefixes alongside the keyword.
  Entries marked official (curated partners, domain-verified namespaces, and GitHub organizations) are ranked first and tagged
  **Official**, with an **Official only** filter chip. `remotes` become "On the web" (`streamable-http` or `sse`), and `packages`
  become "On this computer" with `npx` (npm), `uvx` (PyPI), `docker run -i --rm` (OCI, each variable passed with `-e NAME`) or
  `dnx` (NuGet). Environment variables, headers, arguments and `{variables}` become fields (secrets include a show/hide toggle);
  optional ones left empty drop what they belong to. Retired entries and ones with no way to run are left out.
- **Import** from Claude Code, Claude Desktop, Cursor, Codex and GitHub Copilot (`onboarding.importSources` and
  `importItems`, the same as onboarding).
- **Pasting** a command line, a web address, a `claude mcp add …` command, or JSON in any usual shape (`{name: {…}}`,
  `{mcpServers: {…}}`, VS Code's `{servers: {…}}`, or a fragment). Or filled in field by field.

Every server added this way is on, asks before each tool call, and starts at once so problems show on the page.

### Which servers a chat uses (`pickedServers`)

| `mcpServers` value | Means |
|---|---|
| `null` | Every switched-on server. New servers join on their own |
| `['!id', …]` | Every switched-on server except these. This is what Setup › Servers writes when a chat turns one off |
| `['id', …]` | Exactly these (older chats, agents, automations) |
| `[]` | None |

### Lifecycle (`start(id, interactive)`)

- **stdio:** `StdioClientTransport` with the expanded command and args.
  - Its working folder is `<data>/mcp-servers/<name>` (screenshots, logs and caches land there).
  - Its environment is the process environment + `certEnv()` + the server's env. `certEnv()` makes Node
    (`npx` and the servers it runs) trust the network CA from Settings, keeping any existing
    `NODE_EXTRA_CA_CERTS`.
  - The last 4,000 characters of stderr are kept for error messages.
- **http:** `connectHttp` tries Streamable HTTP, with OAuth through `McpOAuth`.
  - Without `interactive` (a chat starting servers in the background), a server that needs a sign-in only
    records state `auth`, so no browser pops up.
  - `signIn(id)` runs the interactive flow; `signOut` forgets the tokens.
- A changed config (`connectionKey`) restarts the server.
- Tools are listed with paging (`listAllTools`). The last known list is kept in `kv` (`mcp.knownTools.<id>`), so
  Setup can show tools before the server starts.
- States: `off`, `starting`, `ready`, `auth`, `error`. Changes go out on the `mcpClients` event.
- `ensure(ids)` starts what a chat needs at the beginning of a run (in parallel with loading the instructions).
- `stopAll()` runs at quit.

### Tools for the agent

`tools(scope)` returns an agent tool for each tool of each **ready** server in the chat's list:
- the name is `mcp__server__tool`;
- the description is the tool's own, plus "(external tool from the X MCP server)", at most 1,024 characters;
- the parameters are the tool's JSON Schema, passed straight through (`Type.Unsafe`).

**Plan mode:** only tools that declare `readOnlyHint`, or tools of servers whose `change` rule is `allow`, are offered
(`mcpReadOnly`). Others refuse with "put this step in your plan".

**Approval (`approve`):**
- A tool whose rule is `off` isn't offered to any chat or automation, and a call to it fails.
- Tools whose rule is `allow` run.
- Runs that approve everything up front, with no permission mode (automations), run.
- Otherwise, in a chat, an approval card (`kind: 'tool'`) shows the server, the tool and the arguments (up to
  4,000 characters).
  - **Always** trusts this server for the rest of the chat session (`trusted`).
  - **Deny** tells the model not to retry.

**Calling:** `client.callTool` with a 5-minute timeout. Results are mapped:
- text and images pass through;
- resources become text;
- `structuredContent` becomes JSON text when there's no content;
- `isError` throws with the text.

**Call log:** every call (in or out) is recorded (`record`: tool, args, ok, duration, peer, error) and goes out on
the `mcpCalls` event. The Activity view shows it.

`call(id, tool, args)` runs one tool directly.

## Settings › MCP

The standalone Extensions page was retired; MCP and custom tools live under `Settings › Workspace & tools › MCP`:
- **Connected servers:** compact rows sorted by attention, `Edit mcp.json`, split **Add server** menu (`Browse GitHub MCP Registry`, `Paste or enter config`, `Import from other apps`), inline `Sign in` / `Retry`, toggle, and **Configure** sub-view (connection details, `What Cloth may do`, filterable tools, `Edit`, `Remove server`).
- **Waiting for your OK:** tools made by outside apps that you haven't checked. **Check it** opens the review sub-view before **Turn on**. See [custom-tools](../custom-tools/README.md).
- **Share Cloth with other apps:** live status (`On`, `Off`, `Starting…`, `Not running`), switch, copyable endpoint + `Restart`, `Local port` (`mcpPort`), `Connected apps` (`Connect an app` and per-app access / disconnect sub-views), and `Exposed Cloth tools` › `View list`.
- **Custom tools & activity:** **Tools you made** with inline `Make a tool` / `Edit` sub-views (`ToolMaker`), and **Tool call activity** filterable by direction.
- **On a phone** the apps are listed, but connecting, disconnecting, changing what an app can do and approving its
  tools are left out. `remoteAllowed` refuses those calls from a phone as well.

## Cloth as a server (`McpHost`)

- **Settings:** `mcpEnabled`, `mcpPort`. The server restarts when they change.
- **Address:** `http://127.0.0.1:<port>/mcp`, local only.
- **A key for each app** (`ConnectedApps`): `connectApp({ name, can })` makes `cloth_` plus 32 random bytes and
  returns it once. Only its SHA-256 hash is kept (`kv 'mcp.appKeys'`), and keys are compared in constant time. The app
  sends it as `Authorization: Bearer <key>`. Disconnecting an app ends its key at once.
- **What an app may do** (`AppAccess`): `read` (search knowledge, skills, code and the web, list things), `run`
  (`workflow_run`), `change` (`rag_index`, `skill_create`, `tool_create` and the agent changes). A new app starts with
  the first two. Tools an app may not use aren't offered to it.
- **Anything else gets a 401** that says where to connect, and the page shows who tried (`status.refused`).
- **Setups from before keys** are moved once (`kv 'mcp.appKeysMoved'`) and can do everything they could:
  - no token was needed: each app Cloth had seen stays connected **without a key**, matched by its program name. The
    page says so and offers **Give it a key**; once it uses the key, it always needs it. A program name can be faked,
    so this is as open as before until then. Apps Cloth had never seen need a key.
  - a token was needed: the old token becomes one entry, "Apps with the old shared key", which can be disconnected.
- **Transport:** stateless Streamable HTTP. `serveMcp` writes JSON replies **chunked**, because some Windows
  security software rewrites `Content-Length` MCP replies into broken chunked ones.

### Tools shared

| Tool | Backed by |
|---|---|
| `skill_list`, `skill_use` | [skills](../skills/README.md) |
| `rag_search`, `rag_collections`, `rag_index` | [knowledge](../knowledge/README.md) |
| `web_search` | [web-search](../web-search/README.md) |
| `tool_create` | [custom-tools](../custom-tools/README.md). Off until you check it |
| `skill_create` | skills |
| `code_search` | code search over a folder |
| `list_agents`, `create_agent`, `edit_agent` | agents (`AgentService`). Changes are recorded with source `mcp` and the calling app |
| `agent_history`, `rollback_agent` | agents' version history: every change, and rolling an agent back (or restoring a deleted one) |
| `workflow_list`, `workflow_run` | workflows |
| `board_overview` | boards |
| `local_models` | local model runs |
| `swatch_list` | swatches |

Tools whose service isn't there (agents, workflows, boards, runs, swatches) aren't offered. The page lists
what can be offered right now.

Calls run with usage source `mcp` and are logged as `in` calls.

## Tests

`mcp`, `mcp-client`, `mcp-client-trust`, `mcp-http-client`, `mcp-oauth`, `mcp-config`, `mcp-presets`, `mcp-rules`
and `mcp-select` (all `tests/<name>.test.ts`).
