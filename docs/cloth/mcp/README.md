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
| `src/shared/mcp-config.ts` | Read and write the standard JSON config (Claude Desktop, Cursor, VS Code, Claude Code shapes) |
| `src/shared/mcp-select.ts` | `pickedServers`: which servers a chat uses |
| `src/renderer/src/pages/Mcp.tsx`, `pages/mcp/*` | MCP page: servers, add / paste JSON / presets, status, tools, call log, Cloth's own server |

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

**Adding servers:**
- **Presets** (`MCP_PRESETS`): Playwright (`@playwright/mcp`, with file access so it can open pages built in a
  chat folder; calls ask) and Context7 (library docs; auto).
- **Pasting JSON** in any usual shape: `{name: {…}}`, `{mcpServers: {…}}`, VS Code's `{servers: {…}}`, or a
  fragment.
- **The agent** with `mcp_server_add`.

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
| `tool_create` | [custom-tools](../custom-tools/README.md). Code-running kinds start disabled until reviewed |
| `skill_create` | skills |

Calls run with usage source `mcp` and are logged as `in` calls.

## Tests

`mcp`, `mcp-client`, `mcp-client-trust`, `mcp-http-client`, `mcp-oauth`, `mcp-config`, `mcp-presets` and
`mcp-select` (all `tests/<name>.test.ts`).
