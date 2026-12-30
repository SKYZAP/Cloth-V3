# App shell and navigation

Getting to every page: the desktop sidebar (New chat, Boards and Automations; the chats; Models, Library and Settings), Quick jump, a collapsible sidebar and
Notifications (what needs you, and the event log; it replaced the Inbox page); on phones a bottom tab bar with the Inbox first, and a More sheet.

## Sub-features

- `reach-<page>` each of Chat, Boards, Automations, Agents, Knowledge, Skills, Swatches, Models, Dashboard, Settings opens and renders.
- `quick-jump` Quick jump (Ctrl/Cmd+K) starts on the Skills page in Library when `Skills` is typed, and Enter opens it (desktop).
- `sidebar-collapse` the sidebar collapses and expands (desktop).
- `notifications` Notifications opens with a Needs you tab (approvals, questions, changes to review, flagged tickets, automation runs) and a Log tab; the sidebar has no Inbox (desktop).
- `window-buttons` on Windows and Linux, minimise, maximise and close line up with the page header's own buttons, and turn light over a dialog in either theme (desktop).
- `phone-inbox` Inbox is the first tab and opens as a page ("All clear" or items) (phones).
- `phone-models` Models has one header row, and On your Mac (or PC), All and Test open (phones).
- `phone-more` the More sheet lists the remaining pages under the desktop's names (phones).
- `phone-forget-pc` the computer card's Forget Mac (or Forget PC) is reachable and its confirmation fits the screen (cancelled, never confirmed).

## How to get to it (user POV)

- Desktop: sidebar buttons; `Quick jump (Ctrl+K)`; `Collapse sidebar (Ctrl+B)` / `Expand sidebar`; the bell `Notifications` next to Settings.
- Phone: tabs `Inbox`, `Chats`, `Boards`, `More`; the More sheet holds Automations, Models, Library, Settings, then the computer card (Reconnect, Forget, Add). Wide screens (rail) open the same card from `Your Mac` or `Your PC`.

## Driving it with journeys.mjs

Preconditions:

- Any instance; on phones, a paired target.

- **Reach pages.** `go(page)` for each page; `main` must have text within 6 s. On desktop there is no Chat button: `go('Chat')`
  opens a chat from the Chats list, or `New chat`. Agents, Skills, Knowledge and Swatches are tabs under `Library`;
  Dashboard is `Usage` under `Settings`. Buttons are matched on their own label, so shortcut hints and counts don't matter.
- **Quick jump.** Tap `Quick jump`, type `Skills`; the selected `[role=option]` reads `Skills` then `Library`; Enter; `main h1` reads `Skills`.
- **Sidebar.** Width of `nav[aria-label=Pages]` shrinks after `Collapse sidebar` and returns after `Expand sidebar`.
- **Notifications.** No `Inbox` button in `nav[aria-label=Pages]`. Tap `Notifications`; the dialog has tabs `Needs you` and `Log`; tap `Log`.
- **Window buttons.** On Boards, Automations, Skills and Usage the nearest header button's centre is within 2 px of the window buttons'. In the light theme, open Settings; the buttons are near white. Skipped on a Mac, which draws its own.
- **Inbox.** Tap `Inbox`, the first tab; the page's heading is `Inbox`.
- **More.** Tap `More`; the sheet text includes Library, Models, Automations, Settings, and not Tools / Run / MCP / Extensions.
- **Forget.** Open More (or Your Mac / Your PC); the sheet's bottom must be on screen and the page must not need scrolling to reach `Forget Mac` or `Forget PC`; tap it; the alertdialog must be fully on screen and on top once faded in; tap `Cancel`.

## Gotchas

- Phones and desktop share one page list (`PAGE_NAV` in `lib/nav.ts`): MCP and custom tools sit under Settings › MCP, Run under Models › Local.
- `scrollIntoView` scrolls even `overflow: hidden` ancestors, so a reachability check must also assert the page did not scroll; otherwise a sheet that runs off the screen still "passes".
- Screenshots of a confirmation taken during its fade-in show it behind the sheet; wait for opacity 1.
- Inside a chat or a settings page the tab bar slides off-screen; go Back first.
- On the unfolded Fold (≈690 px) the tab-bar layout is used, not the side rail.
