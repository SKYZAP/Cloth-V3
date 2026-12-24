# Usage

Every model call, embedding, tool call, skill load and agent run is logged to one append-only table, attributed
to what started it. Settings › Usage turns that log into totals, timelines and leaderboards. The same log gives chat
costs and skill and tool usage elsewhere in the app.

## Code map

| File | Role |
|---|---|
| `src/main/core/usage.ts` | `UsageService`: attribution through `AsyncLocalStorage`, recording, cost lookup, `track(agent)` |
| `src/main/dashboard.ts` | `DashboardService.stats(range)`, `toolUsage()` |
| `src/main/providers/providers.ts` | Prices (`pricing`, `modelCost`); see [models-and-providers](../models-and-providers/README.md) |
| `src/renderer/src/pages/Dashboard.tsx`, `lib/chart-colors.ts` | The page; chart colours |
| `src/renderer/src/lib/agentCost.ts` | A reply's cost including its subagents |

## The log: `usage_events`

`id, at, kind, source, ref, provider_id, model_id, name, detail, input_tokens, output_tokens, cache_read,
cache_write, cost, duration_ms, ok`, indexed on `at` and `(kind, at)`.

| `kind` | Recorded by | Fields used |
|---|---|---|
| `llm` | `message(assistantMessage, ms, ref)`: every one-shot completion, and every agent step through `track(agent)` | provider, model, the four token counts, cost (from the price at the time), latency, ok (`stopReason !== 'error'`) |
| `embed` | `embed(provider, model, tokens, ms, ok)` | input tokens |
| `tool` | `tool(name, detail, ms, ok)`: `withUsage` wraps every agent tool (`builtin` / `custom`); MCP calls; `task` | name, kind, duration |
| `agent` | `agentRun(agentId, role, ms, ok)` | named agent runs |
| `skill` | `skill(name, via)`: `/name`, `skill_use`, MCP, workflow | via |

**Recording never throws**, because usage tracking must not break the feature being used.

## Attribution

`source` ∈ `chat`, `workflow`, `skills`, `knowledge`, `mcp`, `builder`, `tools`, `other`, plus a `ref` (a chat
id, an automation id, a skill name).

It's carried **implicitly** with `AsyncLocalStorage`:
- Every IPC call runs in `usage.run({source})` (from `IPC_SOURCE`, see [architecture](../architecture/README.md)).
- Chats re-scope their runs to `{source: 'chat', ref: chatId}`; automations to `{source: 'workflow', ref: id}`.
- So a provider call deep inside a RAG search inside an agent tool is attributed to the chat that started it.
- `runDefault` sets an origin only when none exists, so the outer attribution wins.

`costFor(source, ref)` sums cost, for example a chat's total in the context meter (which includes agents it
handed work to).

## `stats(range)`

`range` ∈ `24h`, `7d`, `30d`, `90d`, `all`. Hourly buckets for 24 h, daily otherwise.

| Section | Content |
|---|---|
| `totals` / `previous` | Calls, errors, tokens, cost; the same for the previous period of equal length (for change arrows) |
| `timeline` | Per bucket: input and output tokens, calls, errors, cost, tokens by source and by model, tokens on this computer (`here`) |
| `models` | Per model: calls, errors, tokens, cost, whether priced, where it runs (`runsOn`), average latency, last used |
| `tools` | Per tool: calls, errors, average duration |
| `skills` | Per skill: uses by via |
| `sources` | Calls, tokens, cost per source |
| `hours` | Model + tool calls by local hour of day |
| `workflows` | Automation runs, ok and error counts, average time, how many are scheduled, the top automations (from `workflow_runs`) |
| `inventory` | Counts of providers, models, collections, documents, chunks, skills, custom tools, automations, chats |
| `recent` | The latest events with a readable label |

`toolUsage()` gives per-tool totals for the Tools page.

## Work done on this computer

The page leads with the share of tokens handled on this computer (`totals.hereTokens` of `totals.tokens`), the
estimated cost and the spending limit. `runsOn` comes from the provider's address:

- `here`: a loopback address, or one of Cloth's own runners, even when it's stopped.
- `network`: a private address on the local network.
- `cloud`: anything else.
- `unknown`: the provider was deleted, so Cloth can't tell. It counts as neither here nor cloud.

A gateway such as LiteLLM running on this computer counts as `here`, although it may pass requests on. A model that
runs here and has no price set shows **Free**.

## Costs shown elsewhere

- **Under each reply:** that turn's tokens, cost and speed. Speed is tokens per second from `genMs`, the time
  from the first output token to the end.
- **The context meter:** the chat's total.
- **Agent runs:** their own usage.
- **The Skills page:** usage per skill ([skills](../skills/README.md)).

## Tests

`dashboard`, `chat-cost`, `agentCost`, `reply-speed` and `chart-colors` (all `tests/<name>.test.ts`).
