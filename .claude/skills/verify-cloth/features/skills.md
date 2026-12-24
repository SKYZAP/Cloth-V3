# Skills

The skill hub: Everyday work, your other skills and Packs, with search, usage filters, per-skill "use in chats" switches, a skill's
instructions, and writing a new one.

## Sub-features

- `list` the five everyday skills are listed; the 3D skills are not, because their pack is off.
- `pack` the 3D and games switch shows its skills when on, and hides them when off.
- `search` the search box filters.
- `usage-filter` All / Used / Never used.
- `toggle` "Use <skill> in chats" turns off, stays off after navigating away, and turns back on.
- `open` a skill opens with its instructions.
- `write-one` Write one opens the editor.

## How to get to it (user POV)

- Library › Skills.

## Driving it with journeys.mjs

Preconditions:

- Fresh instance (built-ins added on first start).

- **Search.** Fill the `Search` box in main with `release`; `Release notes` remains and `Verify guide` goes.
- **Filter.** `Never used` shows unused skills; `All` restores.
- **Toggle.** Switch `Use verify-guide in chats`: aria-checked flips, survives Agents → Skills, then flip back.
- **Open.** Tap `Verify guide`; the instructions mention the verification guide. Phones: Back.
- **Write one.** Tap `Write one`; name/description/instructions fields appear; close.

## Gotchas

- Rows show a readable name (`Verify guide`); switches keep the skill's own name (`Use verify-guide in chats`).
- On phones an opened skill covers the list until Back.
