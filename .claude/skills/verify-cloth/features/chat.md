# Chat

Conversations with a model: new chat, a composer with slash commands, Mode / Access / model menus, streamed
replies that cite knowledge sources, a chat list with filter, and (desktop) the side panel.

## Sub-features

- `new-chat` New chat opens an empty composer with suggestions.
- `send` a message streams a reply; with knowledge on it searches and cites sources.
- `persist` the chat is stored on the PC.
- `slash` typing `/` opens commands and skills.
- `composer-menus` Mode and Access menus open.
- `top-bar` (desktop) the top bar has `Fullscreen` and `Open sidebar` / `Close sidebar` (no Zen Focus, no widen button);
  the composer's `Attach` opens the system picker straight away (no Add menu).
- `pin` (desktop) a chat's menu has Pin; a pinned chat shows under Pinned at the top of the list; Unpin puts it back.
- `panel-files|terminal|git|agents|documents` side panel tabs (desktop). The sidebar terminal is the only terminal.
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
- **Top bar.** Buttons `Fullscreen` and `Open sidebar` (or `Close sidebar`) exist; nothing named Zen; `Attach` exists and
  `Add` does not. Don't tap `Attach`: it opens a native dialog the harness can't close.
- **Pin.** Fire `contextmenu` on the open chat's row (`[aria-current=page][data-chat-row]`), choose `Pin`; it shows in
  `section[aria-label=Pinned]` and `chat.list` has `pinnedAt`; do the same on the pinned row and choose `Unpin`.
- **Side panel.** `Open sidebar` in the top bar, then Files, Terminal, Changes, Agents and Plan each become the selected tab in
  `[role=tablist][aria-label="Inspector views"]`; a tab that isn't open is added from `Open new tab` (desktop only).
- **Done gate.** Make a temp git repo with an ast-grep `no-console` warning rule, commit, add a `console.log`.
  Create a chat on it (`chat.create`), set `workflow` to Build with `base`, open it with Quick jump, send `Build it`.
  The mock LLM calls `finish_stage` until the card shows `Problems left`; tap `Finish anyway`; the workflow reaches
  `review` and the spec's `log.md` has a `Finished anyway` line.
- **Filter.** Phones: Back to the list first. Desktop: the `Filter chats` button above the Chats list shows the box. `Filter chats` = `zzzz-no-match` hides every stored title; clearing shows them again.

## Gotchas

- On phones the list is hidden while a conversation is open; Back shows it.
- On phones the Access chip is icon-only below a 600 px composer (its name stays in aria-label); the model chip still truncates long names.
- The reply's stats line wraps between items, never inside one.
- AI chat titles come from the mock LLM and look odd.
