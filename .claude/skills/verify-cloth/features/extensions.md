# Extensions

MCP servers Cloth's chats can use (presets, registry, import, paste), Cloth's own MCP server for other apps
(connect an app, access), the tool list, and activity.

## Sub-features

- `mcp-servers` presets ("Often added first") and import/paste options.
- `connect-app` Connect an app shows setup for this instance's port.
- `paste-config` Paste a config opens and cancels.
- `tools` the Tools tab lists tools.
- `activity` the Activity tab renders.
- `extensions-wide` (desktop) at 2560x1440 the page fills the window, lines up with its header and doesn't scroll sideways.
- `registry-search` (SKIPPED) searching the public MCP registry.

## How to get to it (user POV)

- Desktop: Sidebar › Extensions. Phones: More › MCP and More › Tools (separate entries).

## Driving it with journeys.mjs

Preconditions:

- Isolated instance (MCP on 7911).

- **Connect an app.** Tap `Cursor`; the setup mentions `7911`; back to `Claude Code`.
- **Paste a config.** Tap `Paste a config`; a dialog opens; close.
- **Tools / Activity.** Tap `Tools`, `Activity` in main; content renders; back to `MCP servers`.

## Gotchas

- Registry search and "Add playwright/context7" reach the internet; not in the default journeys.
- The "Require a token" switch is labelled by a wrapping <label>; the layout check may count it as unnamed.
