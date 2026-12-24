# Models and providers

How Cloth talks to language models: providers (OpenAI, Anthropic, any OpenAI-compatible server), the model list
and its limits, effort, prices, one-shot completions and embeddings. In the UI it's the Models section: On this
Mac (On this computer elsewhere), All models and Test models.

Local models that Cloth downloads and runs itself are in [run-local-models](../run-local-models/README.md).

## Code map

| File | Role |
|---|---|
| `src/main/providers/providers.ts` | `ProviderService`: CRUD, model listing, `resolve()` (a `ModelRef` to a pi-ai `Model`), `complete()`, `embed()`, pricing; `guessModelInfo`, LM Studio and LiteLLM enrichment, effort mapping |
| `src/main/providers/catalog.ts` | pi-ai's built-in model catalogue: limits and prices by provider, by host, or by a normalised model key |
| `src/shared/effort.ts` | The four effort levels and how they're normalised and rounded |
| `src/main/core/usage.ts` | `UsageService`: every call's tokens and cost; see [dashboard](../dashboard/README.md) |
| `src/main/providers/message.ts` | Reading a reply: its text, tool calls, thinking, and whether a model rejects a temperature |
| `src/main/agent-check.ts`, `src/shared/agent-check.ts` | The agent check: real tool-calling tasks in a throwaway folder, judged from the files |
| `src/renderer/src/pages/models/Library.tsx`, `ModelTable.tsx`, `table.ts` | All models: search, filters, the table, statuses and sorting |
| `src/renderer/src/pages/models/ModelsHeader.tsx` | The section's header (tabs, Add model) and the dialogs it opens |
| `src/renderer/src/pages/models/Details.tsx`, `OfferDetails.tsx` | The chosen model's panel, and the panel of one that isn't downloaded |
| `src/renderer/src/pages/models/CheckPanel.tsx`, `agentCheck.ts` | The agent check's list, result and state |
| `src/renderer/src/pages/models/tests.ts`, `TestSets.tsx`, `TestEditor.tsx` | Test sets: state, results and editor |
| `src/renderer/src/pages/models/rows.ts` | One `Row` per model (provider models and runners), the filters, labels and the fetch times |
| `src/renderer/src/pages/models/AddProvider.tsx`, `extras.tsx` | Add a provider; the price editor and the image playground |
| `src/renderer/src/pages/Evals.tsx` | Test models: Compare answers (page `arena`) and Run a test set (page `evals`) |
| `src/main/evals.ts`, `src/shared/evals.ts` | Test sets, how an answer is checked, and running them |
| `src/renderer/src/pages/chat/ComposerBar.tsx` | Model and effort picker in a chat |

## Provider kinds

| `ProviderKind` | pi-ai API | Used for |
|---|---|---|
| `openai` | `openai-responses` | api.openai.com (Responses API) |
| `anthropic` | `anthropic-messages` | api.anthropic.com |
| `openai-compatible` | `openai-completions` | Everything else: LM Studio, Ollama, llama.cpp, vLLM, LiteLLM, OpenRouter, custom |

`PROVIDER_PRESETS` pre-fill the base URL and say whether a key is needed: OpenAI, Anthropic, LM Studio (:1234),
Ollama (:11434), llama.cpp (:8080), vLLM (:8000), LiteLLM (:4000), OpenRouter, Custom.

## Storage

Table `providers`: id, name, kind, base_url, `api_key` (encrypted with `safeStorage`), headers JSON, models JSON
(`ModelInfo[]`), enabled, created_at.
- The API never returns the key, only `hasApiKey`.
- `update` with `apiKey: undefined` keeps the key; `''` clears it.
- `sealAtRest()` encrypts keys saved in plain text by older versions.

**Transient providers.** `setTransient` / `removeTransient` add providers that exist only while a local runner
runs (`local: true`, `runnerId`). They aren't saved, can't be edited on the Models page, and cost nothing.

## Models

### `ModelInfo`

| Field | Meaning |
|---|---|
| `id`, `name` | Model id and display name |
| `contextWindow`, `maxTokens` | Limits; `contextSource`: `server`, `catalog` or `guess` |
| `reasoning`, `vision`, `embedding`, `image` | Capabilities |
| `efforts`, `offEffort` | The efforts the model accepts, and what to send when thinking is off |
| `pricing`, `listPrice` | The user's own price override, and the provider's list price (OpenRouter) |

### Listing (`refreshModels` → `fetchModels`)

