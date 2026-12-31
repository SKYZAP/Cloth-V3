# Skills

Every skill on shelves: sets from one repository, then single skills, with search, a usage filter, switches for chats, a drawer
for one skill, and writing a new one.

## Sub-features

- `list` the built-in skills are listed, with no switch.
- `search` the search box filters; no match says so.
- `usage-filter` All / Used / Never used.
- `toggle` a skill of yours turns off, stays off after navigating away, and turns back on.
- `open` a skill opens in a drawer with Overview, SKILL.md and Files. A built-in has no delete button.
- `write-one` Write one opens the editor.

## How to get to it (user POV)

- Library › Skills.

## Driving it with journeys.mjs

Preconditions:

- Fresh instance (built-ins added on first start). `skills.create` adds `journey-style`, a skill of yours, for `toggle`.

- **Search.** Fill `Search skills` with `release`; `release-notes` remains and `create-verification-skill` goes.
- **Filter.** In the group `Show`, `Never used` and `Used` split the list; `All` restores.
- **Toggle.** Switch `Use journey-style in chats`: aria-checked flips, survives Agents → Skills, then flip back.
- **Open.** Tap the tile `[data-focus-key="skill:create-verification-skill"]`; the drawer has its title. Escape closes it.
- **Write one.** Tap `Write one`; name/description/instructions fields appear; close.

## Gotchas

- `Update set` shows only on a downloaded set, and asks skills.sh over the network: journeys don't press it.
