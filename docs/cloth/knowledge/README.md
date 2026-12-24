# Knowledge base (RAG)

Local document collections that agents search with `rag_search`, also searchable from the Knowledge page.
Documents are extracted, chunked and indexed for keyword search (SQLite FTS5 / BM25) and, when the collection has
an embedding model, vector search. The two are fused with reciprocal rank fusion.

## Code map

| File | Role |
|---|---|
| `src/main/rag/rag.ts` | `RagService`: collections, documents, the indexing queue, embedding, search (keyword, vector, hybrid, agentic), `ask`, snapshots |
| `src/main/rag/chunker.ts` | A chunker that understands Markdown |
| `src/main/rag/extract.ts` | File and URL extraction: PDF (`unpdf`), DOCX (`mammoth`), HTML (`@mozilla/readability` + `linkedom` → `turndown`), code and text; crawling; rendering pages that need JavaScript |
| `src/main/rag/examples.ts` | Seeds the "Cloth examples" collection from bundled docs |
| `src/main/agent/hub.ts` | `rag_index` (the agent adds files to a collection) |
| `src/main/rag/freshness.ts` | Which files changed, went missing or were added since the last update, and `updateChanged` |
| `src/main/rag/meaning.ts`, `src/shared/meaning-search.ts` | Turning on search by meaning, and what to offer |
| `src/main/agent/memory-store.ts` | `MemoryStore`: the saved memories |
| `src/renderer/src/pages/Knowledge.tsx`, `pages/knowledge/*` | Knowledge page: ask bar, answer with sources, the meaning offer, the collections table, a collection's page |
| `src/renderer/src/pages/Memories.tsx`, `pages/memories/*` | Memories page: what Cloth remembers for every chat, a project, a folder or an agent |
| `src/renderer/src/components/LibraryHeader.tsx` | The header all six Library pages share: tabs Agents, Skills, Knowledge, Memories, Swatches and Design, and the page's buttons |

## Storage (SQLite)

| Table | Key columns |
|---|---|
| `collections` | `embedding` (ModelRef JSON or null), `embedding_dim` |
| `documents` | `source_type` (`file`, `url`, `text`), `source` (unique per collection), `status` (`indexing`, `ready`, `error`), `hash` (SHA-1 of the text), `chunk_count`, `bytes`, `embedded` |
| `chunks` | `ord`, `heading_path`, `text`, `embedding` BLOB (Float32) |
| `chunks_fts` | FTS5 over (title, heading_path, text), `porter unicode61 remove_diacritics 2`, rowid = `chunks.rid` |

Deleting a collection or document cascades to its chunks; the FTS rows are deleted alongside. Vectors are cached
in memory per collection (`vectorCache`) for search.

## Indexing

All indexing work runs **one job at a time** through `enqueue`, and progress goes out on the `ingest` event.

### Sources

| Call | Source |
|---|---|
| `ingestPaths(collection, paths)` | `expandPaths` walks folders (at most 5,000 files) and keeps indexable files (`isIndexable`: code, text, rich formats, plus README, LICENSE, Dockerfile, Makefile) |
| `ingestUrl({url, crawl, maxPages, render})` | One page, or a crawl of up to `maxPages` (default 25, max 1,000) pages **under the start URL's path**, breadth first |
| `ingestText(collection, title, text)` | Pasted text |
| `syncSource(collection, prefix)` | Re-index everything under a folder or URL prefix; drop documents whose files are gone |
| `reindexDocument(id)` | One document again |

### Extracting

`extractFile` / `fetchUrl` → `Extracted {title, text, code?, html?}`:
- **HTML:** Readability picks the main content, and `turndown` converts it to Markdown, keeping headings for the
  chunker.
- **Pages that need JavaScript:** `needsRendering(page)` detects them (little text, app-shell markers). With
  render mode `auto` they're re-fetched through **Obscura**, the bundled headless renderer (see
  [web-search](../web-search/README.md)). `always` and `never` force the choice. Once a crawl needs rendering, it
  keeps rendering (`sticky`).
- Fetches use the network CA certificate from Settings.

### `index(collection, type, source, load)`

1. Upsert the document as `indexing`.
2. Extract and hash the text. **If the hash and status are unchanged and it's embedded (or the collection has no
   embedding model), it's done.** Re-indexing unchanged content is free.
3. `chunkText(text, {size: chunkSize (1,600 chars), overlap: chunkOverlap (200), code})`:
   - follow the document's own structure: Markdown headings form a tree, and every chunk carries its **heading
     path** (`Guide › Setup › Windows`); web pages are converted to Markdown first, so their headings count too;
   - a section that fits in `size` is one chunk, sub-sections and all (their headings stay in the text);
   - small neighbouring sections share a chunk, whose path names them all (`Guide › Install / Usage`);
   - only a section too big for one chunk is split: its sub-sections first, then its text by paragraphs, with an
     overlap measured in paragraphs;
   - fenced code blocks, lists and tables stay whole where they fit, and a table split across chunks repeats its
     header row;
   - a heading with nothing of its own but one sub-section (often the title) is skipped;
   - code files skip heading detection.
4. With an embedding model, embed each chunk as `embedText(headingPath, text)`. An embedding error keeps the
   chunks (keyword search still works) and records the error.
