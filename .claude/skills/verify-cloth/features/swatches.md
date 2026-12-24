# Swatches

Generated UI swatches and design systems, shareable on the local network.

## Sub-features

- `about` the page says what swatches are and who can open them, and shows three examples.
- `example` "Make one like this" opens a chat with the request written, not sent.
- `design` Design offers three starts and draws finished looks as real pages.
- `use-look` "Use this look" opens the guided steps.
- `model-3d` 3D swatches accept workspace `.glb` files via `publish_swatch({ format: "3d", file })` and display lighting preset, animation clip (when present), and polycount/dimension HUD controls.

## How to get to it (user POV)

- Library › Swatches, and Library › Design.

## Driving it with journeys.mjs

Preconditions:

- Any instance (empty state on fresh ones).

- **Example.** Tap `Make one like this: Weekly report`; the message box holds the request.
- **Design.** Library › Design; three `.dss` pages under Finished looks. `Use this look`; `Step 1 of 5`; `Cancel`.

## Gotchas

- Swatches show as a list; `Pictures` shows covers, up to 6 in a row. Design systems go up to 5 in a row.
- "Share on my network" opens a port (7941 in verification); the journeys leave it off.
