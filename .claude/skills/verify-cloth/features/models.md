# Models

The Models page: On this Mac (On this computer off macOS), All models (search, filters, statuses, details), Test
models, and Add model.

## Sub-features

- `add-provider` Add model › Connect an account or server › Custom (OpenAI-compatible) › Test and add connects a server and lists its models.
- `make-default` Make default (with a confirmation) sets the default chat model.
- `library` one table lists every model, cloud and local.
- `search` the search box narrows the list.
- `sort` a column heading sorts the table; pressing it again flips the order (desktop only).
- `provider-filter` the Provider menu filters the table (desktop only).
- `status` every row says its status (In use, Ready, Download with a size, Too big, …; desktop only).
- `models-wide` the table and details fill a 2560x1440 window.
- `details` choosing a model opens its details (panel on desktop, sheet on phones).
- `add-provider-dialog` the dialog lists provider kinds (OpenAI, Anthropic, LM Studio, Ollama, …) and cancels.
- `tab-local`, `tab-arena`, `tab-evals`, `tab-library` each part renders (All models; On this Mac; Test models' two modes).
- `local-table` On this Mac lists the models here, chat models first; ones Cloth can't chat with are folded away.
- `local-settings` choosing a model opens its details; Advanced options has the settings with section tabs that jump
  and follow the scroll.
- `local-log` Server log opens the log and Hide server log closes it.

## How to get to it (user POV)

- Sidebar › Models (phones: More › Models).

## Driving it with journeys.mjs

Preconditions:

- Mock LLM answering on `http://127.0.0.1:5155/v1` (started by `up`).

- **Add provider.** `Add model` › `Connect an account or server` › `Custom (OpenAI-compatible)`; fill `Name` = `Mock LLM`, `Address` = the mock URL; `Test and add`. The dialog closes and `mock-chat`, `mock-embed` are listed.
- **Default.** Choose `mock-chat`, `Make default`, confirm `Make default` in the dialog; `settings.defaultModel.modelId` is `mock-chat`. (When it already is, the button reads "Default model" and is disabled.)
- **Search.** Type `embed` in `Search models`; `Favourite mock-embed` visible, `Favourite mock-chat` gone.
- **Sort.** Press `Model` in `[role=table][aria-label=Models]`; its column heading's `aria-sort` flips and so does the
  first row. The order is remembered.
- **Provider.** Set the `Provider` menu to `Mock LLM`: only the `mock-` models stay.
- **Details.** Choose `mock-chat`; `Compare answers` is visible.
- **Tabs.** In `nav[aria-label=Models]`: `On this Mac` (or `On this computer`), `All models`, `Test models`. The two
  test modes are in `[role=group][aria-label="How to test"]`: `Compare answers`, `Run a test set`.
- **On this Mac (read-only).** Models are buttons in `section[aria-label="Local models"] li`; the details are
  `section[aria-label="<name> details"]`; `Advanced options` shows `section[aria-label="<id> settings"]`. With no
  local model the last two checks are SKIPPED.

## Gotchas

- On this Mac may show a **Lemonade Server already running on this computer** (port 13305), even in the isolated instance: it is the user's own. Never press Load, Unload, Download,
  Delete, Disconnect or Save server settings there. Its log tab says Cloth can't read an external server's output.
- The memory bar uses the live usage poll (every 5 s): a just-started model shows up a few seconds later.

- All models and Fits this Mac have download buttons with a size: gigabytes; never press them.
- Make default opens a confirmation; the first button only asks.
- Provider kind buttons wrap to two lines on narrow phones rather than truncating.