5. Replace the document's chunks and FTS rows, and set `status: ready` and the counts.
6. Errors set `status: error` with a readable message, for example "No readable text on this page — it is
   probably rendered by JavaScript…".

### `embedMissing(collection)`

Embeds the chunks that have no vector, in batches of 64. Used after setting or changing a collection's embedding
model.

## Search

`search({query, collectionIds?, mode = 'hybrid', k = 8 (max 50), model?, rerank?})`:

| Mode | How |
|---|---|
| `keyword` | `keywordSearch`: query terms (letters and digits, minus stopwords and 1-character terms) OR-ed in an FTS5 `MATCH`, ranked by `bm25(chunks_fts, 3.0, 2.0, 1.0)`, so a title match weighs 3×, the heading path 2× and the text 1×. Top 60 |
| `vector` | Embed the query once per embedding model, cosine similarity over each collection's cached vectors, top 60 |
| `hybrid` | Both, fused into a pool of 20, **reranked**, then the top `k` (`rerank: false` skips the rerank) |
| `agentic` | A model plans 2–4 extra queries; each runs hybrid; fuse; **reflection**: the model judges whether the top snippets cover the question and may add up to 2 follow-up queries; fuse again; **rerank** and drop what's rated irrelevant; return the top `k`. Falls back to hybrid with no model |

### Fusion

`fuse(lists, k)` uses reciprocal rank fusion: each chunk scores `Σ 1/(60 + rank)` over every ranked list
(`RRF_K = 60`). At most **3 chunks per document** are kept (`MAX_PER_DOC`), so one long document can't fill the
results.

### Reranking

`rerank(query, candidates, model, notes, dropIrrelevant)`, used by `hybrid` and `agentic`:
- **Local cross-encoder first:** when a runner is running in `reranking` mode (llama-server `--reranking`,
  `RunService.rerankEndpoint`), the candidates go to its `/v1/rerank` (about 20 ms, offline, 5 s timeout) and are
  ordered by `relevance_score`.
- **Otherwise the model** (`input.model`, else the default model) rates each snippet 0–3 with thinking off, and the
  candidates are ordered by rating; score = rating / 3. This is one extra completion per search.
- Rated 0 = irrelevant. Agentic drops those; hybrid drops them too, but if every candidate is rated 0 it keeps the
  fused order (with a note) rather than return nothing.
- With no reranker and no model, or an unreadable reply, the fused order stands and a note says so.

Each `RagHit` carries title, source, heading path, text, score, and its BM25 and vector ranks. `notes` explain any
fallbacks ("No embeddings configured — keyword-only results").

## Ask

`ask(input)` = `search`, then a one-shot completion with the default model: "Answer using ONLY the numbered
passages. Cite every claim as [n]…" (temperature 0.2, at most 1,500 tokens). With no model it returns the passages
and a hint.

On the Knowledge page the answer card lists where it came from: the passages it cites, or all of them when it cites
none (`answerSources`). **Continue in a chat** opens a chat with those collections in scope and the question written.

## Changed files

`checkFreshness(collection)` compares each file's date, then its text, with what was indexed, and looks for new files
in folders that were added (`rag.roots.<id>` in `kv`; folders added before this was kept only report changed and
missing files). Nothing is indexed by the check. The table shows "Up to date" or "N files changed" with **Update**,
which runs `updateChanged`: changed and new files are indexed, and documents whose files are gone are removed. Web
pages are not checked; **Sync** on the collection's page fetches them again.

## Turning on search by meaning

With no embedding model set, the page offers one (`meaningOffer`): a local one that is already there, else the
smallest one Lemonade can download, with its real size, else the Models page. `turnOnMeaning` tries the model first,
then makes it the default, gives it to the collections that had none and embeds them. **Not now** hides the offer on
that device.

## Memories

Chats save memories on their own (`remember`, and lasting rules noticed after a chat) and the user can add them. Each
has a scope: every chat, a project, a folder or an agent. The page puts what Cloth saved in the last 7 days on top
(`savedByCloth`). Every row says where it came from: added by you, the chat (click to open it), or a chat that was
deleted. **Edit** changes the text, scope and tags in place; **Forget** asks first.

## Agents and the knowledge base

- **`rag_search`** is offered when collections are in scope (the chat's `collectionIds`, or all of them). The
  system prompt lists the collections with their document counts and asks for iterative searching and `[n]`
  citations.
  - `formatHitsForModel` numbers the hits for the model.
  - The UI shows sources under the reply. Citation chips in Markdown show a hover card with the passage.
- **`rag_index`** lets the agent add files or folders from its workspace to a collection (`indexKnowledge`, paths
  confined to the workspace).

## Snapshots and examples

- `snapshot(collection)` / `importSnapshot(snap)` export and import a collection with its chunks and vectors.
  Exported apps carry their knowledge this way; see [app-export](../app-export/README.md).
- `ExamplesService.seedIfNeeded()` creates **Cloth examples** from the bundled `resources/examples` once at
  startup.

## Settings

`chunkSize`, `chunkOverlap`, `embeddingModel` (default for new collections), and the web settings used for URLs
(CA certificate, Obscura).

## Tests

`library-knowledge`, `memory-scopes`, `knowledge-sync` and `features` (both `tests/<name>.test.ts`). Retrieval is also checked in the smoke run
(`smoke.ts`).
