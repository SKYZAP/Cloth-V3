# Chat

Conversations with a model: new chat, a composer with slash commands, Mode / Access / model menus, streamed
replies that cite knowledge sources, a chat list with filter, and (desktop) the side panel.

## Sub-features

- `new-chat` New chat opens an empty composer with suggestions.
- `send` a message streams a reply; with knowledge on it searches and cites sources.
- `persist` the chat is stored on the PC.
- `slash` typing `/` opens commands and skills.
- `composer-menus` Mode and Access menus open.
- `panel-files|terminal|git|agents|documents` side panel tabs (desktop).
- `filter` Filter chats narrows the list and clearing brings it back.
- `done-gate` (desktop) a Spec → Ship Build that adds a rule problem is refused twice, the card shows Problems left,
  and Finish anyway starts Review and writes the problems to `log.md`.

## How to get to it (user POV)

- Sidebar › Chat (phones: Chat tab). `New chat` (red +). Composer `Ask anything — / for commands & skills, @ for files & agents`.

## Driving it with journeys.mjs

Preconditions:

- Mock LLM provider added and default ([models](./models.md)); knowledge on (default) with the bundled examples.

- **New chat.** Tap `New chat`; textbox `Ask anything` appears.
- **Send.** Fill it with a unique question; tap `Send message`; the `[role=log]` transcript gains the question and a reply ending "(mock-chat response)" with "1 source".
- **Persist.** `chat.list` returns at least one chat.
- **Slash.** Fill `/`; a menu with skills/commands appears; clear and Escape.
- **Menus.** `Mode:` and `Access:` buttons (match by aria-label prefix) open menus with Chat/Plan/Code and Manual/Auto options.
- **Side panel.** Tabs in `nav[aria-label="Side panel tabs"]` open (desktop only).
- **Done gate.** Make a temp git repo with an ast-grep `no-console` warning rule, commit, add a `console.log`.
  Create a chat on it (`chat.create`), set `workflow` to Build with `base`, open it with Quick jump, send `Build it`.
  The mock LLM calls `finish_stage` until the card shows `Problems left`; tap `Finish anyway`; the workflow reaches
  `review` and the spec's `log.md` has a `Finished anyway` line.
- **Filter.** Phones: Back to the list first. `Filter chats` = `zzzz-no-match` hides every stored title; clearing shows them again.

## Gotchas

- On phones the list is hidden while a conversation is open; Back shows it.
- On phones the Access chip is icon-only below a 600 px composer (its name stays in aria-label); the model chip still truncates long names.
- The reply's stats line wraps between items, never inside one.
- AI chat titles come from the mock LLM and look odd.
