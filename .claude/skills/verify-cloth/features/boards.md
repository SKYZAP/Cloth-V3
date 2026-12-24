# Boards

Ticket boards that Cloth's agents work from. With no board, a sample to try and one setup line; then your own board
with tickets, filters, columns and a list.

## Sub-features

- `sample` with no board, the sample opens, says it is a sample and shows To do, Working, Needs you and Done.
- `sample-review` approving a sample ticket moves it to Done.
- `sample-clear` Clear sample removes it; Show the sample brings it back.
- `own-board` opening the Cloth board replaces the sample; the setup line asks for a folder.
- `board-view` a board shows All / With agents / Needs you and Columns / List.
- `new-ticket` New ticket opens the form.
- `board-filter` Needs you toggles.

## How to get to it (user POV)

- Sidebar › Boards (phones: Boards tab).

## Driving it with journeys.mjs

Preconditions:

- Fresh instance for the sample; once a board is open, later runs (and phones) see the board view.

- **Sample.** Tap `Update the date picker`, then `Approve`; it is under Done. Tap `Clear sample`, then `Show the sample`.
- **Own board.** Tap `Use Plane or Jira`, `Cloth board`, `Use the Cloth board`; the sample is gone.
- **Board view.** Tap `New ticket`; a form opens; close. Tap `Needs you`; it is pressed; `All` restores.

## Gotchas

- `Use my folder` and `Choose a folder` open the system folder picker, which CDP cannot drive, so the journey opens
  the Cloth board without a folder.
- No agent runs on the sample: its tickets move on a timer.
- Plane and Jira need accounts; not covered.
