---
name: verify-cloth
description: Drive the real Cloth app (Electron desktop window, the phone web UI, and the Android app on emulators) the way a user does and capture evidence. Use to prove a Cloth UI change works, to run the per-page feature journeys on desktop / phone / Fold / other Android screens, or when you need a scripted, isolated Cloth instance to poke at.
---

# Verify Cloth

Cloth is an Electron desktop app (`src/renderer`, pages in `src/renderer/src/pages`) plus an Android app that is the
same renderer in a Capacitor WebView, talking to the desktop over an encrypted WebSocket (`docs/cloth/remote-and-mobile`).
Everything here drives those surfaces through the Chrome DevTools Protocol (CDP) with real pointer/touch input.

Helpers (all executable, no dependencies beyond Node 22 and the repo's `node_modules`):

| Script | What it does |
|---|---|
| `scripts/verify.mjs` | `npm run verify`: build, launch, doctor, journeys, tear down, in one go |
| `scripts/control-cloth.mjs` | launch / doctor / pair / drive / tear down |
| `scripts/journeys.mjs` | runs the feature map's journeys on one target and writes results + evidence |
| `scripts/cdp.mjs` | the CDP driver both use (locate by role + accessible name, tap, type, screenshot, ARIA outline) |

Read [`features/README.md`](features/README.md) before driving a feature; each feature file is the recipe.

## One command

```bash
npm run verify                              # build, up, doctor, every default journey on desktop, down
npm run verify -- --only chat,skills        # adds onboarding (and models, for chat/knowledge/dashboard) first
npm run verify -- --no-build --label mine   # reuse out/, write evidence under evidence/mine
```

It exits non-zero when doctor or any check fails and prints the `results.md` path. Works on macOS, Windows and
Linux (CI runs it nightly under `xvfb-run`). The steps below are what it does, for driving by hand.

## Launch

```bash
npm run build                                                    # once per code change (out/ is what runs)
node .claude/skills/verify-cloth/scripts/control-cloth.mjs up    # isolated desktop instance + mock LLM
```

- `up` creates `.cloth-dev/verify/<run>/` with a throwaway `CLOTH_HOME` (`home/`), so the user's own Cloth
  (`~/.cloth`, userData, port 7811) is never touched. Seeded settings: MCP on **7911**, phone server on **7912**,
  swatches on 7941. It refuses to start if any of its ports is taken.
- It starts `scripts/mock-llm.mjs` on **5155** (OpenAI-compatible `mock-chat` + `mock-embed`) and Electron with
  `--remote-debugging-port=9333` plus `--disable-renderer-backgrounding --disable-backgrounding-occluded-windows`.
  Without those switches macOS reports a window behind others as hidden, Chromium pauses animation frames, and
  dialogs stay at opacity 0 while blocking clicks.
- Ready = the window's sidebar shows Dashboard, `window.cloth` answers, and settings report port 7911.
- Fresh instances open **first-run setup** (no provider yet). The `onboarding` journey drives it; the `models`
  journey adds the mock LLM through the UI (Models › Add provider), which the chat journeys need.

Phone web UI (the Android bundle in a browser, paired to the desktop):

```bash
node .claude/skills/verify-cloth/scripts/control-cloth.mjs mobile-up      # vite :5290 + headless Chrome CDP :9334, pastes a fresh pairing code
```

Android app on an emulator (debug APK exposes its WebView over CDP):

```bash
JAVA_HOME=$(/usr/libexec/java_home -v 21) npm run mobile:apk   # Android Studio's bundled JBR (Java 25) breaks this Gradle: "Unsupported class file major version 69"
node .claude/skills/verify-cloth/scripts/control-cloth.mjs android-up Samsung_Fold_5 --density 420                       # Fold 5 inner screen (~690 CSS px)
node .claude/skills/verify-cloth/scripts/control-cloth.mjs android-up Samsung_Fold_5 --size 904x2316 --density 420       # Fold 5 cover screen (~344 px)
node .claude/skills/verify-cloth/scripts/control-cloth.mjs android-up Pixel_10_Pro                                       # Pixel 10 Pro (426 px)
node .claude/skills/verify-cloth/scripts/control-cloth.mjs android-up Pixel_10_Pro --size 1080x2340 --density 480        # Galaxy S24 class (360 px)
node .claude/skills/verify-cloth/scripts/control-cloth.mjs android-up Pixel_10_Pro --size 1080x2340 --density 420        # Galaxy A-series class (411 px)
```

`android-up` boots the AVD if needed (`-no-snapshot-save`), applies `wm size`/`wm density` (other phones simulated on
one emulator; `down` resets them), installs `mobile/android/app/build/outputs/apk/debug/app-debug.apk`, relaunches
`dev.cloth.mobile`, forwards `webview_devtools_remote_<pid>` to CDP port 9340, and pairs it with a fresh code
whose host list starts with `10.0.2.2` (the emulator's alias for this Mac). Re-pair a target any time with
`control-cloth.mjs pair <target>`.

## Doctor

```bash
node .claude/skills/verify-cloth/scripts/control-cloth.mjs doctor
```

Read-only. Every line must say OK: run state, electron + mock alive, mock answers, CDP port owned by our electron,
**window renders as visible** (if not, animations are frozen — `down` + `up`), isolated settings (ports 7911/7912),
app version, and for each phone target the vite/Chrome/emulator process and its CDP port. Run it first whenever
anything looks off. Never drive an instance `doctor` doesn't vouch for.

## Drive

Targets: `desktop`, `web-mobile`, `android:<serial>` (e.g. `android:emulator-5554`).

Run every journey on a target, or a subset by feature id:

```bash
node .claude/skills/verify-cloth/scripts/journeys.mjs --target desktop
node .claude/skills/verify-cloth/scripts/journeys.mjs --target web-mobile --label phone-web-412          # --viewport 412x915@2.625 default
node .claude/skills/verify-cloth/scripts/journeys.mjs --target android:emulator-5554 --label fold5-cover
node .claude/skills/verify-cloth/scripts/journeys.mjs --target desktop --only chat,skills
VERIFY_DEBUG=1 node .claude/skills/verify-cloth/scripts/journeys.mjs ...   # logs every tap and what was under it
```

One-off actions (role + accessible name, the same locator the journeys use):

```bash
node .claude/skills/verify-cloth/scripts/control-cloth.mjs nav desktop Skills
node .claude/skills/verify-cloth/scripts/control-cloth.mjs click desktop button "New chat"
node .claude/skills/verify-cloth/scripts/control-cloth.mjs fill desktop textbox "Ask anything" "What is HTTP caching?"
node .claude/skills/verify-cloth/scripts/control-cloth.mjs aria web-mobile            # ARIA-ish outline of what's on screen
node .claude/skills/verify-cloth/scripts/control-cloth.mjs shot android:emulator-5554 /tmp/x.png
node .claude/skills/verify-cloth/scripts/control-cloth.mjs eval desktop "window.cloth.invoke('settings.get', []).then((r) => r.value.defaultModel)"
```

Driving rules the scripts already follow — keep them when you extend:

- Find things by role + accessible name (`aria-label`, `<label>`, text, placeholder), never by coordinates or CSS
  class. A located element that is off-screen or covered (by a sheet, toast or backdrop) does not count; `click`
  waits for it to stop moving and be uncovered.
- Phones use touch (`Input.dispatchTouchEvent`); desktop uses the mouse.
- `window.cloth.invoke(path, args)` → `{ ok, value | error }` is the app's own API. Use it only to *read* a side
  effect (setting saved, chat stored) or to fetch a pairing code — never to perform the step being proven.
- Desktop pages: sidebar `nav[aria-label=Pages]`. Phone < ~700 px wide: bottom tab bar (Chat, Boards, Inbox,
  Swatches, More) and a More sheet for the rest; inside a chat or a settings page the tab bar slides away and
  **Back** returns. Sheets close with their `Close` button.

## Evidence

Everything lands in `.cloth-dev/verify/<run>/evidence/<label>/` (git-ignored) and survives `down`:

- `results.md` / `results.json` — one row per check: feature, check, PASS/FAIL/WARN/SKIP, detail (WARN = passed
  but new console errors). Viewport and user agent in the header / `env`.
- `<feature>-<step>.png` — the action's resulting state; `<feature>-<check>-FAIL.png` on failure.
- `<feature>.aria.txt` — accessible outline of the page at the end of the feature.
- `<feature>-layout` rows — horizontal overflow, touch targets under 24 px (phones), buttons with no accessible name.

Proof standards: exercise the user path (tap / type / Enter), capture the action and the resulting state, check
side effects through a second read (e.g. `settings.get` after a switch, `chat.list` after sending). The only
mock is the LLM (`mock-llm.mjs`), behind the provider boundary Cloth already has. A full run replaces its label's
folder; `--only` adds to it.

## Cleanup

```bash
node .claude/skills/verify-cloth/scripts/control-cloth.mjs down             # KEEP_EMULATORS=1 to leave emulators running
```

Kills only the pids `up` / `mobile-up` / `android-up` recorded (process groups: electron, mock LLM, vite, headless
Chrome, emulators it booted), removes its adb forwards and resets `wm size`/`wm density`. It never kills by name.
Evidence and the run's `home/` stay; delete old `.cloth-dev/verify/<run>/` folders by hand when no longer needed.
The debug APK stays installed on the emulators (`adb uninstall dev.cloth.mobile` to remove it).

## Gotchas

- `npm run build` first: the window runs `out/`, not `src/`. The phone web UI runs from source (vite); the APK
  from its last `npm run mobile:apk`.
- Pairing codes are one-time and expire; `mobile-up`, `android-up` and `pair` ask the desktop for a fresh one
  (`remote.pair`, what Settings › Phone › Pair a phone shows). Only one code is live at a time.
- The mock LLM names chats oddly ("You said: “Conversation…”) because AI titles come from it.
- Phone typing: the soft keyboard resizes the page on focus and can drop text sent too early; `fill()` waits,
  checks the value and retries. An open keyboard hides the tab bar — `settle()` blurs the field first.
- A sheet that is closing still has its Close button for ~300 ms; tapping it again lands on whatever is underneath
  (this once archived a chat during harness development). `settle()` waits for each sheet to leave the DOM.
- The Models library lists llama.cpp catalog models with **Download now**; never press it in a journey (multi-GB).
- Extensions › MCP registry search and Web search reach the internet; they are left out of the default journeys.
