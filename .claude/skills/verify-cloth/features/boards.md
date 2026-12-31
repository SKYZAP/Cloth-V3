# Boards

Ticket boards that Cloth's agents work from. With no board, three setup steps (or a sample to look at); then your own
board, where each ticket goes through Spec → Ship and keeps its spec, state machine, changes and review.

## Sub-features

- `setup` with no board, setup opens on Where is your code?
- `sample` Look at a sample first opens a sample board with To do, Working, Needs you and Done.
- `sample-review` a sample ticket shows its changes and states; Approve moves it to Done.
- `own-code` folder, agent and first ticket, then Start work opens the board.
- `on-its-own` a ticket goes from the request to finished changes without asking.
- `stop-for-approvals` the board setting makes the next ticket wait for you.
- `question` the agent's question waits on the ticket; Send answer carries on.
- `spec` the spec waits for approval with its state machine drawn.
- `changes` Build and Review end with the changed files and the findings.
- `approve` Approve puts the change in the folder; the spec stays in Cloth's own `<home>/<project>/specs/<slug>/`, never in the folder.
- `new-ticket` New ticket adds a ticket to To do.
- `search` Search filters the tickets; Show as a list changes the layout.
- `settings` Board settings open in a drawer.
- `switch-board` the board's name opens a list of every board with Local, Plane or Jira beside it, and picks another.

## How to get to it (user POV)

- Sidebar › Boards (phones: Boards tab).

## Driving it with journeys.mjs

Preconditions:

- Fresh instance for setup, the sample and the ticket run; once a board is open, later runs (and phones) start at
  `new-ticket`.
- The mock model plays the ticket's agent (`boardTicket` in `scripts/mock-llm.mjs`): one question (when it may ask), a spec with a state
  machine, one built file, one fixed finding.

- **Sample.** Tap `Look at a sample first`, then `Update the date picker`, then `Approve`; it is under Done.
- **Own code.** Tap `Use my own code`, pick the folder, `Continue`, `Continue`, type a ticket, `Start work`.
- **On its own.** Wait for the ticket under Needs you with `1 change ready`; it lists the changed files.
- **With approvals.** `Board settings` › `Show reviews and retries` › `Stop for approvals`; add a second ticket.
- **Ticket.** Under Needs you, open the second ticket; `Send answer`; wait for the spec; `Approve and build`; wait for the
  changes; `Approve`; open it again under Done.

- **Switch board.** `button[title="Switch board"]` in the header (shown once a board exists); rows are in `[role=menu]`. The journey makes
  a second Cloth board, `Side work`.

## Gotchas

- `Choose another folder` opens the system folder picker, which CDP cannot drive. The journey makes a chat in a
  temporary folder first, so the folder is in the list.
- No agent runs on the sample: its tickets move on a timer.
- Pull requests need GitHub, and Plane and Jira need accounts; not covered.
