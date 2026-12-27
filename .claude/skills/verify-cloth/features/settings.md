# Settings

All preferences. Desktop: a window over the page you were on, with a menu of eleven groups on the left and Find a setting
(Ctrl/Cmd F). Phones: the same panel as a page, with the groups in a row across the top. Usage is its own page: see
[dashboard](./dashboard.md).

## Sub-features

- `window` (desktop) it opens over the page, Esc closes it, and there is only ever one window.
- `sections` every group opens with all of its settings shown by default, and nothing scrolls sideways (desktop-only: Phone, Programs Cloth uses).
- `pages` bigger settings open inside Settings with a breadcrumb; Back (or Esc on desktop) returns.
- `find` "port" shows only the ports; "zzzz" says nothing matches.
- `mcp-server` "mcp port" shows this instance's port under `Settings › MCP`, reunited with Share Cloth and external servers.
- `toggle-persist` Name chats with AI saves, shows Saved, is listed under "N changed", and its arrow puts it back.
- `theme` Light and Dark change the window at once; the choice made before is put back.
- `backup` Back up now, then Restore › Use the last backup shows what's in it; the journey cancels there, because restoring restarts Cloth.
- `phone-pairing` Pair a phone shows a code inside Settings; Back cancels it.
- `programs` each program with Ready, Needs attention or Not installed.
- `jump` the sidebar's "On in background" opens Settings at Keep running.

## How to get to it (user POV)

- Sidebar › Settings, or Ctrl/Cmd , (phones: More › Settings).

## Driving it with journeys.mjs

Preconditions:

- Isolated instance; defaults (Name chats with AI on).

- **Scope.** Desktop: `[role=dialog][aria-label=Settings]`, not `main`. Phones: `main`.
- **Groups.** Buttons in `nav[aria-label=Settings]`; the group's name is the `h2`.
- **One setting.** `[data-setting=<id>]`, with the ids from `src/renderer/src/lib/settings-rows.ts`.

## Gotchas

- Going to any page closes the window, so a check that needs Settings opens it again.
- A `Switch` inside a settings `Row` takes the row's name as its label (`RowLabel` context).
- Choose, Create file and Save the list open the system's own file window, which the journeys can't drive.
  `tests/backup.test.ts` covers the files themselves.
- Text size is the window's zoom, so changing it moves every coordinate.
