# Boards

Ticket boards that Cloth Agent works from: a setup wizard (GitHub, tickets source, code folder, agent name), then
the board with tickets, filters and columns.

## Sub-features

- `setup` the wizard shows its steps.
- `choose-cloth-board` "Use the Cloth board" advances to the Code folder step.
- `agent-look` "Try another look" changes the agent preview.
- `board-view` an existing board shows All / With agents / Waiting for you.
- `new-ticket` New ticket opens the form.
- `board-filter` Waiting for you toggles.

## How to get to it (user POV)

- Sidebar › Boards (phones: Boards tab).

## Driving it with journeys.mjs

Preconditions:

- Fresh instance for the wizard; once the Cloth board is chosen, later runs (and phones) see the board view.

- **Wizard.** Text includes `Set up your board`, `Tickets`; tap `Use the Cloth board`; `Code folder` appears.
- **Board view.** Tap `New ticket`; a form opens; close. Tap `Waiting for you`; it is pressed; `All` restores.

## Gotchas

- The Code folder step opens the system folder picker, which CDP cannot drive; the journey stops there.
- Plane and Jira need accounts; not covered.
