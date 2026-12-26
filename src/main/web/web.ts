import { warned } from '@shared/failures'
import type { WebEngine, WebResult, WebSearchResult, WebStatus } from '@shared/types'
import type { Ctx } from '../core/context'
import type { SettingsService } from '../core/settings'
import { fetchUrl } from '../rag/extract'
import { MANY_SEARCH_ENGINES } from '../core/sent-log'
import { hostOf, isPrivateHost } from './hosts'
import { Obscura } from './obscura'
import { SearxngSidecar, searxngSearch } from './searxng'

export { isPrivateHost } from './hosts'

const MAX_PAGE_CHARS = 24_000

export class WebService {
  readonly searxng: SearxngSidecar
  readonly obscura: Obscura

  constructor(
    private ctx: Ctx,
    private settings: SettingsService
  ) {
    this.searxng = new SearxngSidecar(ctx)
    this.obscura = new Obscura(ctx, () => this.settings.get().obscuraPath, () => this.settings.get().webCaCertPath)
  }

  status(): WebStatus {
    const s = this.settings.get()
    const side = this.searxng.status()
    const obscuraPath = this.obscura.path()
    return {
      engine: s.webEngine,
      searxng: {
        bundled: this.searxng.bundled(),
        external: s.searxngUrl.trim() || null,
        running: side.running,
        starting: side.starting,
        url: s.searxngUrl.trim() || side.url,
        error: side.error,
        version: this.searxng.version()
      },
      obscura: {
        available: !!obscuraPath,
        path: obscuraPath,
        version: obscuraPath ? this.obscura.version() : null,
        error: obscuraPath ? null : s.obscuraPath ? `Not found: ${s.obscuraPath}` : 'Not bundled in this build'
      }
    }
  }

  warm(): void {
    const s = this.settings.get()
    if (s.webEngine === 'searxng' && !s.searxngUrl.trim() && this.searxng.bundled()) void this.searxng.ensure(s.webCaCertPath).catch(warned('starting SearXNG'))
  }

  async search(query: string, opts: { k?: number; engine?: WebEngine; signal?: AbortSignal } = {}): Promise<WebSearchResult> {
    const s = this.settings.get()
    const engine = opts.engine ?? s.webEngine
    const k = Math.max(1, Math.min(opts.k ?? s.webResults, 20))
    const started = Date.now()
    const run = async (): Promise<WebResult[]> => {
      if (engine !== 'searxng') return this.obscura.search(query, k, opts.signal)
      const base = s.searxngUrl.trim() || (await this.searxng.ensure(s.webCaCertPath))
      return searxngSearch(base, query, k, opts.signal, s.searxngUrl.trim() ? s.webCaCertPath : undefined)
    }
    const to = engine === 'searxng' ? s.searxngUrl.trim() || `https://${MANY_SEARCH_ENGINES}` : 'https://duckduckgo.com'
    const results = await this.sending(to, 'Search words', 'Web search', query.length, run, opts.signal)
    return { engine, query, results, tookMs: Date.now() - started }
  }

  async fetchPage(url: string, signal?: AbortSignal): Promise<{ title: string; markdown: string; via: string }> {
    const s = this.settings.get()
    const u = new URL(url)
    if (!/^https?:$/.test(u.protocol)) throw new Error('Only http(s) URLs can be fetched')
    if (!s.webAllowPrivate && isPrivateHost(u.hostname)) throw new Error('Fetching localhost / private network addresses is disabled (Settings › Web and network)')
    if (s.webEngine === 'obscura' && this.obscura.path()) {
      const md = await this.sending(url, 'A page address', 'Reading a web page', url.length, () => this.obscura.fetchPage(url, { signal, allowPrivate: s.webAllowPrivate }), signal)
      const title = /^#\s+(.+)$/m.exec(md)?.[1]?.trim() ?? u.hostname
      return { title, markdown: truncate(md), via: 'obscura' }
    }
    const page = await this.sending(url, 'A page address', 'Reading a web page', url.length, () => fetchUrl(url, signal, s.webCaCertPath), signal)
    return { title: page.title, markdown: truncate(page.text), via: 'http' }
  }

  private sending<T>(to: string, what: string, why: string, bytes: number, run: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    return this.ctx.sent && hostOf(to) ? this.ctx.sent.send({ to, kind: 'web', what, why, bytes }, run, signal) : run()
  }

  async stop(): Promise<void> {
    await this.searxng.stop()
  }
}

function truncate(s: string): string {
  return s.length > MAX_PAGE_CHARS ? `${s.slice(0, MAX_PAGE_CHARS)}\n\n… (truncated, ${s.length} chars total)` : s
}