- **Anthropic:** `GET /v1/models?limit=100` with `x-api-key` and `anthropic-version`.
- **Others:** `GET {baseUrl}/models` (Bearer key, plus custom headers).
  - `context_length`, `top_provider.max_completion_tokens`, `pricing` and `architecture.output_modalities` are
    read where present (OpenRouter).
  - **LM Studio:** its native API adds the real loaded context and the capabilities (`enrichFromLmStudio`).
  - **LiteLLM:** `/model/info` adds limits, prices and capabilities per model group (`enrichFromLiteLlm`,
    `applyLiteLlmGroup`).
  - **OpenAI:** filtered to models that can chat (`gpt`, `o\d`, `chatgpt`, `codex`, embeddings), plus image
    models.
- **Each model starts from `guessModelInfo(provider, id)`:**
  1. the catalogue (`catalogModel`: by the provider's own catalogue, then by host, then by `modelKey(id)`, which
     strips the maker prefix and tag, lowercases, and turns dots and underscores into dashes);
  2. otherwise id heuristics (image models, embedding models, reasoning ids such as `o1`, `r1`, `qwq`,
     `thinking`);
  3. otherwise defaults (`contextSource: 'guess'`).
- **Merging with saved models:** the user's ticks (reasoning, vision, embedding) and prices are kept. Detection
  only turns capabilities *on*. Fresh limits replace old ones (`freshLimits`).

### Refreshing one model

`refreshModel(ref, {force, timeoutMs})` re-reads one model's limits, at most every 15 s per model unless forced.
It runs:
- when a chat switches model (`chat.refreshLimits`, in the background, so the picker never blocks);
- after a run on an `openai-compatible` provider, because a local server knows the real context only once the
  model is loaded.

## Turning a ModelRef into a request (`resolve`)

1. The provider must be enabled.
2. The model's info: the stored one, or a guess. A stored guess is upgraded with the catalogue's limits
   (`contextIsGuess` → `catalogLimits`).
3. Build the pi-ai `Model`: `api`, `baseUrl`, `reasoning`, `input` (`text` + `image` when vision), `cost`
   (`modelCost`), `contextWindow`, `maxTokens`, `headers`.
4. **OpenAI-compatible tweaks** (`compat`): no developer role, no `store`, no strict mode, and
   `supportsReasoningEffort` only for reasoning models. For reasoning models, `thinkingLevelMap`:
   - Thinking **off** sends `reasoning_effort: "none"`, because local reasoning models (Qwen 3, DeepSeek-R1)
     otherwise think by default. `offEffort` can override this, or send nothing (`null`).
   - A model that takes only some efforts gets `effortMap`: each level maps to the nearest allowed one, rounding
     up (Bonsai 2: high becomes xhigh).
5. **API key:** the provider's decrypted key, or `'cloth-local'` for keyless local servers (pi-ai wants a
   non-empty key).

## Effort

`shared/effort.ts`. The four levels people pick:

| Value | Label |
|---|---|
| `low` | Low |
| `medium` | Medium |
| `high` | High |
| `xhigh` | Max |

