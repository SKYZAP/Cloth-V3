# Models

The Models page: Library of providers and models (search, capability filters, details), Add provider, the default
model, and the Local, Arena and Evals tabs.

## Sub-features

- `add-provider` Add provider › Custom (OpenAI-compatible) › Test and add connects a server and lists its models.
- `make-default` Make default (with a confirmation) sets the default chat model.
- `library` the provider's models are listed.
- `search` the search box narrows the list.
- `details` choosing a model opens its details (panel on desktop, sheet on phones).
- `add-provider-dialog` the dialog lists provider kinds (OpenAI, Anthropic, LM Studio, Ollama, …) and cancels.
- `tab-local`, `tab-arena`, `tab-evals`, `tab-library` each tab renders.

## How to get to it (user POV)

- Sidebar › Models (phones: More › Models).

## Driving it with journeys.mjs

Preconditions:

- Mock LLM answering on `http://127.0.0.1:5155/v1` (started by `up`).

- **Add provider.** `Add provider` › `Custom (OpenAI-compatible)`; fill `Name` = `Mock LLM`, `Address` = the mock URL; `Test and add`. The dialog closes and `mock-chat`, `mock-embed` are listed.
- **Default.** Choose `mock-chat`, `Make default`, confirm `Make default` in the dialog; `settings.defaultModel.modelId` is `mock-chat`. (When it already is, the button reads "Default model" and is disabled.)
- **Search.** Type `embed` in `Search N models…`; `Favourite mock-embed` visible, `Favourite mock-chat` gone.
- **Details.** Choose `mock-chat`; `Compare in Arena` is visible.
- **Tabs.** `Local`, `Arena`, `Evals`, `Library` each render content.

## Gotchas

- The library also lists llama.cpp catalog models with **Download now** — multi-GB; never press it.
- Make default opens a confirmation; the first button only asks.
- Provider kind buttons wrap to two lines on narrow phones rather than truncating.
