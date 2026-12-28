import { Fragment, useMemo, useState } from 'react'
import clsx from 'clsx'
import { ArrowUpRight, FileText, Search, SlidersHorizontal } from 'lucide-react'
import type { Collection, ModelRef, RagAskResult, RagHit, RagMode } from '@shared/types'
import { plural } from '@shared/text'
import { api } from '@/lib/api'
import { openSettings } from '@/lib/settings-place'
import { startChat } from '@/lib/startChat'
import { useApp } from '@/lib/store'
import { Button, IconButton, Input, Segmented, Spinner } from '@/components/ui'
import { ModelPicker } from '@/components/ModelPicker'
import { Markdown } from '@/components/Markdown'
import { answerSources } from './sources'

const terms = (q: string) => [...new Set(q.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [])].filter((w) => !['the', 'and', 'for', 'with', 'how', 'what', 'does', 'but', 'you', 'your', 'are', 'can', 'when', 'should'].includes(w))

function Highlight({ text, words }: { text: string; words: string[] }) {
  if (!words.length) return <>{text}</>
  const re = new RegExp(`(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi')
  return (
    <>
      {text.split(re).map((part, i) =>
        i % 2 ? (
          <mark key={i} className="rounded-[3px] bg-warn/20 px-0.5 text-fg">
            {part}
          </mark>
        ) : (
          <Fragment key={i}>{part}</Fragment>
        )
      )}
    </>
  )
}

function Passage({ hit, n, best, words, collection }: { hit: RagHit; n: number; best: number; words: string[]; collection?: string }) {
  const [more, setMore] = useState(false)
  const short = hit.text.length > 360 && !more
  return (
    <article id={`cite-${n}`} className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1.5 border-t border-line py-3 first:border-t-0 @min-[1400px]:in-data-[columns=two]:nth-2:border-t-0">
      <div className="flex items-center gap-2.5">
        <span className="w-5 shrink-0 text-caption tabular-nums text-dim">{n}</span>
        <span className="min-w-0 truncate font-mono text-caption text-muted" title={`${hit.source}${hit.headingPath ? ` › ${hit.headingPath}` : ''}`} translate="no">
          {hit.title}
          {hit.headingPath && <span className="text-dim"> › {hit.headingPath}</span>}
        </span>
        {collection && <span className="shrink-0 text-caption text-dim">{collection}</span>}
        <span className="flex-1" />
        <span className="h-[5px] w-16 shrink-0 overflow-hidden rounded-full bg-line-strong" aria-hidden="true">
          <span className="block h-full rounded-full bg-ok" style={{ width: `${Math.max(6, (hit.score / best) * 100)}%` }} />
        </span>
        <span className="w-12 shrink-0 text-right text-caption tabular-nums text-dim" title="Relevance score (higher is closer)">
          {hit.score.toPrecision(2)}
        </span>
      </div>
      <p className="max-w-[100ch] whitespace-pre-wrap pl-[30px] text-ui leading-relaxed text-muted [overflow-wrap:anywhere]">
        <Highlight text={short ? `${hit.text.slice(0, 360).trimEnd()}…` : hit.text} words={words} />
        {hit.text.length > 360 && (
          <button onClick={() => setMore(!more)} className="ml-1.5 text-caption text-dim underline underline-offset-2 hover:text-fg">
            {more ? 'Less' : 'More'}
          </button>
        )}
      </p>
    </article>
  )
}

export function SearchPanel({ collections, placeholder, suggest, names, start = 'search' }: { collections: Collection[]; placeholder: string; suggest?: boolean; names?: Record<string, string>; start?: 'search' | 'ask' }) {
  const settings = useApp((s) => s.settings)
  const [query, setQuery] = useState('')
  const [how, setHow] = useState<'search' | 'ask'>(start)
  const [mode, setMode] = useState<RagMode>('hybrid')
  const [k, setK] = useState(8)
  const [kText, setKText] = useState('8')
  const [kError, setKError] = useState<string | null>(null)
  const [model, setModel] = useState<ModelRef | null>(null)
  const [options, setOptions] = useState(false)
  const [result, setResult] = useState<RagAskResult | null>(null)
  const [asked, setAsked] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const hasModel = !!(model ?? settings?.defaultModel)
  const asking = how === 'ask' && hasModel

  const run = async (q = query) => {
    const text = q.trim()
    if (!text || loading) return
    setQuery(text)
    setLoading(true)
    setError(null)
    setAsked(text)
    const input = { query: text, collectionIds: collections.map((c) => c.id), mode, k, model: model ?? undefined }
    try {
      if (asking) setResult(await api.rag.ask(input))
      else {
        const search = await api.rag.search(input)
        setResult({ answer: null, model: null, search, error: null, tookMs: search.tookMs })
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setResult(null)
    } finally {
      setLoading(false)
    }
  }
  const continueInChat = () =>
    startChat({
      setup: (chat) => api.chat.update(chat.id, { collectionIds: collections.map((c) => c.id) }),
      draft: asked
    })
  const single = collections.length === 1 ? collections[0] : null
  const suggestions = !suggest || !single ? [] : single.name === 'Cloth examples' ? ['undo my last commit but keep the changes', 'When should an API return 409 vs 422?', 'cron for every weekday at 9'] : [`What does ${single.name} cover?`, `The main ideas in ${single.name}`]
  const askLabel = single ? `Ask ${single.name} a question` : 'Ask a question'
  const words = useMemo(() => terms(asked), [asked])
  const spread = !!names && new Set(result?.search.hits.map((h) => h.collectionId)).size > 1
  const best = Math.max(1e-9, ...(result?.search.hits.map((h) => h.score) ?? [1]))
  const status = loading
    ? asking
      ? 'Searching and writing an answer…'
      : 'Searching…'
    : result
      ? `${plural(result.search.hits.length, 'passage')} found${result.search.mode === 'hybrid' ? ' by keywords and meaning' : result.search.mode === 'keyword' ? ' by keywords' : result.search.mode === 'vector' ? ' by meaning' : ' by agentic search'} in ${result.search.tookMs} ms`
      : ''

  return (
    <section aria-label={placeholder} className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-3">
      <form
        className="flex flex-wrap items-center gap-2 rounded-[12px] border border-line bg-elev px-3 py-2 transition-colors focus-within:border-crimson-line"
        onSubmit={(e) => {
          e.preventDefault()
          void run()
        }}
      >
        <Search size={15} className="shrink-0 text-dim" aria-hidden="true" />
        <input
          className="h-8 min-w-[160px] flex-1 bg-transparent text-body outline-none placeholder:text-dim"
          placeholder={asking ? askLabel : placeholder}
          aria-label={asking ? askLabel : placeholder}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <Segmented
          label="What to get"
          value={how}
          onChange={setHow}
          items={[
            { value: 'search', label: <><span className="mobile:hidden">Find passages</span><span className="hidden mobile:inline">Find</span></>, title: 'Show the passages that match' },
            { value: 'ask', label: <><span className="mobile:hidden">Get an answer</span><span className="hidden mobile:inline">Answer</span></>, title: hasModel ? 'Answer with sources, as a chat would' : 'Set a default model to get answers' }
          ]}
        />
        <IconButton type="button" active={options || mode !== 'hybrid' || k !== 8 || !!model} title="Search options" aria-label="Search options" aria-expanded={options} onClick={() => setOptions(!options)}>
          <SlidersHorizontal size={14} />
        </IconButton>
        <Button type="submit" size="sm" variant="primary" disabled={!query.trim()} loading={loading}>
          {how === 'ask' ? 'Ask' : 'Find'}
        </Button>
      </form>
      {options && (
        <div className="flex flex-wrap items-center gap-3 rounded-[10px] border border-line bg-panel px-3 py-2 text-caption text-muted">
          <Segmented
            value={mode}
            onChange={setMode}
            items={[
              { value: 'hybrid', label: 'Keywords + meaning', title: 'BM25 and vectors, fused' },
              { value: 'keyword', label: 'Keywords', title: 'SQLite FTS5 BM25' },
              { value: 'vector', label: 'Meaning', title: 'Vectors only' },
              { value: 'agentic', label: 'Agentic', title: 'A model plans queries, reflects and reranks' }
            ]}
          />
          <label className="flex flex-wrap items-center gap-1.5">
            Results
            <Input
              type="text"
              inputMode="numeric"
              className="h-7 w-14 tabular-nums"
              value={kText}
              aria-invalid={!!kError}
              aria-label="Number of results"
              onChange={(e) => {
                setKText(e.target.value)
                const clean = e.target.value.replace(/[,\s]/g, '')
                const n = Number(clean)
                if (clean && Number.isInteger(n) && n >= 1 && n <= 50) {
                  setK(n)
                  setKError(null)
                } else {
                  setKError('1–50')
                }
              }}
              onBlur={() => {
                const clean = kText.replace(/[,\s]/g, '')
                const n = Number(clean)
                if (clean && Number.isInteger(n) && n >= 1 && n <= 50) {
                  setK(n)
                  setKText(String(n))
                  setKError(null)
                } else {
                  setKError('1–50')
                }
              }}
            />
            <span className={kError ? 'text-danger-hi' : 'text-dim'}>{kError ?? '1–50'}</span>
          </label>
          {(how === 'ask' || mode === 'agentic') && (
            <div className="w-60 mobile:w-full">
              <ModelPicker value={model} onChange={setModel} allowNone noneLabel={settings?.defaultModel ? `Default (${settings.defaultModel.modelId})` : 'Default model (none set)'} />
            </div>
          )}
        </div>
      )}
      {how === 'ask' && !hasModel && (
        <p className="flex flex-wrap items-center gap-1.5 text-caption text-warn">
          <span>Set a default model in</span>
          <button
            type="button"
            onClick={() => openSettings('defaultModel')}
            className="inline-flex items-center gap-0.5 rounded font-medium underline underline-offset-2 outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-crimson-line"
          >
            Settings › Models <ArrowUpRight size={12} aria-hidden="true" />
          </button>
          <span>to get answers; until then Ask shows passages only.</span>
        </p>
      )}
      <div aria-live="polite" className="min-h-[18px] text-caption text-dim empty:-mt-3 empty:min-h-0">
        {loading && <Spinner size={12} className="mr-1.5 inline text-muted" />}
        {status}
      </div>

      {error && (
        <div role="alert" className="rounded-[10px] border border-danger-line bg-danger-soft px-3.5 py-2.5 text-ui text-danger-hi">
          {error}
        </div>
      )}

      {!loading && !result && !error && suggestions.length > 0 && (
        <div className="grid gap-1.5 @min-[1100px]:grid-cols-3">
          <span className="col-span-full text-caption font-medium text-dim">Try</span>
          {suggestions.map((s) => (
            <button key={s} onClick={() => void run(s)} className="rounded-[10px] border border-line bg-panel px-3.5 py-2.5 text-left text-ui text-muted hover:border-crimson-line hover:text-fg">
              {s}
            </button>
          ))}
        </div>
      )}

      {!loading && result && (
        <>
          {result.search.hits.length === 0 ? (
            <div className="rounded-[10px] border border-dashed border-line-strong px-4 py-5 text-center text-ui text-dim">
              Nothing{single ? ` in ${single.name}` : ''} matched “{asked}”.
              <div className="mt-1">{collections.every((c) => c.docCount === 0) ?'Add sources first, then search again.' : 'Try other words, or Keywords + meaning under the options.'}</div>
            </div>
          ) : (
            <div className={clsx('grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-3', result.answer && '@min-[1400px]:grid-cols-2 @min-[1400px]:items-start @min-[1400px]:gap-x-8')}>
              {result.answer && (
                <div className="min-w-0 rounded-[12px] border border-line-strong bg-elev p-4 @min-[1400px]:row-span-3 [&_pre]:max-w-full [&_pre]:overflow-x-auto">
                  <Markdown text={result.answer} references={result.search.hits} />
                  <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3">
                    <span className="text-caption text-dim">From</span>
                    {answerSources(result.answer, result.search.hits).map((s) => (
                      <button
                        key={s.n}
                        type="button"
                        title={s.hit.source}
                        onClick={() => document.getElementById(`cite-${s.n}`)?.scrollIntoView({ block: 'center' })}
                        className="flex max-w-[260px] items-center gap-1.5 rounded-md bg-tint/[0.08] px-2 py-1 text-caption font-medium hover:bg-tint/[0.12]"
                        translate="no"
                      >
                        <FileText size={12} className="shrink-0" aria-hidden="true" />
                        <span className="truncate">
                          {s.hit.title}
                          {s.hit.headingPath && `, ${s.hit.headingPath.split(' › ').pop()}`}
                        </span>
                      </button>
                    ))}
                    <Button size="sm" className="ml-auto" onClick={() => void continueInChat()}>
                      Continue in a chat
                    </Button>
                    <span className="w-full text-caption text-dim">
                      {result.model ? `Written by ${result.model}` : 'Written'} in {(result.tookMs / 1000).toFixed(1)} s. Check it against the passages below.
                    </span>
                  </div>
                </div>
              )}
              {result.error && <div className="rounded-[10px] border border-warn/30 bg-warn/10 px-3.5 py-2.5 text-caption text-warn">{result.error}</div>}
              {result.search.queries.length > 1 && <p className="text-caption text-dim">Searched for: {result.search.queries.join('; ')}</p>}
              <div data-columns={result.answer ? 'one' : 'two'} className={clsx('grid min-w-0 grid-cols-[minmax(0,1fr)] content-start', !result.answer && '@min-[1400px]:grid-cols-2 @min-[1400px]:gap-x-10')}>
                {result.search.hits.map((h, i) => (
                  <Passage key={h.chunkId} hit={h} n={i + 1} best={best} words={words} collection={spread ? names?.[h.collectionId] : undefined} />
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </section>
  )
}
