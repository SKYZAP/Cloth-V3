# Models

The Models page: All (cards, filters, details), Local (memory, one search, load options, Configure), Test, and Add
provider.

## Sub-features

- `add-provider` Add provider › Custom (OpenAI-compatible) › Test and add connects a server and lists its models.
- `make-default` Make default (with a confirmation) sets the default chat model.
- `library` All has a card for every model, cloud and local.
- `search` Find a model narrows the cards by name and by tag.
- `show` All has a group for each provider; Local and Favourites each show their part (desktop only).
- `show-more` the last card of a long group shows more of it (desktop only).
- `status` every card says its state, size or provider, and has tags (desktop only).
- `models-wide` the cards fill a 2560x1440 window.
- `details` choosing a card opens its panel.
- `add-provider-dialog` the dialog lists provider kinds (OpenAI, Anthropic, LM Studio, Ollama, …) and cancels.
- `tab-local`, `tab-arena`, `tab-evals`, `tab-library` each part renders (Local; Test's two modes; All).
- `local-cards` Local shows the memory bar and a card for each installed model.
- `local-search` one search covers Lemonade and Hugging Face; every result says its source (uses the network).
- `local-settings` a card opens its load options; Fine-tuning › All options has every setting in sections.
- `configure` Configure opens with Lemonade, llama.cpp and Log.

## How to get to it (user POV)

- Sidebar › Models (phones: More › Models).

## Driving it with journeys.mjs

Preconditions:

- Mock LLM answering on `http://127.0.0.1:5155/v1` (started by `up`).

- **Add provider.** `Add provider` › `Custom (OpenAI-compatible)`; fill `Name` = `Mock LLM`, `Address` = the mock URL; `Test and add`. The dialog closes and `mock-chat`, `mock-embed` are listed.
- **Default.** Choose `mock-chat`, `Make default`, confirm `Make default` in the dialog; `settings.defaultModel.modelId` is `mock-chat`. (When it already is, the button reads "Default model" and is disabled.)
- **Search.** Type `embed` in `Find a model`; the card `article[aria-label=mock-embed]` stays, `mock-chat` goes.
- **Show.** `[role=group][aria-label=Show]`; the groups are `section[aria-label="This Device"]`, one for
  each cloud provider (the journey adds `Far Cloud` and `Other Cloud` at an address that doesn't exist, and removes them) and `Ready to download`.
- **Show more.** The last card of a long group: `Show 48 more from <group>`.
- **Details.** Choose `mock-chat`; `Compare answers` is visible.
- **Tabs.** In `nav[aria-label=Models]`: `All`, `Local`, `Test`. The two test modes are in
  `[role=group][aria-label="How to test"]`: `Compare answers`, `Run a test set`.
- **Local (read-only).** Cards are `section[aria-label="Installed"] article`; the load options are
  `section[aria-label="<name> details"]`; `Fine-tuning` › `All options` shows `section[aria-label="<id> settings"]`.
  With no local model that check is SKIPPED.
- **Configure.** The dialog's tabs are `Lemonade`, `llama.cpp` and `Log`. Open them only: every control acts at once.

## Gotchas

- Local may show a **Lemonade Server already running on this computer** (port 13305), even in the isolated instance: it is the user's own. Never press Load, Unload, Download,
  Delete, or anything in Configure › Lemonade there. Its log says Cloth can't read an external server's output.
- The memory bar uses the live usage poll (every 5 s): a just-started model shows up a few seconds later.

- Cards under Ready to download and Fits this device have Download buttons: gigabytes; never press them.
- Make default opens a confirmation; the first button only asks.
- Provider kind buttons wrap to two lines on narrow phones rather than truncating.
