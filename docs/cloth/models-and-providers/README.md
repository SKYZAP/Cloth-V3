# Models and providers

How Cloth talks to language models: providers (OpenAI, Anthropic, any OpenAI-compatible server), the model list
and its limits, effort, prices, one-shot completions and embeddings. In the UI it's the Models section: Library,
Arena and Evals.

Local models that Cloth downloads and runs itself are in [run-local-models](../run-local-models/README.md).

## Code map

| File | Role |
|---|---|
| `src/main/providers/providers.ts` | `ProviderService`: CRUD, model listing, `resolve()` (a `ModelRef` to a pi-ai `Model`), `complete()`, `embed()`, pricing; `guessModelInfo`, LM Studio and LiteLLM enrichment, effort mapping |
| `src/main/providers/catalog.ts` | pi-ai's built-in model catalogue: limits and prices by provider, by host, or by a normalised model key |
| `src/shared/effort.ts` | The four effort levels and how they're normalised and rounded |
| `src/main/core/usage.ts` | `UsageService`: every call's tokens and cost; see [dashboard](../dashboard/README.md) |
| `src/renderer/src/pages/models/Library.tsx` | Models › Library: the filter bar, the details pane, the log panel |
| `src/renderer/src/pages/models/ModelTable.tsx` | The one table of cloud and local models |
| `src/renderer/src/pages/models/SourceRail.tsx` | The provider rail beside the table on wide windows |
| `src/renderer/src/pages/models/table.ts` | The table's sorting, price cells, and the same model at other providers |
| `src/renderer/src/pages/models/ModelsHeader.tsx` | The section's header (title, PC meter, Add local model, Add provider, Library/Arena/Evals) and the dialogs it opens: This PC, Add a model, Add a provider, llama.cpp engine |
| `src/renderer/src/pages/models/Details.tsx` | The selected model's panel and its dialogs: Make default, Compare in Arena, Run an eval suite, Edit connection |
| `src/renderer/src/pages/models/rows.ts` | One `Row` per model (provider models and runners), the filters, labels and the fetch times |
| `src/renderer/src/pages/models/AddProvider.tsx`, `extras.tsx` | Add a provider; the price editor and the image playground |
| `src/renderer/src/pages/Evals.tsx` | Models › Arena (`view="arena"`) and Models › Evals (`view="suite"`) |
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

One title, **Models**, with the tabs **Library**, **Arena** and **Evals** (pages `providers`, `arena`, `evals`; the
old `run` page opens the Library on llama.cpp). The header (`ModelsHeader`) carries, on every tab:
- **A PC meter:** GPU, CPU and RAM (`runs.usage`, every 5 s; 2 s while its dialog is open). GPU memory is what
  Cloth's own running models take, worked out from their files and context, not a driver reading. It opens **This
  PC**: fuller bars, the engines (llama.cpp with Manage; Ollama, connected as a provider or not) and the models
  loaded now, each with Unload.
- **Add local model:** the Hugging Face dialog from [run-local-models](../run-local-models/README.md), with **Add
  from disk**: pick a .gguf, or one found in the models folder (`runs.localModelFiles`), and an optional mmproj.
- **Add provider:** a kind (the presets), then name, address and key; **Test and add** creates it and lists its
  models.

**Library** (`Library.tsx`):
- **Filter bar:** search; chips Any, Reasoning, Vision, Tools, Embeddings, Images and Free; the default chat,
  embeddings and image models (opens Settings › Models); when the lists in view were fetched here (kept in
  `localStorage`, `cloth.models.fetchedAt`); **Refresh** fetches them again (and reloads the runners). "Tools" means
  a chat model: Cloth offers tools to every chat model, and model lists don't say more.
- **Provider rail** (`SourceRail`): All models and Favourites; Cloud (each provider); On this PC (llama.cpp's
  runners, then servers on this PC added as providers) with **Manage in Local**. Counts follow the search and chip.
  Below 1280 px of page width it is a menu in the filter bar.
- **The table** (`ModelTable`): every model, cloud and local, one row each: star, id, provider, what it can do,
  context, and in and out price per 1M (`pricing`, else the provider's `listPrice`; servers on this PC and runners
  show "Free"; "?" is a context the provider doesn't report). Every heading sorts, and the order is kept in
  `localStorage` (`cloth.models.sort`); models without a value come last either way. Below 780 px "Can do" goes;
  below 560 px, and on the phone, provider and context move under the id and only the out price stays.
- **Details** (a column on the right; an inspector when narrow): context, price (editable for cloud models), what
  it can do, **Available from** (the same model at other providers, matched by id without its prefix; choosing one
  switches to it), the last eval that included it. **Make default** (asks first; sets the chat, embeddings or image
  model by kind), **Compare in Arena** (up to 3 models that can answer now; the Arena opens with them through
  `useModelsUi.arenaSeed`), **Run an eval suite** (runs in the background; a notification with Open Evals when it
  finishes). A provider's model has **Edit <provider> connection** (name, address, key, extra headers, on/off,
  Test, Save, Remove provider) and Remove from list; an image model has Generate. A runner has a status box
  (Start/Stop, Configure, Show logs) and Delete model; see [run-local-models](../run-local-models/README.md).
- **Show logs** opens the runner's llama-server output under the list, with Copy and Open log file
  (`runs.saveLog` writes it to `<data>/logs/llama-<name>.log`).
- Star a model in the list or in any model picker. The first model starred, when none was, becomes the default
  model for new chats (`SettingsService.update`). The models for chat, knowledge search, images and titles are
  also picked in **Settings › Models**.

**Arena** and **Evals** keep their earlier content for now, under the shared header.

## The model picker

`ModelPicker` (a field, a popover, a bottom sheet on the phone) and `ModelMenu` (the status line's model and effort
menu) share one list, laid out by `modelSections` (`src/renderer/src/lib/model-list.ts`):
1. The "default model" choice and an unavailable current model, when not searching.
2. **Favourites:** starred models (`starredModels` in Settings, any number), in the order they were starred.
3. Without a search, every other model under its provider's heading with a count. With only one provider and no
   favourites there are no headings.
4. With a search, the other matches best first (fuzzy, over name, id and provider) under "Matches".

Filters (reasoning, images, on this PC, 200k+ context) apply to favourites too. Each row shows the name on the first
line, wrapping rather than cut off, and the id on the second when it differs. Rows outside their provider's
heading (favourites, search matches) name the provider there too. Keyboard movement skips the headings.

## Tests

`model-catalog`, `litellm`, `effort`, `context-limit`, `core`, `network-trust`, `models-table` (the Library's
sorting and prices) and `model-list` (the picker's sections) (all `tests/<name>.test.ts`).
`scripts/mock-llm.mjs` serves an OpenAI-compatible fake for tests and smoke runs.