- `off` stays internal (models that don't reason). Old `off`/`minimal` values read as `low`, and `max` as
  `xhigh` (`normalizeEffort`).
- `effortFor(t, efforts)` rounds to an effort the model accepts.
- Each chat remembers the effort per model (see [chat](../chat/README.md)).
- Changing the model or effort applies at once; `refreshLimits` updates the context meter later.

## One-shot completions (`complete`)

Used for titles, commit messages, summaries, agent drafting, skill triggers, automations' helpers and so on.
- Builds the context from `system` + `prompt` (or a given context).
- `maxTokens`: the given value, else min(model, 8192).
- Reasoning is passed only when the model reasons and effort isn't off.
- **Temperature fallback:** reasoning-class models (o-series, gpt-5+) reject a temperature. If the error says so
  (`rejectsTemperature`), the model id is remembered (`noTemperature`) and the call is retried once without one.
- `stripThinkTags` removes `<think>` blocks some local models put in the text.
- Every message is recorded with `usage.message(message, ms, ref)`.

## Embeddings (`embed`)

`POST {baseUrl}/embeddings` in batches of 32, returning `Float32Array[]`. Anthropic has no embeddings endpoint
and throws. Used by the knowledge base; see [knowledge](../knowledge/README.md).

## Prices

`modelCost(provider, info, id)` in USD per 1M tokens, first match wins:
1. the user's `pricing`;
2. the provider's `listPrice`;
3. the catalogue (`catalogCost`);
4. free for local URLs (`isLocalUrl`: localhost, private ranges, `.local`) and transient providers.

`UsageService.pricing` is wired to `ProviderService.pricing`. Costs in chats, the dashboard and agent runs all
come from here.

## Errors

- **Certificates:** `certificateHint(err, url)` rewrites TLS errors (`UNABLE_TO_VERIFY_LEAF_SIGNATURE` and
  similar) into a hint pointing at Settings › Network, which is common behind antivirus TLS inspection.
- **Missing provider:** `missingHint` explains a provider that's gone, such as a runner that stopped.
- **Testing a provider:** `test(id)` lists models and reports success, the count, or the error.

## Settings that pick models

| Setting | Used for |
|---|---|
| `defaultModel` | New chats; updated when the user picks a model in a chat |
| `titleModel` | AI chat titles (falls back to the chat's model) |
| `embeddingModel` | Knowledge base embeddings |
| image model | `generate_image` ([images](../images/README.md)) |
| `subagents.model`, `reviewModel`, tiers | Delegated jobs ([agents-and-subagents](../agents-and-subagents/README.md)) |

## The Models section

One title, **Models**, with three tabs. The page ids are older than the tabs and still open the right place: `run`
is On this Mac (On this computer off macOS), `providers` is All models, and `arena` and `evals` are the two modes of
Test models. **Add model** (`ModelsHeader`) asks where: on this computer (see
[run-local-models](../run-local-models/README.md)) or an account or server (a kind, then name, address and key;
**Test and add** creates it and lists its models).

**On this Mac** is in [run-local-models](../run-local-models/README.md#in-the-models-section).

**All models** (`Library.tsx`):
- **Filters:** search; Show (All, Ready now, this computer, Cloud); Provider (with Favourites); Can do.
- **The table:** star, name, where it runs, what it can do, how much it reads, cost, **status**. Statuses
  (`rowStatus`): In use, Ready, Loading, Downloading, Turned off, Download (with its size), Too big, No model file.
  Models that can be downloaded are rows too; one that needs more memory than there is says Too big and has no
  button. Headings sort; the order is kept in `localStorage` (`cloth.models.sort`). Cost is what the user set, else
  the provider's list price; with neither it says Set price.
- **Details:** context, price (editable for cloud models), **Available from** (the same model elsewhere), the last
  test, **Make default** (asks first), **Compare answers**, **Run a test set**, the agent check, and the provider's
  connection. An image model has Generate an image. A local model has Load or Unload.
- **Defaults bar:** the models used for chat, images and search; Change defaults opens Settings › Models.
- Star a model in the table or in any model picker. The first model starred, when none was, becomes the default
  model for new chats (`SettingsService.update`).

**Test models** (`Evals.tsx`) has two modes:
- **Compare answers:** one question to up to three models, side by side.
- **Run a test set:** a set of questions against one or more models. A question is checked by text, a pattern, valid
  JSON or another model as judge; the editor says which. Failures say what went wrong (`problemOf`), an empty
  answer fails, and a run can be cancelled. "Everyday agent tasks" is the agent check as a set.

## The model picker

`ModelPicker` (a field, a popover, a bottom sheet on the phone) and `ModelMenu` (the status line's model and effort
menu) share one list, laid out by `modelSections` (`src/renderer/src/lib/model-list.ts`):
1. The "default model" choice and an unavailable current model, when not searching.
2. **Favourites:** starred models (`starredModels` in Settings, any number), in the order they were starred.
3. Without a search, every other model under its provider's heading with a count. With only one provider and no
   favourites there are no headings.
4. With a search, the other matches best first (fuzzy, over name, id and provider) under "Matches".

Filters (reasoning, images, on this computer, 200k+ context) apply to favourites too. Each row shows the name on the first
line, wrapping rather than cut off, and the id on the second when it differs. Rows outside their provider's
heading (favourites, search matches) name the provider there too. Keyboard movement skips the headings.

## Tests

`model-catalog`, `litellm`, `effort`, `context-limit`, `core`, `network-trust`, `agent-check`, `evals`, `evals-scripts`,
`models-table` (sorting, prices and statuses) and `model-list` (the picker's sections) (all `tests/<name>.test.ts`).
`scripts/mock-llm.mjs` serves an OpenAI-compatible fake for tests and smoke runs.
