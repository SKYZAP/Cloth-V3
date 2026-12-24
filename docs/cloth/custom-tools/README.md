# Custom tools

Tools the user (or an agent) defines, which agents can call next to the built-in ones. There are four kinds:
- **HTTP request**;
- **JavaScript** (sandboxed);
- **command** (a program with templated arguments);
- **prompt** (a one-shot model call).

This is the Tools page, which also lists and tries the built-in tools.

## Code map

| File | Role |
|---|---|
| `src/main/tools/custom.ts` | `CustomToolService`: CRUD, AI drafting, `execute` per kind, `test`, `toAgentTool`, `paramsSchema` |
| `src/main/tools/sandbox.ts` | The JavaScript sandbox's `require` (only the bundled `pptxgenjs`, `docx`) and its confined `workspace` file API (`ToolEnv`) |
| `src/main/agent/hub.ts` | `tool_create` (`createTool`): agent-made tools |
| `src/main/agent/workspace.ts › describeWorkspaceTools`, `tools.ts` | Descriptions of the built-in tools for the Tools page |
| `src/renderer/src/pages/Tools.tsx` | Tools page: built-ins (where each is offered: chats, flows, apps), custom tools, editor, test runner, usage |

## Storage

Table `tools`: id, name (`^[a-z][a-z0-9_]{1,63}$`), description, kind, `params` JSON (`ToolParam[]`: name, type,
description, required), `config` JSON, enabled, `created_by` (`user`, `chat`, `mcp`), timestamps.

## Kinds (`execute`)

The arguments are coerced to the parameter types (`coerceArgs`). Config strings are **templates** with
`{{param}}` (`renderTemplate`). The default timeout is 30 s (`config.timeoutMs`), and output is clipped at
20,000 characters.

| Kind | Config | How it runs |
|---|---|---|
| `http` | `method`, `url`, `headers` (JSON), `body` | `fetch`. JSON body by default for non-GET (the arguments). A non-2xx response throws with the body. JSON output is pretty-printed |
| `javascript` | `code` (the body of an async function) | `vm.runInNewContext` with a **2 s synchronous timeout** plus the async timeout. The sandbox exposes `args`, `workspace`, `require` (bundled libraries only), `fetch`, `Buffer`, `URL`, `TextEncoder`/`Decoder`, `JSON`, `Math`, `Date` and a captured `console`. Returns the value as text, with any console output first |
| `command` | `command`, `args` (one per line), `cwd` | `execFile` **without a shell**: each templated line is exactly one argv entry, so parameter values can't inject flags or commands. A non-zero exit throws with the output |
| `prompt` | `model` (or the default), `system`, `prompt`, `maxTokens` | `providers.complete` |

### The `workspace` API (JavaScript tools)

`list`, `read`, `write`, `exists`… inside the agent's workspace, with every path going through `confine`.

**Writing** is allowed only when the environment says so (`ToolEnv.workspace.writable`):
- automations;
- chats where edits are already auto-approved.

Each written file is reported (`onWrite`) so automations list it.

## How agents get them

`buildTools`:
- with `customTools` on, every **enabled** tool (or the scope's `toolNames`) becomes an agent tool
  (`toAgentTool`) with its JSON Schema from `paramsSchema(params)`;
- **command** tools are withheld in Plan mode and in Build mode's docs-only stages;
- each call is logged as usage (`custom`).

## Tools made by agents

`tool_create` (chat) and Cloth's MCP server's `tool_create`, via `createTool`:
- A tool made in a chat is created **enabled**, code-running ones (`javascript`, `command`) included. A tool switched
  off is turned on again when the chat replaces it.
- A tool made by an **outside app** is created **off** and waits for the user (`holdForCheck`, `kv 'tools.toCheck'`,
  `waitingFrom` on the tool). Only `approve(id, updatedAt)` turns it on: it fails if the tool changed since it was
  opened. `setEnabled` and `update` can't, a chat can't replace it, and phones can't call `approve`. When the app
  replaces a tool that was approved, it waits again.
- Replacing a tool is allowed only with `replace`, and **never for a tool the user made**.

## The Tools page

Extensions → Tools, under the shared Extensions header (Connections, Tools, Activity; see
[mcp](../mcp/README.md)). It opens on **tool packs** (`pages/tools/ToolPacks.tsx`): what a new chat starts with, and
each pack with its cost and switch (see [agent-runtime](../agent-runtime/README.md#tool-packs)). **See all tools** opens
the full list, with search. Each group's tools run in up to three columns beside the open tool's details.

- **Built-ins:** each built-in with where it's available (chats, automations, exported apps), its description,
  and **Try it** for the read-only ones (`runtime.tryTool`; see [agent-runtime](../agent-runtime/README.md)).
- **Custom tools:** create (from a description with `draft(description)`, or by hand), edit, enable, test
  (`test()`: JavaScript tools get a scratch folder so file-writing tools can be tried), delete.
- **Usage per tool:** `dashboard.toolUsage()`.

## Tests

`tools-page`, `tools-where`, `hub` and `flow-tool-args` (all `tests/<name>.test.ts`).
