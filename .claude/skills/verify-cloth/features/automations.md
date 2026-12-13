# Automations

Flows that run by themselves (schedules, triggers): the empty state, the editor, and describing one in words.

## Sub-features

- `empty` the page explains automations when there are none.
- `new` New automation opens the editor.
- `describe` Describe an automation opens a prompt.

## How to get to it (user POV)

- Sidebar › Automations (phones: More › Automations).

## Driving it with journeys.mjs

Preconditions:

- Any instance.

- **New.** Tap `New automation`; trigger/step fields appear; close.
- **Describe.** Tap `Describe an automation` (only shown with no automations); a prompt opens; close.

## Gotchas

- Generating an automation from a description needs a capable model; the mock LLM is not one, so the journey stops at the prompt.
