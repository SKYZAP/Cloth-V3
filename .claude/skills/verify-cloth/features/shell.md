# App shell and navigation

Getting to every page: the desktop sidebar (Work / Library / System groups), Quick jump, a collapsible sidebar and
Notifications (what needs you, and the event log; it replaced the Inbox page); on phones a bottom tab bar, an Attention inbox and a More sheet.

## Sub-features

- `reach-<page>` each of Chat, Boards, Automations, Agents, Knowledge, Skills, Swatches, Models, Extensions, Dashboard, Settings opens and renders.
- `quick-jump` Quick jump (Ctrl/Cmd+K) finds "Skills" and opens it (desktop).
- `sidebar-collapse` the sidebar collapses and expands (desktop).
- `notifications` Notifications opens with a Needs you tab (approvals, questions, changes to review, flagged tickets, automation runs) and a Log tab; the sidebar has no Inbox (desktop).
- `phone-inbox` the Attention inbox sheet opens ("All clear" or items) (phones).
- `phone-more` the More sheet lists the remaining pages under the desktop's names (phones).
- `phone-forget-pc` the Your PC card's Forget PC is reachable and its confirmation fits the screen (cancelled, never confirmed).

## How to get to it (user POV)

- Desktop: sidebar buttons; `Quick jump (Ctrl+K)`; `Collapse sidebar (Ctrl+B)` / `Expand sidebar`; the bell `Notifications` next to Settings.
- Phone: tabs `Chat`, `Boards`, `Inbox`, `Swatches`, `More`; the More sheet holds Automations, Agents, Knowledge, Skills, Models, Extensions, Dashboard, Settings, then the Your PC card (Reconnect, Forget PC, Add PC). Wide screens (rail) open the same card from `Your PC`.

## Driving it with journeys.mjs

Preconditions:

- Any instance; on phones, a paired target.

- **Reach pages.** `go(page)` for each page; `main` must have text within 6 s. On desktop there is no Chat button: `go('Chat')`
  opens a chat from the Chats list, or `New chat`. Agents, Knowledge (Collections) and Swatches are tabs under `Library`;
  Dashboard is `Usage & Cost` under `Settings`. Buttons are matched on their own label, so shortcut hints and counts don't matter.
- **Quick jump.** Tap `Quick jump`, type `Skills`, choose the `Skills` result; `main h1` reads `Skills`.
- **Sidebar.** Width of `nav[aria-label=Pages]` shrinks after `Collapse sidebar` and returns after `Expand sidebar`.
- **Notifications.** No `Inbox` button in `nav[aria-label=Pages]`. Tap `Notifications`; the dialog has tabs `Needs you` and `Log`; tap `Log`.
- **Inbox.** Tap `Inbox`; a sheet `Attention inbox` appears; close it.
- **More.** Tap `More`; the sheet text includes Agents, Knowledge, Skills, Models, Extensions, Settings, and not Tools / Run / MCP.
- **Forget PC.** Open More (or Your PC); the sheet's bottom must be on screen and the page must not need scrolling to reach `Forget PC`; tap it; the alertdialog must be fully on screen and on top once faded in; tap `Cancel`.

## Gotchas

- Phones and desktop share one page list (`PAGE_NAV` in `lib/nav.ts`): Tools sits under Extensions, Run under Models › Local.
- `scrollIntoView` scrolls even `overflow: hidden` ancestors, so a reachability check must also assert the page did not scroll; otherwise a sheet that runs off the screen still "passes".
- Screenshots of a confirmation taken during its fade-in show it behind the sheet; wait for opacity 1.
- Inside a chat or a settings page the tab bar slides off-screen; go Back first.
- On the unfolded Fold (≈690 px) the tab-bar layout is used, not the side rail.
