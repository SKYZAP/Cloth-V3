# Agents

Cloth's team of agents: built-in Code reviewer, Designer, Merge confidence, Researcher; filter; an agent's profile;
compare what each may use; Squads.

## Sub-features

- `list` the four built-in agents are listed.
- `filter` Filter agents narrows the list.
- `open` an agent's profile opens (tools, model, access).
- `compare` "Compare what each agent may use" opens.
- `squads` the Squads view opens (experimental).

## How to get to it (user POV)

- Sidebar › Agents (phones: More › Agents).

## Driving it with journeys.mjs

Preconditions:

- Any instance.

- **Filter.** Fill `Filter agents` with `review`; the list shows Code reviewer, not Designer.
- **Open.** Tap `Code reviewer Reviews…`; the profile shows tools/model/access text.
- **Compare.** Tap `Compare what each agent may use`; a view opens; close.
- **Squads.** Tap `Squads`; "No squads yet" / Make a squad.

## Gotchas

- On phones a first tap on a card while the filter field has focus only closes the keyboard; tap again.
- Squads opens as a bottom sheet on phones.
