# Automations

Flows that run by themselves (schedules, triggers): the empty state, the editor, and describing one in words.

## Sub-features

- `empty` the page explains automations when there are none.
- `new` New automation opens the editor.
- `describe` Describe an automation opens a prompt.
- `automations-wide` (desktop) at 2560x1440 the page fills the window, lines up with its header and doesn't scroll sideways.
- `columns` (desktop) a wide window lists automations in columns: Agent, Schedule, Next run, Last run.

## How to get to it (user POV)

- Sidebar › Automations (phones: More › Automations).

## Driving it with journeys.mjs

Preconditions:

- Any instance.

- **New.** Tap `New automation`; trigger/step fields appear; close.
- **Describe.** Tap `Describe an automation` (only shown with no automations); a prompt opens; close.

- **Wide window.** The journey makes a paused `Wide window check` automation, sets the window to 2560x1440, looks for the columns, then removes it.

## Gotchas

- Below a 1240px wide page the same rows are two lines without column headings.
- Generating an automation from a description needs a capable model; the mock LLM is not one, so the journey stops at the prompt.
