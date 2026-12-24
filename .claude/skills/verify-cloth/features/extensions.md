# Extensions

Connections (apps Cloth's chats can use, and apps that can use Cloth, each with its own key), tool packs and the full
tool list, and activity.

## Sub-features

- `connections` both directions, Import from them and Paste a config.
- `connect-app` (desktop) Connect an app makes a key shown once, with this instance's port; Disconnect removes it.
- `paste-config` Paste a config opens and cancels.
- `tool-packs` what a new chat starts with, and each pack with its cost.
- `tools` See all tools lists every tool.
- `activity` the Activity tab renders.
- `extensions-wide` (desktop) at 2560x1440 the page fills the window, lines up with its header and doesn't scroll sideways.
- `registry-search` (SKIPPED) searching the public MCP registry.

## How to get to it (user POV)

- Desktop: Sidebar › Extensions. Phones: More › MCP and More › Tools (separate entries).

## Driving it with journeys.mjs

Preconditions:

- Isolated instance (MCP on 7911) with no app connected.

- **Connect an app.** `Connect an app`, `Make its key`; the dialog shows `Bearer cloth_…` and `7911`; `I’ve added it`;
  the key is gone from the page; `Disconnect Claude Code` and confirm.
- **Paste a config.** Tap `Paste a config`; a dialog opens; close.
- **Tools / Activity.** Tap `Tools`, wait for the measured start, `See all`, then `Activity`, and back to `Connections`.

## Gotchas

- Registry search and "Add playwright/context7" reach the internet; not in the default journeys.
- Phones don't show Connect an app, Disconnect, or Check it, and the desktop refuses those calls from a phone.
- To see "Waiting for your OK", connect an app that may create tools and call `tool_create` over `/mcp` with its key.
