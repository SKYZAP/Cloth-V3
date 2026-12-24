# Agents

Cloth's team of agents: built-in Code reviewer, Designer, Merge confidence, Researcher; filter; an agent's profile;
compare what each may use; Squads.

## Sub-features

- `list` the four built-in agents are listed.
- `filter` Filter agents narrows the list.
- `open` an agent's profile opens (tools, model, access).
- `abilities` every card says what the agent can do and has Start chat.
- `compare` `Compare what they can do` shows the table, which is closed until then.
- `squads` Manage squads opens; squads are marked experimental.
- `agents-wide` (desktop) at 2560x1440 the page fills the window, lines up with its header and doesn't scroll sideways.

## How to get to it (user POV)

- Library › Agents.

## Driving it with journeys.mjs

Preconditions:

- Any instance.

- **Filter.** Fill `Filter agents` with `review`; the list shows Code reviewer, not Designer.
- **Open.** Tap the name `Code reviewer` in `section[aria-label="Agents directory"]`.
  The profile shows tools/model/access text.
- **Compare.** Tap `Compare what they can do`; `#agents-compare` appears.
- **Squads.** Tap `Manage squads`; "No squads yet" / Make a squad.

## Gotchas

- On phones a first tap on a card while the filter field has focus only closes the keyboard; tap again.
- Squads opens as a bottom sheet on phones.
- `Share as a file…` and `Import file` open desktop dialogs, so phones don't show them and the journeys don't tap them.
