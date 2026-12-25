# Cloth verification map

The maintained source for verifying Cloth's user-facing behaviour. Read this index, then the feature file, before
driving the app. `scripts/journeys.mjs` implements every journey below; feature ids match its `--only` values.

## Baseline preconditions

- An instance launched by `control-cloth.mjs up` (isolated `CLOTH_HOME`, MCP 7911, phone server 7912, mock LLM 5155).
- `control-cloth.mjs doctor` prints only OK lines, including "window renders as visible".
- Phone targets: `mobile-up` (phone web UI) or `android-up <AVD> [--size WxH --density D]`, each paired.
- Journeys run in map order: `onboarding` needs a fresh instance; `models` adds the Mock LLM provider the
  `chat`, `knowledge` (Ask) and `dashboard` journeys rely on.
- Never drive an instance this run did not start.

## Driving conventions

- Locate by role and accessible name; never by coordinates or classes. Covered or off-screen elements don't count.
- Desktop: mouse. Phones: touch. Text: `fill()` (focus, select, type, verify).
- Start each feature with `go(<page>)`: sidebar on desktop; tab bar, More sheet or Back on phones.
- Read side effects through `window.cloth.invoke` (`settings.get`, `chat.list`); never use it to perform the step.
- Restore what a journey changes (switches are flipped back; dialogs cancelled).

## Proof and skip reporting

- Each check records PASS / FAIL / WARN (passed, but new console errors) / SKIP with a reason.
- Screenshots of the resulting state per step, `-FAIL.png` on failure, an ARIA outline per page.
- Every page ends with a layout check: no sideways scrolling; on phones, targets under 24 px; buttons without a name.
- A SKIP is never reported as verified through another path.

## Which code each feature covers

`map.json` lists the source paths each feature verifies. `tests/feature-map.test.ts` fails when a page or phone
screen belongs to no feature, and on pull requests `scripts/check-feature-map.mjs` warns when a mapped file
changed but neither its feature file nor `journeys.mjs` did. Add a new page to `map.json` with its feature.

## Feature entry contract

Each feature file: an H1 and one paragraph, then exactly `Sub-features`, `How to get to it (user POV)`,
`Driving it with journeys.mjs` (starting with `Preconditions:`), `Gotchas`.

## Features

- [First-run setup](./onboarding.md) — welcome, steps, close confirmation, reopen from Dashboard.
- [App shell and navigation](./shell.md) — every page reachable on each layout, quick jump, sidebar, log, phone Inbox/More.
- [Models](./models.md) — add a provider, default model, library search, details, Local/Arena/Evals.
- [Local models](./local.md) — opt-in (`--only local`): real Lemonade models of every kind and a llama.cpp runner, downloaded, loaded, used, unloaded.
- [Chat](./chat.md) — new chat, send and stream with sources, slash menu, composer menus, side panel, filter.
- [Knowledge](./knowledge.md) — collections, find passages, ask with sources, memories, new collection.
- [Skills](./skills.md) — list, search, usage filter, on/off per chat, open, write one.
- [Agents](./agents.md) — built-in agents, filter, profile, compare, squads.
- [Automations](./automations.md) — empty state, new automation, describe one.
- [Boards](./boards.md) — setup wizard, or the board view with tickets and filters.
- [Swatches](./swatches.md) — tabs, examples, ask a chat.
- [Extensions](./extensions.md) — what is connected, use Cloth in other apps, permissions, your own tools, activity.
- [Dashboard](./dashboard.md) — ranges, usage, count tiles, continue setup.
- [Settings](./settings.md) — sections, find, a persisted switch, phone pairing, MCP port; phone drill-in layout.
- [Phone app and pairing](./phone.md) — pairing, live sync, phone layouts by screen size.
