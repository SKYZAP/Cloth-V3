# Agents

Cloth's team of agents: built-in Code reviewer, Designer, Merge confidence, Researcher; filter; an agent's profile;
compare what each may use; Squads.

## Sub-features

- `list` the four built-in agents are listed.
- `filter` Filter agents narrows the list.
- `open` an agent's profile opens (tools, model, access).
- `compare` `Compare` on the Agents page shows the compare table.
- `squads` the Squads view opens (experimental).
- `agents-wide` (desktop) at 2560x1440 the page fills the window, lines up with its header and doesn't scroll sideways.

## How to get to it (user POV)

- Sidebar › Agents (phones: More › Agents).

## Driving it with journeys.mjs

Preconditions:

- Any instance.

- **Filter.** Fill `Filter agents` with `review`; the list shows Code reviewer, not Designer.
- **Open.** Desktop: tap the `Code reviewer` row in `section[aria-label="Agents directory"]`. Phones: tap `Code reviewer Reviews…`.
  The profile shows tools/model/access text.
- **Compare.** Tap `Compare`; `#agents-compare` appears.
- **Squads.** Tap `Squads`; "No squads yet" / Make a squad.

## Gotchas

- On phones a first tap on a card while the filter field has focus only closes the keyboard; tap again.
- Squads opens as a bottom sheet on phones.
