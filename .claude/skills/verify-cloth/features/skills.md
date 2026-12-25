# Skills

Every skill as cards: groups and single skills, marked Built in, Downloaded or Yours, with search, a source filter, a drawer
for one skill, and writing a new one.

## Sub-features

- `list` the five everyday skills and the 3D and games group are listed as Built in, with no switch.
- `search` the search box filters; no match offers Show every skill.
- `source` All / Built in / Downloaded / Yours.
- `toggle` a skill of yours turns off, stays off after navigating away, and turns back on.
- `open` a skill opens in a drawer with Overview, SKILL.md and Files. A built-in has no switch and no delete button.
- `write-one` Write a skill opens the editor.

## How to get to it (user POV)

- Library › Skills.

## Driving it with journeys.mjs

Preconditions:

- Fresh instance (built-ins added on first start). `skills.create` adds `journey-style`, a skill of yours, for `toggle`.

- **Search.** Fill `Find a skill` with `release`; `Release notes` remains and `Verify guide` goes.
- **Source.** `Built in` in the group `Where skills come from` hides `Journey style`; `Yours` shows only it; `All` restores.
- **Toggle.** Switch `Use journey-style in chats`: aria-checked flips, survives Agents → Skills, then flip back.
- **Open.** Tap `Verify guide`; the drawer `[role=dialog][aria-label="Verify guide"]` mentions the verification guide. Escape closes it.
- **Write one.** Tap `Write a skill`; name/description/instructions fields appear; close.

## Gotchas

- Cards show a readable name (`Verify guide`); switches keep the skill's own name (`Use journey-style in chats`).
- `Check for updates` shows only with a downloaded skill, and asks skills.sh over the network: journeys don't press it.
