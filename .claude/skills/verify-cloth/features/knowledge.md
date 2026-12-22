# Knowledge

Collections of indexed documents with hybrid search: find passages, or ask a question answered with citations;
plus Memories.

## Sub-features

- `collections` the bundled "Cloth examples" collection is listed.
- `find-passages` a query returns matching chunks.
- `ask-sources` Ask answers with sources.
- `memories` the Memories tab renders.
- `new-collection` New collection opens a dialog and cancels.
- `knowledge-wide` (desktop) at 2560x1440 the page fills the window, lines up with its header and doesn't scroll sideways.

## How to get to it (user POV)

- Sidebar › Knowledge (phones: More › Knowledge).

## Driving it with journeys.mjs

Preconditions:

- The bundled examples collection (seeded on every fresh instance); mock LLM for Ask.

- **Find.** Fill `Search all collections` with `ETag If-None-Match`, Enter; results mention ETag.
- **Ask.** Tap `Ask with sources` (phones: `Ask`); the box becomes `Ask Cloth examples a question`; fill `How do ETags work?`, Enter; an answer with a source appears. Switch back with `Find passages` / `Find`.
- **Memories.** Tap `Memories` in the page's tabs; content renders; back to `Collections`.
- **New collection.** Tap `New collection`; a dialog opens; close it.

## Gotchas

- Phones shorten the mode buttons to `Find` / `Ask`.
- The search box's name changes in Ask mode.
