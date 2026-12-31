# Remote and mobile (phone app)

The Cloth Android app drives the desktop over the home network or Tailscale.
- It's the **same React renderer**, built with Capacitor.
- In place of Electron IPC, its `window.cloth` bridge sends every call over an **end-to-end encrypted
  WebSocket** to the desktop.
- The desktop runs everything; the phone is a remote screen.

## Code map

| File | Role |
|---|---|
| `src/shared/remote.ts` | The protocol: pairing payload, frames, `SecureChannel`, `sessionKey` (HKDF), base64url, `remoteAllowed` |
| `src/shared/remote-client.ts` | `RemoteClient`: connect (trying several host addresses), handshake, calls, events, ping and pong, reconnect |
| `src/main/remote/server.ts` | `RemoteHost`: WebSocket server, pairing, devices, dispatch, event broadcast, keep-awake, folder browsing and images for the phone |
| `src/main/remote/cipher.ts` | `nodeSessionCipher`: the desktop side of the session key |
| `src/renderer/src/mobile/*` | Phone entry: `install.ts` (installs the bridge first), `bridge.ts` (`window.cloth` over `RemoteClient`, pairing storage, desktop-only replacements), `compat.ts` (gaps between versions), `Connect.tsx` (scan or paste a pairing code), `Hosts.tsx`, `Shell.tsx` (phone layout), `Inbox.tsx`, `Changes.tsx`, `Models.tsx`, `MoreSheet.tsx`, `native.ts` (Capacitor plugins) |
| `capacitor.config.ts`, `vite.mobile.config.ts`, `mobile/`, `scripts/mobile-apk.mjs` | Android project and build (`npm run mobile:apk`) |
| `src/renderer/src/pages/settings/Phone.tsx` | Settings › Phone: enable, port, pair (QR), devices, keep-awake |

## Settings

| Setting | Default | Meaning |
|---|---|---|
| `remoteEnabled` | off | Run the phone server |
| `remotePort` | 7812 | Its port |
| `remoteKeepAwake` | on | Keep the PC from sleeping while a phone is connected (`powerSaveBlocker`) |

The server listens on `<port>`, path `/remote`, with a maximum frame size of 64 MB. The address depends on what is paired
(`listenOn`):
- `0.0.0.0` when `remoteEnabled` is on;
- `127.0.0.1` when it's off but a [VS Code](../vscode/README.md) editor is paired, or settings wait to be copied there;
- `127.0.0.1` on a free port, for one fixed key and nothing else, inside VS Code's own engine;
- otherwise it doesn't run.

## Pairing

1. Settings › Phone › **Pair** calls `pair()`:
   - turns the server on if needed;
   - makes a **32-byte device key** and a pending device `dev_…`, stored with its key **encrypted**
     (`safeStorage`);
   - only one pairing code is live at a time, and it expires (`PAIRING_TTL`).
2. The QR code carries `cloth://pair?d=<base64url JSON>`: `{v, id, k: key, port, h: [addresses: LAN, Tailscale…],
   n: desktop name}` (`encodePairing`). `hostAddresses()` lists usable interface addresses, best first.
3. The phone scans it (ML Kit barcode scanning) or the code is pasted. It's stored in Capacitor Preferences
   (`cloth.pairing`).
4. The first successful connection completes the device: name, platform, last seen. Devices can be renamed or
   revoked (`revoke` deletes the key). `cancelPairing` drops a pending one.

### Editors

`remote.connectEditor()` pairs a device of kind `editor` for the [VS Code extension](../vscode/README.md):
- it doesn't turn phone access on, and its code names only `127.0.0.1`;
- its key is refused from any other address, even while phone access is on;
- it doesn't keep the computer awake;
- removing the last one closes the port, unless phone access is on.

Editors are listed under Settings › Code, not under Phone.

### Copying settings

