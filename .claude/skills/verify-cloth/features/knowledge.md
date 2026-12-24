# Knowledge

Collections of indexed documents with hybrid search: find passages, or ask a question answered with citations;
plus Memories.

## Sub-features

- `collections` the bundled "Cloth examples" collection is listed with a status (Up to date, N files changed).
- `find-passages` a query returns matching chunks.
- `ask-sources` Get an answer shows the answer, a From row of sources and Continue in a chat.
- `memories` a memory can be added, edited and forgotten, and says where it came from.
- `new-collection` New collection opens a dialog and cancels.
- `knowledge-wide` (desktop) at 2560x1440 the page fills the window, lines up with its header and doesn't scroll sideways.

## How to get to it (user POV)

- Library › Knowledge, and Library › Memories.

## Driving it with journeys.mjs

Preconditions:

- The bundled examples collection (seeded on every fresh instance); mock LLM for Ask.

- **Find.** Tap `Find passages` (phones: `Find`), fill `Search all collections` with `ETag If-None-Match`, Enter; results mention ETag.
- **Ask.** Tap `Get an answer` (phones: `Answer`; already picked when a default model is set); the box becomes `Ask Cloth examples a question`; fill `How do ETags work?`, Enter; the answer card shows `From`, the sources and `Continue in a chat`.
- **Memories.** Library › Memories; `Add memory`, fill `What to remember`, `Save memory`; the row says `Added by you`; `Edit`, `Save`; `Forget this memory`, confirm.
- **New collection.** Tap `New collection`; a dialog opens; close it.

## Gotchas

- Phones shorten the mode buttons to `Find` / `Answer`, and have no `Add files or a folder` (the picker opens on the computer).
- The search box's name changes in Ask mode.
