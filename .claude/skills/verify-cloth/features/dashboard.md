# Usage

How much work stayed on this computer, cost, the spending limit, usage over time, and counts that link to their pages.
The page id is still `dashboard`.

## Sub-features

- `ranges` 24h / 7d / 30d / 90d / All switch.
- `usage-chart` usage reflects chats sent (count tile "N chats").
- `counts-link` a count tile ("3 skills") opens its page.
- `here-first` the page leads with the share of work done on this computer.
- `continue-setup` a new chat offers Continue setup, which reopens first-run setup.

## How to get to it (user POV)

- Settings › Models and spending › Open Usage (phones: More › Settings first).

## Driving it with journeys.mjs

Preconditions:

- At least one chat sent ([chat](./chat.md)).

- **Ranges.** Tap 24h, 30d, All, 7d; 7d ends pressed.
- **Usage.** Tap `Calls`; the tiles include `N chats` with N > 0.
- **Counts.** Tap the `skills` tile; the Skills search box appears.
- **Setup.** New chat, then tap `Continue setup`; `Set up Cloth` opens; close (X › Finish later).

## Gotchas

- The setup reminder in a new chat disappears once dismissed or done.
