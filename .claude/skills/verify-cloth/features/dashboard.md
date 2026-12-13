# Dashboard

Usage over time (tokens, cost, calls by source/model), setup progress, and counts that link to their pages.

## Sub-features

- `ranges` 24h / 7d / 30d / 90d / All switch.
- `usage-chart` usage reflects chats sent (count tile "N chats").
- `counts-link` a count tile ("3 skills") opens its page.
- `continue-setup` Continue setup reopens first-run setup.

## How to get to it (user POV)

- Sidebar › Dashboard (phones: More › Dashboard).

## Driving it with journeys.mjs

Preconditions:

- At least one chat sent ([chat](./chat.md)).

- **Ranges.** Tap 24h, 30d, All, 7d; 7d ends pressed.
- **Usage.** Tap `Calls`; the tiles include `N chats` with N > 0.
- **Counts.** Tap the `skills` tile; the Skills search box appears.
- **Setup.** Tap `Continue setup`; `Set up Cloth` opens; close (X › Finish later).

## Gotchas

- The setup card disappears once dismissed or done.
