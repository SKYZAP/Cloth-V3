# Models

The Models page: All (lists, filters, details), Local (GPU memory, installed models, load options, Search models,
Configure), Test, and Add provider.

## Sub-features

- `add-provider` Add provider › Custom (OpenAI-compatible): a wrong address fails the test, the right one passes, and only Add provider saves it.
- `make-default` a model opened in the list has Set as default for chats; the panel at the top then names it and has no buttons.
- `library` All has a row for every model, cloud and local.
- `search` Find a model narrows the list by name and by tag.
- `show` All has a group for each provider; versions share a row; Jump to moves the list; the filters narrow it (desktop only).
- `status` every row says its context, size or state (desktop only).
- `models-wide` the lists fill a 2560x1440 window.
- `details` choosing a row opens it in place with its cost and actions.
- `add-provider-dialog` step 1 lists every provider in one group; step 2 has the sign-in, key, address and name; Back returns.
- `tab-local`, `tab-arena`, `tab-evals`, `tab-library` each part renders (Local; Test's two modes; All).
- `local-list` Local shows the GPU memory bar and a row for each installed model, and suggests nothing to download.
- `local-find` Find an installed model narrows that list, and says so when nothing matches.
- `local-search` Search models opens a window that covers Lemonade and Hugging Face, or one of them; every result says
  its source (uses the network). Without a running Lemonade server only Hugging Face results are required.
- `local-settings` a row opens its load options; Runtime & sampling › All options has every setting in sections.
- `configure` Configure shows Lemonade and llama.cpp settings together, with Logs visible on the right.

## How to get to it (user POV)

- Sidebar › Models (phones: More › Models).

## Driving it with journeys.mjs

Preconditions:

- Mock LLM answering on `http://127.0.0.1:5155/v1` (started by `up`).

- **Add provider.** `Add provider` › `Custom (OpenAI-compatible)`; fill `Name` = `Mock LLM`, `Address` = the mock URL; `Test`, then `Add provider`. The dialog closes and `mock-chat`, `mock-embed` are listed.
- **Default.** Open the row `article[aria-label=mock-chat]` (its `h3 button` has `aria-expanded`), `Set as default for chats`; `settings.defaultModel.modelId` is `mock-chat`, `section[aria-label="Default models"]` names it and the row says `Default for chats`.
- **Search.** Type `embed` in `Find a model`; the row `article[aria-label=mock-embed]` stays, `mock-chat` goes.
- **Show.** The groups are `section[data-provider]`: `This Device`, one for each cloud provider (the journey adds `Far Cloud` and
  `Other Cloud` at an address that doesn't exist, and removes them) and `Ready to download`. Versions are in
  `[role=group][aria-label=Version]`, filters in `[role=group][aria-label="Show models with"]`.
- **Details.** Open `mock-chat`; `Compare answers` is in the row.
- **Tabs.** In `nav[aria-label=Models]`: `All`, `Local`, `Test`. The two test modes are in
  `[role=group][aria-label="How to test"]`: `Compare answers`, `Run a test set`.
- **Local (read-only).** Rows are `section[aria-label="Installed"] article`; the load options are
  `section[aria-label="<name> details"]`; `Runtime & sampling` › `All options` shows `section[aria-label="<id> settings"]`.
  With no local model that check is SKIPPED.
- **Search models.** `Search models` in `main`; results are `[role=dialog] section[aria-label="Results"] article`, the
  source buttons `[role=group][aria-label=Source]`. The arrow button on a row downloads it at once: never press it.
- **Configure.** Lemonade and llama.cpp settings appear together under `Runtimes`; `Logs` is visible on the right by default. Open the dialog only: every control acts at once.

## Gotchas

- Local may show a **Lemonade Server already running on this computer** (port 13305), even in the isolated instance: it is the user's own. Never press Load, Unload, Download,
  Delete, or anything in Configure › Runtimes there. Its log says Cloth can't read an external server's output.
- The memory bar uses the live usage poll (every 5 s): a just-started model shows up a few seconds later.

- Download buttons in Search models and in a model's panel fetch gigabytes; never press them.
- Choosing an open row closes it.
- Provider kind buttons wrap to two lines on narrow phones rather than truncating.
