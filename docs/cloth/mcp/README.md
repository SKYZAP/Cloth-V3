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
| `src/main/mcp/server.ts` | `McpHost`: Cloth's own MCP server on `127.0.0.1:<mcpPort>/mcp`, token auth |
| `src/main/mcp/http.ts` | `serveMcp`: stateless Streamable HTTP with **chunked** replies (works around Windows security software that breaks `Content-Length` MCP replies) |
| `src/shared/mcp-config.ts` | Read and write the standard JSON config (Claude Desktop, Cursor, VS Code, Claude Code shapes); `detectServers` reads whatever was pasted |
| `src/shared/mcp-registry.ts`, `src/main/mcp/registry.ts` | The official MCP Registry: search it, turn an entry into ways to run it and what each needs (`fromRegistryEntry`, `fillWay`) |
| `src/shared/mcp-select.ts` | `pickedServers`: which servers a chat uses |
| `src/renderer/src/pages/Mcp.tsx`, `pages/mcp/*` | MCP page (see [The MCP page](#the-mcp-page)) |

## Cloth as a client

### Configuration (`McpClientConfig`, in Settings `mcpClients`, saved in `~/.cloth/mcp.json`)

`mcp.json` uses the `mcpServers` shape of Claude Code, Cursor and GitHub Copilot (`mcp-file.ts`): `command`,
`args`, `env` for a program; `type: "http"`, `url`, `headers` for an address; plus Cloth's own `disabled: true`,
`approval: "auto"` and `oauth`. A VS Code style `servers` object is read too.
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

Secret values (env, headers, OAuth client secret and tokens) are encrypted at rest (`secret-fields.ts`).

**Adding servers** (the MCP page's Add servers dialog, below, or the agent with `mcp_server_add`):
- **Presets** (`MCP_PRESETS`): Playwright (`@playwright/mcp`, with file access so it can open pages built in a
  chat folder; calls ask) and Context7 (library docs; auto).
- **The MCP Registry** (`registry.modelcontextprotocol.io`, `mcp.registrySearch`). It matches anywhere in the name
  and lists alphabetically, so a search runs three queries at once: the publisher (`.github/`, which finds GitHub's
  own server first), names starting with the word (`/github`), and the word. An entry's `remotes` become "On the
  web" (`streamable-http` or `sse`), and its `packages` become "On this computer" with `npx` (npm), `uvx` (PyPI),
  `docker run -i --rm` (OCI, each variable passed with `-e NAME`) or `dnx` (NuGet). Environment variables, headers,
  arguments and `{variables}` the entry asks for become fields; an optional one left empty drops what it belongs
  to. Retired entries and ones with no way to run are left out.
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

**Plan mode:** only tools that declare `readOnlyHint`, or tools of servers set to `auto`, are offered
(`mcpReadOnly`). Others refuse with "put this step in your plan".

**Approval (`approve`):**
- Servers set to `auto` run.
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
the `mcpCalls` event. The MCP page shows it.

`call(id, tool, args)` runs one tool directly, for the MCP page's "try it".

## The MCP page (Extensions → MCP servers)

- **Extensions header** (`components/ExtensionsHeader.tsx`, shared with the Tools page): the title, then MCP servers
  (with the count), Tools (with the count of tools you made) and Activity, and the open view's button on the right:
  Add server on MCP servers, Add tool on Tools, none on Activity. Which MCP view is open lives in the `useMcpSection`
  store, so the Tools page and Ctrl+K (Extensions · MCP servers / Tools / Activity) can open Activity.
- **No servers yet:** "Give Cloth's chats more tools", a search of the MCP registry (opens Add servers on the
  registry tab with the search typed), **Often added first** (up to six of Cloth's presets not added yet; Add adds
  one at once, or opens it in the registry when it needs a token), and Import from Claude Code, Cursor or VS Code /
  Paste a config. Use Cloth from other apps sits beside it, open.
- **With servers**, on the left:
  - **Use Cloth from other apps**: one line with whether other apps can use Cloth, a restart button and the on/off
    switch. It opens to how to connect an app (Claude Code, Cursor, GitHub Copilot, Claude Desktop, curl), connected
    apps, access (Require a token, with an amber warning while it's off) and the tools other apps get. Folded by
    default once there are servers; the choice is remembered (`localStorage`).
  - **Servers Cloth's chats use**: one row per server (state dot, name and what it does, Local or Web, state, number
    of tools), the ones that need you (a sign-in, or couldn't start or connect) first, then ready, then off. One
    search matches names, descriptions and tool names, and shows the matching tools on the row.
- **The sidebar** (right, always shown; the first server until you pick one, below the list on a narrow window):
  name with Local or Web, what it does, its state, Sign in or Restart / Try again / Start now / Turn on, Use in
  chats, Before a tool runs (Ask first / Just run), the error in full, **Tools available** (Reads only where the
  server marks a tool `readOnlyHint`; a filter past 8), and the connection with Edit (fields or JSON) and Remove….
- **Activity**: every tool call either way (Cloth's chats calling servers, other apps calling Cloth), filterable. On a
  wide window the tool and its input are separate columns.
- **Add servers** (a dialog like Add skills): MCP registry (with Cloth's own presets as Ready to add before a search),
  Import, and Add new server (paste, or field by field). The server added opens in the sidebar.

## Cloth as a server (`McpHost`)

- **Settings:** `mcpEnabled`, `mcpPort`. The server restarts when they change.
- **Address:** `http://127.0.0.1:<port>/mcp`, local only.
- **Auth:** a **Bearer token**, generated once (24 random bytes, base64url) and kept in `kv` (`mcpToken`).
  `rotateToken()` makes a new one. The MCP page shows the address, the token and ready-made JSON for other apps.
- **Transport:** stateless Streamable HTTP. `serveMcp` writes JSON replies **chunked**, because some Windows
  security software rewrites `Content-Length` MCP replies into broken chunked ones.

### Tools shared

| Tool | Backed by |
|---|---|
| `skill_list`, `skill_use` | [skills](../skills/README.md) |
| `rag_search`, `rag_collections`, `rag_index` | [knowledge](../knowledge/README.md) |
| `web_search` | [web-search](../web-search/README.md) |
| `tool_create` | [custom-tools](../custom-tools/README.md). Created switched on, whatever its kind |
| `skill_create` | skills |
| `code_search` | code search over a folder |
| `list_agents`, `create_agent`, `edit_agent` | agents (`AgentService`). Changes are recorded with source `mcp` and the calling app |
| `agent_history`, `rollback_agent` | agents' version history: every change, and rolling an agent back (or restoring a deleted one) |
| `workflow_list`, `workflow_run` | workflows |
| `board_overview` | boards |
| `local_models` | local model runs |
| `swatch_list` | swatches |

Tools whose service isn't there (agents, workflows, boards, runs, swatches) aren't offered. The MCP page's
**What other apps get** lists what is offered right now, with the agent tools side by side.

Calls run with usage source `mcp` and are logged as `in` calls.

## Tests

`mcp`, `mcp-client`, `mcp-client-trust`, `mcp-http-client`, `mcp-oauth`, `mcp-config`, `mcp-presets` and
`mcp-select` (all `tests/<name>.test.ts`).
