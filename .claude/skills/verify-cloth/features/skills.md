# Skills

The skill hub: built-in and added skills, search, usage filters, per-skill "use in chats" switches, a skill's
instructions, and writing a new one.

## Sub-features

- `list` built-ins 3d-modeling, threejs-environments, 3d-webgl-environments, verify-guide are listed.
- `search` the search box filters.
- `usage-filter` All / Used / Never used.
- `toggle` "Use <skill> in chats" turns off, stays off after navigating away, and turns back on.
- `open` a skill opens with its instructions.
- `write-one` Write one opens the editor.

## How to get to it (user POV)

- Sidebar › Skills (phones: More › Skills).

## Driving it with journeys.mjs

Preconditions:

- Fresh instance (built-ins added on first start).

- **Search.** Fill the `Search` box in main with `three`; skills that mention it remain (`threejs-environments` and others) and `verify-guide` goes.
- **Filter.** `Never used` shows unused skills; `All` restores.
- **Toggle.** Switch `Use verify-guide in chats`: aria-checked flips, survives Agents → Skills, then flip back.
- **Open.** Tap `verify-guide How to write…`; the instructions mention the verification guide. Phones: Back.
- **Write one.** Tap `Write one`; name/description/instructions fields appear; close.

## Gotchas

- The search placeholder is "Search skills" on desktop and "Search 3 skills…" on phones; match `Search` within main.
- On phones an opened skill covers the list until Back.
