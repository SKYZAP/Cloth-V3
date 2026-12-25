# Extensions

One list of what is connected to Cloth, Cloth's own tools for other apps above it, and activity.

## Sub-features

- `share` Use Cloth inside other apps comes first: On or Off, its switch, and the tools apps get. No Tools tab.
- `connect-app` (desktop) Connect an app makes a key shown once, with this instance's port; its dialog disconnects it.
- `paste-config` Add extension › Paste a config connects a server; its card says Connected.
- `connection` a card opens What Cloth may do; Allow, Ask first and Off are saved for each part; Edit goes and comes back.
- `make-tool` Add extension › Make a tool saves one, listed under Tools you made.
- `remove-connection` Remove, then its confirmation, takes the card away.
- `activity` the Activity tab renders.
- `extensions-wide` (desktop) at 2560x1440 the page fills the window, lines up with its header and doesn't scroll sideways.
- `registry-search` (SKIPPED) searching the public MCP registry.

## How to get to it (user POV)

- Desktop: Sidebar › Extensions. Phones: More › Extensions.

## Driving it with journeys.mjs

Preconditions:

- Isolated instance (MCP on 7911) with no app connected.

- **Connect an app.** `Connect an app`, `Make its key`; the dialog shows `Bearer cloth_…` and `7911`; `I’ve added it`;
  the key is gone from the page; `Manage Claude Code`, `Disconnect Claude Code` and confirm.
- **Connect a server.** `Add extension`, `Paste a config`, the config of `tests/fixtures/echo-mcp.mjs` (it runs on this
  computer, no internet), `Add echo`. The card is `echo, Connected`.
- **Permissions.** The dialog's groups are `[role=group][aria-label="Look things up"]` and `"Make changes"`.

## Gotchas

- Find an app and adding playwright or context7 reach the internet; not in the default journeys.
- Phones don't show Connect an app, Disconnect, or Check it, and the desktop refuses those calls from a phone.
- To see "Waiting for your OK", connect an app that may create tools and call `tool_create` over `/mcp` with its key.
- "You turned off these Cloth tools" shows only when `settings.toolPacks` has a pack set to false.
