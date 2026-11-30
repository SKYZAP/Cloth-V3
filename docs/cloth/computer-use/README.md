# Computer use

The `computer` tool lets an agent see the screen and use the mouse and keyboard on Windows and macOS. Cloth
minimises itself while the agent works, shows a banner with a stop shortcut, and stops if the user moves the
mouse.

## Code map

| File | Role |
|---|---|
| `src/main/computer/tool.ts` | `ComputerController`: the tool definition, consent, limits, one owner at a time, the failsafe, each action; `computerOffered` |
| `src/main/computer/host.ts` | `ElectronComputerHost`: minimise and restore Cloth, the banner window, the global stop shortcut, Cloth-window hit tests, OS permission checks; `createComputer` |
| `src/main/computer/screen.ts` | `listDisplays`, `capture`, `zoom` (Electron `desktopCapturer`, resized, JPEG) |
| `src/main/computer/coords.ts` | Display geometry: DIP vs physical pixels vs points, screenshot scaling, screenshot ↔ OS coordinates, region checks |
| `src/main/computer/input.ts`, `win.ts`, `mac.ts` | Native input through `koffi`: Win32 `SendInput`/`SetCursorPos`/`GetCursorPos`; macOS CoreGraphics events. Loaded only when computer use runs |
| `src/main/computer/prune.ts` | `pruneScreenshots`: only the latest 3 screenshots stay in the history |

## When it's offered

All of these must hold (`computerAvailable`, `computerOffered`):
- the chat's `computerUse` switch is on;
- the chat isn't in Plan mode;
- the model accepts images (`input` includes `image`);
- the agent is top level and a controller exists (Windows or macOS).

Unattended runs have no consent, so the tool refuses to start.

## Consent

- The first action in a chat asks for consent through the approvals system (`kind: 'computer'`): "Let Cloth use
  this computer for this chat? It minimises itself while it works and stops when you press Ctrl+Alt+Esc."
- Granting sets `computerConsent` on the chat. Switching `computerUse` off clears it, so turning it on again asks
  again.
- Declining returns `DECLINED` to the model.

## Actions

| Action | Notes |
|---|---|
| `screenshot` | Display capture scaled so the long edge is at most 1,280 px and the area at most 1.15 MP (`shotScale`), sent as a JPEG image. The trace keeps a small thumbnail |
| `zoom(region)` | A sharper crop of `[x0, y0, x1, y1]`. The model is told to keep clicking in full-screenshot coordinates |
| `mouse_move`, `left_click`, `right_click`, `middle_click`, `double_click`, `triple_click` | `coordinate` in screenshot pixels |
| `left_click_drag(start_coordinate, coordinate)`, `left_mouse_down`, `left_mouse_up` | |
| `scroll(coordinate, scroll_direction, scroll_amount)` | 1–20 notches (default 3) |
| `type(text)` | Up to 2,000 characters, sent in chunks of 50 |
| `key(text, repeat)`, `hold_key(text, duration)` | Combos like `ctrl+s`, `cmd+shift+t`, `Page_Down` (`parseCombo`, `canonicalKey`) |
| `cursor_position`, `wait(duration ≤ 10 s)` | |
| `display` (on any action) | Switch to that display first; remembered per owner |

### Coordinates

Screenshot coordinates map to OS input coordinates through `toOs`:
- **Windows:** physical pixels (`dipToScreenRect`).
- **macOS:** points.

Points off the screen are refused with a message. After an action, Cloth waits 500 ms (`settleMs`) before the
next screenshot.

## Limits and safety (`LIMITS`)

| Limit | Value |
|---|---|
| Minimum gap between actions | 150 ms |
| Actions per minute | 60 (waits when exceeded) |
| Actions per run | 300, then "tell the user where you got to" |
| One owner at a time | A second chat gets "Another chat is using the computer right now" |

Safety rules:
- **Failsafe:** if the cursor is more than 8 px from where the agent left it, the user moved the mouse. Computer
  use pauses (`MOVED`) and releases everything.
- **Cloth protects itself.** A click on a point covered by a Cloth window is refused (`clothWindowAt`). Typing
  while a Cloth window has focus is refused (`clothFocused`): "click the app you want to type in first".
- **Stop shortcut:** a global shortcut, **Ctrl+Alt+Esc** (Ctrl+Option+Esc on a Mac), or Ctrl+Alt+Shift+X if the
  first can't be registered. It stops the whole run (`onStop` → the chat's stop).
- **Stepping aside:**
  - `begin(display)` minimises Cloth's windows and shows a small always-on-top banner with the shortcut on that
    display.
  - `end()` restores Cloth and removes the banner.
  - `release(owner)` lets go of all held keys and buttons (`releaseAll`). It runs when a run ends, when the chat
    waits for an approval or question (`approvals.onWait`), and at quit.
- **Permissions (macOS):** Screen Recording and Accessibility are checked (`permissions()`). If missing, the model
  is told and Settings can open the right pane (`openPermissionPane`).

## In the transcript

Each call shows as a compact row with the action, the coordinate and a screenshot thumbnail (`ComputerTrace`).
Only the latest 3 screenshots are kept in the history sent to the model (`transformContext`), and in what's saved
(`saveMessages` → `pruneScreenshots`).

## Tests

`computer` (`tests/computer.test.ts`), with a fake host, input and screen (`ComputerDeps`).
