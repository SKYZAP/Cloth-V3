# Phone app and pairing

The Android app (and the same UI in a browser) pairs with the desktop through a one-time code and then drives it
live over an encrypted WebSocket; its layout adapts to the screen.

## Sub-features

- `pair` pasting a fresh code on the Connect screen opens the phone shell; an expired code is refused with a clear message.
- `live-sync` chats made on the desktop appear on the phone and vice versa.
- `layouts` every journey passes at 344 (Fold 5 cover), 360 (Galaxy S24), 411 (Galaxy A), 412 (phone web), 426 (Pixel 10 Pro) and 690 px (Fold 5 inner).

## How to get to it (user POV)

- Desktop: Settings › Phone › Pair a phone (QR). Phone: Connect › Paste code instead (or Scan pairing code) › Connect.

## Driving it with journeys.mjs

Preconditions:

- `up`, then `mobile-up` or `android-up …` (they pair automatically with a fresh code).

- **Pair.** `control-cloth.mjs pair <target>`: fills `Paste the pairing code (cloth://pair?d=…)`, taps `Connect`; the Connect screen goes away. "Your PC refused this code — it may have expired" means the code was stale.
- **Live sync.** After the desktop `chat` journey, the phone's Chat list shows the same chat titles.
- **Layouts.** Run `journeys.mjs` per target/size; compare the `*-layout` rows.

## Gotchas

- Emulators reach the Mac at 10.0.2.2; the pairing link's host list is rewritten to try it first.
- `wm size`/`wm density` simulate other phones on one emulator (`down` resets them); a real device run is still worth doing for touch feel and the keyboard.
- Debug APKs only: release builds don't expose the WebView over CDP.
- A phone still holding a pairing from an earlier test instance shows "This phone is not paired with this PC" with the
  paste box; `pair` fills it, closes the keyboard and taps Connect (retrying once: on Android the first tap with the
  keyboard up only closes it).
