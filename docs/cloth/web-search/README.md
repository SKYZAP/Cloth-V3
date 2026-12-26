# Web search and network trust

How agents search and read the web with the `web_search` and `web_fetch` tools, the two bundled search engines
(Obscura and SearXNG), and how Cloth handles HTTPS behind antivirus or company proxies that inspect traffic.

## Code map

| File | Role |
|---|---|
| `src/main/web/web.ts` | `WebService`: `search`, `fetchPage`, status, the private-host guard |
| `src/main/web/obscura.ts` | Obscura: a headless browser run as a CLI per request. Searches by scraping DuckDuckGo's HTML results; renders pages that need JavaScript |
| `src/main/web/searxng.ts` | The SearXNG sidecar (standalone CPython + SearXNG), started lazily on `127.0.0.1`, plus a client for external instances |
| `src/main/web/trust.ts` | Network certificates: apply app-wide and to child processes, inspect a certificate, detect TLS inspection, save one from the system store |
| `src/main/web/transport.ts` | The list of trusted certificates (Node's roots + `NODE_EXTRA_CA_CERTS` + the system store), the CA bundle file, `fetchWithWebCa` |
| `src/main/web/process.ts` | `run` with timeout and abort, `killTree` |
| `scripts/stage-obscura.mjs`, `stage-searxng.mjs` | Build-time staging of the sidecars into `sidecars/` |
| `src/renderer/src/pages/settings/Web.tsx` | Settings › Web and network |

## When a chat can use it

`webEnabled` is on for new chats, so the model can load the web tools when a task needs them. It is off in private
chats, in chats made before with it off, and when the user turned it off in the chat's setup or has the **Web** pack
off (`settings.toolPacks`).

## Settings

| Setting | Default | Meaning |
|---|---|---|
| `webEngine` | `obscura` | `obscura` or `searxng` |
| `searxngUrl` | `''` | An external SearXNG; empty = the bundled sidecar |
| `obscuraPath` | `''` | Override the Obscura binary |
| `webResults` | 6 | Results per search (1–20) |
| `webAllowPrivate` | false | Allow fetching localhost and private network addresses |
| `webCaCertPath` | `''` | Extra CA certificate (Settings › Web and network) |

Changing the engine, the SearXNG URL, the Obscura path or the certificate restarts the web stack (`services.ts`).

## Searching

`search(query, {k, engine})`:

### Obscura (default)

- Runs Obscura's `fetch` CLI against DuckDuckGo's HTML endpoint for each query. There's no long-running browser
  server.
- `parseDuckDuckGo` extracts title, URL and snippet.

### SearXNG

- Uses the external URL, or `searxng.ensure(caCertPath)`, which starts the bundled sidecar on first use.
  - The sidecar is a standalone Python + SearXNG, bound to `127.0.0.1` on a free port, with its own settings.
  - It's restarted when the certificate changes.
  - `warm()` starts it at app start when SearXNG is the engine.
  - The sidecar is "not bundled" in dev builds that haven't run `npm run sidecars`.
- `searxngSearch` calls `/search?format=json`. `rerankByOverlap` re-orders results by overlap with the query
  terms.

Results are `{title, url, snippet}`. The tool numbers them for `[n]` citations.

## Fetching a page

`fetchPage(url)`:
1. Only `http(s)` URLs are allowed.
2. **Private hosts are refused** unless `webAllowPrivate` is on (`isPrivateHost`): localhost, `.local`, `::1`,
   10/8, 127/8, 169.254/16, 172.16–31, 192.168/16, 0.0.0.0, and IPv6 `fc`/`fd`/`fe80`. This stops a
   prompt-injected page from making the agent probe the user's network.
3. With Obscura as the engine (and installed), it fetches through Obscura: JavaScript rendering, stealth, and
   Markdown output.
4. Otherwise it uses plain HTTP + Readability + turndown (`rag/extract.ts › fetchUrl`), with the CA certificate.
5. The page is truncated to **24,000 characters**.

Obscura also renders pages for the knowledge base's crawler when they need JavaScript; see
[knowledge](../knowledge/README.md).

## Network trust

Antivirus (Norton, Kaspersky…) and company proxies inspect HTTPS by re-signing it with their own root certificate.
Node ships its own root list, so without help every HTTPS call fails with `UNABLE_TO_VERIFY_LEAF_SIGNATURE`.

### What Cloth trusts (`transport.ts › trustedCertificates`)

Node's roots, plus certificates in `NODE_EXTRA_CA_CERTS`, plus the **operating system's store** (Windows store or
macOS Keychain, through `getCACertificates('system')`), read once at startup.

### Settings › Web and network (`trust.ts › applyNetworkCertificate(path, dataDir)`)

Applied at startup and whenever the setting changes.
1. Restore the four environment variables to their startup values: `NODE_EXTRA_CA_CERTS`, `SSL_CERT_FILE`,
   `REQUESTS_CA_BUNDLE`, `CURL_CA_BUNDLE`.
2. With a certificate set:
   - `setDefaultCACertificates([...base, ...its PEM blocks])`, so every HTTPS call the app makes trusts it:
     providers, search, MCP, updates, the skills registry.
   - Write a combined bundle to `<data>/web-certificates/` (`webCaBundlePath`) and point all four variables at
     it, so **programs Cloth starts** trust it too: the shell tool, terminals, MCP servers, SearXNG, npm, pip,
     curl.
3. Without one, the base list.
4. An unusable file returns an error message, logged to `network`, and the computer's own certificates still
   apply.

### Network check

`checkNetwork(hosts)` connects to `api.openai.com`, `api.anthropic.com` and `github.com` (`probeHost`). For each
it reports:
- `direct`: the site's own certificate;
- `inspected`: re-signed by something trusted;
- `untrusted`: re-signed by something not trusted yet;
- `error`.

Overall it reports `offline`, `untrusted`, `inspected` or `direct`, and the issuer.
- When untrusted, `systemCandidate(issuer)` looks in the system store for a certificate with that name.
- The person can save it with `saveSystemCertificate(fingerprint)`, which writes a PEM into the data folder and
  sets the path.
- `certificateInfo(path)` shows subject, issuer, expiry, count and whether it's a CA before it's used.

### Errors

`isCertificateError` and `providers.certificateHint` turn certificate failures into "set the certificate in
Settings › Web and network" hints.

`fetchWithWebCa(url, init, caCertPath)` is the undici-based fetch that the skills registry and others use when
they need the extra certificate on a specific request.

## Tools

| Tool | When | Returns |
|---|---|---|
| `web_search(query, k?)` | chat `webEnabled` | Numbered results. Logged as usage `tools` |
| `web_fetch(url)` | chat `webEnabled` | `# title` + Markdown + `via` |

Cloth's MCP server also exposes `web_search` ([mcp](../mcp/README.md)).

## Tests

`web-ca`, `network-trust` and `sidecars` (all `tests/<name>.test.ts`).
