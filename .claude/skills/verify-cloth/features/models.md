# Models

The Models page: Library of providers and models (search, capability filters, details), Add provider, the default
model, and the Local, Arena and Evals tabs.

## Sub-features

- `add-provider` Add provider › Custom (OpenAI-compatible) › Test and add connects a server and lists its models.
- `make-default` Make default (with a confirmation) sets the default chat model.
- `library` one table lists every model, cloud and local.
- `search` the search box narrows the list.
- `sort` a column heading sorts the table; pressing it again flips the order (desktop only).
- `provider-rail` on a wide window, a rail filters the table by provider (desktop only; narrower windows have a menu).
- `models-wide` the table and details fill a 2560x1440 window.
- `details` choosing a model opens its details (panel on desktop, sheet on phones).
- `add-provider-dialog` the dialog lists provider kinds (OpenAI, Anthropic, LM Studio, Ollama, …) and cancels.
- `tab-local`, `tab-arena`, `tab-evals`, `tab-library` each tab renders.
- `local-table` Models › Local lists every local model in one table, whichever engine runs it (Cloth's llama.cpp
  runners and Lemonade Server's models on this PC), grouped Loaded / On this PC, with All / Loaded / On disk
  filters. Lemonade's catalog is in Add local model (Hugging Face / Lemonade catalog switch while Lemonade runs).
- `local-settings` choosing a model opens its settings panel beside the table (stacked under it on narrow windows
  and phones): llama.cpp models get Memory, Context, Hardware, Speed, Reasoning, Sampling, Server; Lemonade models
  get Memory, Load options, Model, Lemonade server. The section tabs jump and follow the scroll; Save is pinned.
  The check picks a GGUF row when there is one and wants 4 section tabs for it, 3 for any other model.
- `local-log` the log is docked under both: the selected llama.cpp model's output and Lemonade Server's, as tabs,
  with a line filter, Follow, Copy and Hide (remembered across launches).

## How to get to it (user POV)

- Sidebar › Models (phones: More › Models).

## Driving it with journeys.mjs

Preconditions:

- Mock LLM answering on `http://127.0.0.1:5155/v1` (started by `up`).

- **Add provider.** `Add provider` › `Custom (OpenAI-compatible)`; fill `Name` = `Mock LLM`, `Address` = the mock URL; `Test and add`. The dialog closes and `mock-chat`, `mock-embed` are listed.
- **Default.** Choose `mock-chat`, `Make default`, confirm `Make default` in the dialog; `settings.defaultModel.modelId` is `mock-chat`. (When it already is, the button reads "Default model" and is disabled.)
- **Search.** Type `embed` in `Search models`; `Favourite mock-embed` visible, `Favourite mock-chat` gone.
- **Sort.** Press `Model` in `[role=table][aria-label=Models]`; its column heading's `aria-sort` flips and so does the
  first row. The order is remembered.
- **Rail.** At 1920x1080, `nav[aria-label=Providers]` › `Mock LLM` leaves only the `mock-` models; `All models` brings
  the rest back.
- **Details.** Choose `mock-chat`; `Compare in Arena` is visible.
- **Tabs.** `Local`, `Arena`, `Evals`, `Library` each render content.
- **Local (read-only).** On `Local`: rows are buttons inside `section[aria-label="Local models"]`; choose the first,
  `section[aria-label="<name> settings"]` appears; its `nav[aria-label="Settings sections"]` links jump (the jumped-to
  link gets `aria-current`). `section[aria-label=Logs]` › `Hide` removes the `role=log`, `Show log` brings it back.

## Gotchas

- Models › Local may show a **Lemonade Server already running on this computer** (state "Running (external)",
  port 13305), even in the isolated instance: it is the user's own. Never press Load, Unload, Download,
  Delete, Disconnect or Save server settings there. Its log tab says Cloth can't read an external server's output.
- The memory bar uses the live usage poll (every 5 s): a just-started model shows up a few seconds later.

- The library also lists llama.cpp catalog models with **Download now** — multi-GB; never press it.
- Make default opens a confirmation; the first button only asks.
- Provider kind buttons wrap to two lines on narrow phones rather than truncating.
