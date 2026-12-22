# Settings

All preferences. Desktop: category tabs (Models & Agents, General, Code Quality, Services & Remote, Data & About, Usage & Cost),
each holding several sections, and "Find a setting". Phones: a list of sections,
each opening as its own page with Back, and "Search settings".

## Sub-features

- `sections` every section opens (desktop 14; phones 10 — Languages, Phone, Swatches, Dependencies are desktop-only).
- `toolkit3d` Settings › Models includes the optional **3D & audio toolkit** group (`Local 3D model endpoint`, `Local audio endpoint`, `Hugging Face token`).
- `find` searching "parallel" narrows to Subagents.
- `toggle-persist` "Agents use Prettier" saves to the PC each time it flips, and is restored.
- `phone-pairing` Settings › Phone shows pairing and devices (desktop).
- `mcp-server` Settings › MCP server shows this instance's port.
- `settings-wide` (desktop) at 2560x1440 the page fills the window, lines up with its header and doesn't scroll sideways.

## How to get to it (user POV)

- Sidebar › Settings (phones: More › Settings).

## Driving it with journeys.mjs

Preconditions:

- Isolated instance; defaults (Prettier on).

- **Sections.** Desktop: tap the section's category tab in `[aria-label="Settings sections"]`; its heading shows in main. Phones: tap each in main, then `Back`.
- **Find.** Fill `Find a setting` / `Search settings` with `parallel`; the page shrinks to Subagents.
- **Persist.** Under Chat (desktop) or Coding rules/Chat (phones) tap switch `Agents use Prettier` twice; `settings.codeChecks.off` gains and loses `prettier`.
- **MCP port.** Settings › MCP server has an input with `7911`.

## Gotchas

- On a wide window each section's title sits in a column beside its settings, and longer sections split into two columns; on a normal window everything is one 780px column.
- A `Switch` inside a settings `Row` takes the row's label as its name (`RowLabel` context); the layout check also counts a wrapping `<label>` as a name and ignores `aria-hidden` handles.
- The settings page scrolls smoothly to a section; clicks wait for the target to stop moving.
