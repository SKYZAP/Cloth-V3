# Swatches

Generated UI swatches and design systems, shareable on the local network.

## Sub-features

- `tabs` Swatches and Design systems tabs switch.
- `examples` See examples shows samples.
- `open-chat` "Ask a chat to make one" opens Chat.
- `model-3d` 3D swatches accept workspace `.glb` files via `publish_swatch({ format: "3d", file })` and display lighting preset, animation clip (when present), and polycount/dimension HUD controls.

## How to get to it (user POV)

- Sidebar › Swatches (phones: Swatches tab).

## Driving it with journeys.mjs

Preconditions:

- Any instance (empty state on fresh ones).

- **Tabs.** Tap `Design systems`, then `Swatches`, in main.
- **Examples.** Tap `See examples`; samples show; close.
- **Ask a chat.** Tap `Ask a chat to make one`; the composer `Ask anything` appears.

## Gotchas

- The gallery adds columns as the window widens, up to 6 swatches or 5 design systems in a row.
- "Share swatches on your network" opens a port (7941 in verification); the journeys leave it off.