`remote.copyToEditor(withKeys)` pairs a device of kind `copy`, on this computer only, like an editor. Its key works for
one call, `take-settings`, which returns the [settings copy](../vscode/README.md#copying-settings-from-the-app):
- the device is removed before the reply is sent, so a second call or connection is refused, and any other call closes
  the connection;
- it gets no events, and connecting doesn't extend its ten minutes;
- phones and editors can't make the call, or `remote.copyToEditor` (`remoteAllowed`).

## The protocol

Transport is a plain WebSocket, so privacy and integrity come from the protocol itself.

```mermaid
sequenceDiagram
  participant P as Phone
  participant D as Desktop
  P->>D: connect ws://host:7812/remote?id=<deviceId>
  D-->>P: {t: challenge, s: 16 random bytes, v}
  P->>D: {t: hello, c: client nonce}
  Note over P,D: both derive the session key = HKDF(device key, challenge + nonce)
  P->>D: encrypted {t: auth, name, platform, appVersion}
  D-->>P: encrypted {t: ready, desktop, version, platform, deviceId}
  P->>D: encrypted {t: call, id, path, args}
  D-->>P: encrypted {t: result, id, ok, value | error}
  D-->>P: encrypted {t: event, channel, payload}
  P->>D: encrypted {t: ping} / D-->>P: {t: pong}
```

- **Fresh key per connection:** HKDF over the device key, the server's challenge and the client's nonce.
- **Every frame** is AES-256-GCM, with a **per-direction counter** as the IV (`CLIENT_DIR` / `SERVER_DIR`). A
  frame can't be read, forged, replayed or reordered.
- Frames are handled strictly in order. The first must be `hello`; anything else closes the socket.
- It uses Web Crypto only, so the same code runs in Electron's main process and in the phone's WebView.

### Calls

The server runs `call` frames through **the same `dispatch` as the desktop window's IPC** (including usage
attribution). So the phone has the whole `ClothApi`, except what `remoteAllowed` refuses:
- the desktop-only `app.*` file dialogs and shell actions;
- image and swatch saving;
- `panel.open` / `panel.reveal`;
- most `remote.*` calls (only `listDir`, `roots`, `imageData` and `status` are allowed).

### Events

`ctx.emit` also calls `remote.broadcast(channel, payload)`, so the phone sees chats streaming, approvals and
everything else live.

### Phone replacements

- `remote.roots` / `listDir`: a folder browser instead of the system picker (`mobileHooks.pickPaths`).
- `remote.imageData`: generated images as base64 (`cloth-image://` doesn't work on the phone).

### Liveness

- The client pings every 15 s and drops the connection after 10 s without a pong.
- Each address is given 6 s, and the last working one (`cloth.lastHost`) is tried first.
- After a reconnect, `generation` is bumped so screens reload, and calls that failed while offline trigger a
  reload.

## The phone app

`mobile/main.tsx`:
- installs the bridge, then renders `Connect` until paired, then `Shell`, the phone layout of the same pages;
- **phone layout:** `isMobile` switches components to sheets, a single side-panel tab, bigger targets, and so on;
- **Capacitor plugins:** App, Browser, Device, Filesystem, Keyboard, Preferences, Share, StatusBar, ML Kit barcode
  scanning;
- system bars follow the light or dark theme.

### Tabs and Back

- The tabs are **Inbox**, Chats, Boards and More. From 700 px wide (an unfolded Fold) a rail replaces them, with the
  Inbox first and then every page.
- The More sheet holds the rest of `PAGE_NAV` (Automations, Models, Library, Extensions, Settings) and the paired
  computers.
- The app opens on the Inbox the first time, then on the tab used last (`cloth.phone.tab`).
- Android Back closes the top sheet or open item, then goes to the Inbox, then leaves the app.

### Inbox

- **Approvals** show every risk (`approval.risks`) above the buttons. A desktop that only sends the single `risk`
  text shows that one. Allow and Deny work in one tap; See details has the full command or the diff, a reason to send
  with a denial, and the choice to stop asking. If Cloth found a safe part, it can be run on its own.
- **Questions** show their choices as buttons, a box for another answer, and Skip.
- Answers use `chat.resolveApproval` and `chat.answerQuestion`, as the desktop does. An item answered anywhere else
  leaves the list by its `approval-done` or `question-done` event; if the tap was already on its way, the phone says
  it was already answered. For 450 ms after an item leaves, taps are ignored, so the next one can't be answered by
  mistake. The buttons are off while the phone is not connected.
- Below: board tickets that need you, automations that were missed (Run now or Skip), are running, ran today or
  failed earlier, and the chat open on the desktop.

### Changes and models

- `PhoneChangedFiles` shows the files a reply changed, a review sheet with each diff, and Undo all, which asks first
  and undoes the newest edit first.
- Models has one header row and three tabs: On your Mac (or PC), All and Test. The first is a phone screen: loaded
  models with Unload and Options, then the others with Load, then the ones chats can't use, folded away. Load uses
  the options saved for that model. Server, log and advanced opens the desktop page. All and Test are the desktop
  pages; Test switches between Compare models and Test sets.

### Different versions

The phone and the desktop can be on different versions. `compat.ts` fills settings and lists that an older desktop
doesn't send, and a call it doesn't have says to update Cloth there.

## Development

- `CLOTH_PAIR_FILE` makes a dev desktop write a pairing link at startup.
- `npm run mobile:dev` serves the phone UI in a browser.
- `npm run mobile:apk` / `mobile:release` build the APK. The release workflow attaches the APK to GitHub
  releases.

## Tests

`phone` (`tests/phone.test.ts`): risks, answered items, run groups, changed files, model groups, version gaps.
`remote` (`tests/remote.test.ts`): pairing, handshake, encryption, replay and tamper rejection, the allowlist.
