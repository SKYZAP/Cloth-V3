# Automations

Prompts that run by themselves (schedules, page checks): the empty state, the list, and the New automation page.

## Sub-features

- `empty` the page explains automations when there are none.
- `new` New automation asks "What should happen, and when?"; Cancel goes back.
- `steps` filling in the steps yourself shows the plan, While you're away and Try it now.
- `automations-wide` (desktop) at 2560x1440 the page fills the window, lines up with its header and doesn't scroll sideways.
- `columns` (desktop) a wide window lists automations in columns: Automation, Last run, Next run, On; a rename made elsewhere shows in the open list.

## How to get to it (user POV)

- Sidebar › Automations (phones: More › Automations).

## Driving it with journeys.mjs

Preconditions:

- Any instance.

- **New.** Tap `New automation` (with no automations, `Describe an automation` opens the same page); tap `Cancel`.
- **Steps.** Tap `New automation`, then `Or fill in the steps yourself`; the plan shows; tap `Cancel`.

- **Wide window.** The journey makes a paused `Wide window check` automation, sets the window to 2560x1440, looks for the columns, renames it with
  `workflows.saveAutomation` and waits for the new name in the list, then removes it.

## Gotchas

- On a narrow page the same rows stack without column headings.
- Keep running, the tray menu, open at login and missed runs need a real window, sleep or a restart, so the journey
  does not cover them. `tests/automation-missed.test.ts` and `tests/background.test.ts` cover their logic.
- Generating an automation from a description needs a capable model; the mock LLM is not one, so the journey stops at the prompt.
