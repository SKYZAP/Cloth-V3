import { useContext, useMemo, useState, type ReactNode } from 'react'
import clsx from 'clsx'
import { ArrowCounterClockwise, Check, Copy, FileText, GlobeHemisphereWest } from '@phosphor-icons/react'
import { warned } from '@shared/failures'
import { relativeTo } from '@shared/file-links'
import type { RagHit, ToolTrace } from '@shared/types'
import { api } from '@/lib/api'
import { pretty } from '@/lib/format'
import { argPairs, outputParts, resultItems, type ResultItem } from '@/lib/step-details'
import { openWorkspaceFile } from '@/pages/chat/setupNav'
import { DiffStat, DiffView } from './DiffView'
import { FileLinks } from './FileLink'
import { GeneratedImageCard } from './GeneratedImageCard'
import { MergeLedger } from './MergeLedger'

const FIRST = 5
const ACTION = 'inline-flex h-8 items-center gap-1.5 rounded-lg border border-line-strong px-3 text-caption font-medium text-fg transition-colors hover:bg-elev-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line disabled:opacity-50 mobile:h-11'

const isShell = (t: ToolTrace) => t.name === 'bash' || t.name === 'powershell'

function CopyAction({ text, what }: { text: string; what: string }) {
  const [copied, setCopied] = useState(false)
  const Icon = copied ? Check : Copy
  return (
    <button
      type="button"
      aria-label={`Copy ${what}`}
      className={ACTION}
      onClick={() =>
        void navigator.clipboard.writeText(text).then(() => {
          setCopied(true)
          setTimeout(() => setCopied(false), 1500)
        }, warned('copying a step'))
      }
    >
      <Icon size={13} aria-hidden="true" />
      {copied ? 'Copied' : 'Copy'}
    </button>
  )
}

export function StepDetails({ trace, onUndo, bare }: { trace: ToolTrace; onUndo?(toolCallId: string): Promise<void>; bare?: boolean }) {
  const changes = trace.changes ?? []
  const main = changes.length ? null : isShell(trace) ? <Terminal trace={trace} /> : trace.references.length ? <References trace={trace} /> : <Answer trace={trace} />
  return (
    <div className="space-y-3">
      {!bare && trace.merge && trace.status === 'ok' && trace.merge.summary.files > 0 && <MergeLedger {...trace.merge} className="max-w-[720px]" />}
      {!bare && trace.image && <GeneratedImageCard image={trace.image} className="max-w-[440px]" />}
      {!bare && trace.computer?.thumbnail && <img src={trace.computer.thumbnail} alt={`Screen after ${trace.computer.action.replace(/_/g, ' ')}`} className="block max-w-[240px] rounded-lg border border-line" />}
      {changes.length > 0 && <Changes trace={trace} onUndo={bare ? undefined : onUndo} />}
      {main}
    </div>
  )
}

function Changes({ trace, onUndo }: { trace: ToolTrace; onUndo?(toolCallId: string): Promise<void> }) {
  const [undoing, setUndoing] = useState(false)
  const changes = trace.changes ?? []
  const undone = changes.every((c) => c.undone)
  return (
    <>
      {trace.status === 'error' && trace.result && <Text failed>{trace.result}</Text>}
      {changes.map((c) => (
        <div key={c.path}>
          <div className="mb-1.5 flex items-center gap-2 text-caption text-muted">
            <span className="shrink-0">{c.kind === 'create' ? 'Created' : 'Changed'}</span>
            <span className={clsx('min-w-0 truncate', c.undone && 'line-through opacity-60')}>
              <ChangedPath path={c.path} undone={!!c.undone} />
            </span>
            <DiffStat added={c.added} removed={c.removed} />
            {c.undone && <span>undone</span>}
          </div>
          <DiffView diff={c.diff} />
        </div>
      ))}
      {onUndo && !undone && (
        <button
          type="button"
          disabled={undoing}
          title="Restore the files as they were before this step"
          className={ACTION}
          onClick={async () => {
            setUndoing(true)
            try {
              await onUndo(trace.id)
            } finally {
              setUndoing(false)
            }
          }}
        >
          <ArrowCounterClockwise size={13} aria-hidden="true" />
          Undo
        </button>
      )}
    </>
  )
}

function Terminal({ trace }: { trace: ToolTrace }) {
  const command = String((trace.args as { command?: unknown })?.command ?? '')
  const parts = useMemo(() => outputParts(trace.result, trace.status === 'error'), [trace.result, trace.status])
  return (
    <div className="overflow-hidden rounded-[10px] border border-line-strong bg-panel font-mono text-caption">
      <div className="flex items-start gap-3 border-b border-line-strong py-2 pl-3 pr-2">
        <pre className="selectable max-h-40 min-w-0 flex-1 overflow-auto whitespace-pre-wrap break-words py-1.5 text-muted">
          <span aria-hidden="true">$ </span>
          {command}
        </pre>
        <CopyAction text={`$ ${command}\n${trace.result}`} what="the command and its output" />
      </div>
      <pre className="selectable max-h-80 overflow-auto whitespace-pre-wrap break-words px-3 py-2.5 leading-relaxed text-muted">
        {trace.result
          ? parts.map((p, i) => (
              <span key={i} className={p.bad ? 'text-danger-hi' : undefined}>
                {p.text}
                {i < parts.length - 1 && '\n'}
              </span>
            ))
          : trace.status === 'running'
            ? 'Running…'
            : 'It printed nothing.'}
      </pre>
    </div>
  )
}

function Args({ args }: { args: unknown }) {
  const pairs = useMemo(() => argPairs(args), [args])
  if (!pairs.length) return null
  return (
    <dl className="flex flex-wrap gap-x-5 gap-y-1.5 font-mono text-caption">
      {pairs.map((p) => (
        <div key={p.name} className={clsx('flex min-w-0 gap-2', p.long && 'w-full')}>
          <dt className="shrink-0 text-muted">{p.name}</dt>
          <dd className={clsx('selectable min-w-0 text-fg', p.long ? 'max-h-48 flex-1 overflow-auto whitespace-pre-wrap break-words' : 'break-all')}>{p.value}</dd>
        </div>
      ))}
    </dl>
  )
}

function Text({ children, failed }: { children: string; failed?: boolean }) {
  return <pre className={clsx('selectable max-h-80 overflow-auto whitespace-pre-wrap break-words font-mono text-caption leading-relaxed', failed ? 'text-danger-hi' : 'text-muted')}>{children}</pre>
}

function Answer({ trace }: { trace: ToolTrace }) {
  const [all, setAll] = useState(false)
  const [raw, setRaw] = useState(false)
  const failed = trace.status === 'error'
  const items = useMemo(() => (failed ? [] : resultItems(trace.result)), [failed, trace.result])
  const hidden = items.length - FIRST
  const listed = items.length > 0 && !raw
  return (
    <>
      <Args args={trace.args} />
      {listed ? <Items items={all ? items : items.slice(0, FIRST)} /> : <Text failed={failed}>{trace.result || (trace.status === 'running' ? 'Running…' : 'It returned nothing.')}</Text>}
      {raw && <Text>{pretty(trace.args)}</Text>}
      {trace.result && (
        <div className="flex flex-wrap gap-2">
          {listed && hidden > 0 && (
            <button type="button" className={ACTION} aria-expanded={all} onClick={() => setAll(!all)}>
              {all ? 'Show fewer' : `Show ${hidden} more`}
            </button>
          )}
          <button type="button" className={ACTION} aria-pressed={raw} onClick={() => setRaw(!raw)}>
            {raw ? 'Hide raw' : 'View raw'}
          </button>
          <CopyAction text={trace.result} what="the result" />
        </div>
      )}
    </>
  )
}

function Items({ items }: { items: ResultItem[] }) {
  return (
    <dl className="grid grid-cols-[minmax(0,2fr)_minmax(0,5fr)] gap-x-5 gap-y-1.5 text-caption">
      {items.map((x) => (
        <div key={x.id} className="contents">
          <dt className="selectable break-words font-mono text-fg" title={x.id}>
            {x.name}
          </dt>
          <dd className="selectable text-muted">{x.note}</dd>
        </div>
      ))}
    </dl>
  )
}

function References({ trace }: { trace: ToolTrace }) {
  return (
    <>
      <Args args={trace.args} />
      <div className="space-y-1.5">
        {trace.references.map((r, i) => (
          <ReferenceCard key={r.chunkId} hit={r} n={i + 1} />
        ))}
      </div>
    </>
  )
}

export function UnderStep({ children }: { children: ReactNode }) {
  return <div className="ml-2 border-l border-line-strong py-2 pl-4 mobile:ml-1 mobile:pl-3">{children}</div>
}

export function ReferenceCard({ hit, n }: { hit: RagHit; n?: number }) {
  const [expanded, setExpanded] = useState(false)
  const isUrl = /^https?:\/\//.test(hit.source)
  return (
    <div className="rounded-[10px] border border-line bg-bg px-3 py-2.5">
      <div className="flex items-start gap-2">
        {n !== undefined && <span className="mt-px flex h-4 min-w-4 items-center justify-center rounded-[5px] bg-elev-2 px-1 text-micro font-semibold text-muted">{n}</span>}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            {isUrl ? <GlobeHemisphereWest size={12} className="shrink-0 text-dim" /> : <FileText size={12} className="shrink-0 text-dim" />}
            <span className="truncate text-ui font-medium">{hit.title}</span>
          </div>
          {hit.headingPath && <div className="truncate text-caption text-dim">{hit.headingPath}</div>}
        </div>
        <div className="flex shrink-0 items-center gap-1 font-mono text-micro text-dim">
          {hit.bm25Rank !== null && <span title="BM25 rank">kw#{hit.bm25Rank}</span>}
          {hit.vectorRank !== null && <span title="Vector rank">vec#{hit.vectorRank}</span>}
          <span className="text-muted">{hit.score.toFixed(2)}</span>
        </div>
      </div>
      <div className={clsx('selectable mt-1.5 whitespace-pre-wrap text-caption leading-relaxed text-muted', !expanded && 'line-clamp-3')} onClick={() => setExpanded(!expanded)}>
        {hit.text}
      </div>
      {isUrl ? (
        <button className="mt-1 block max-w-full truncate text-left font-mono text-micro text-dim hover:text-fg" title={hit.source} onClick={() => void api.app.openExternal(hit.source)}>
          {hit.source}
        </button>
      ) : (
        <div className="mt-1 truncate font-mono text-micro text-dim" title={hit.source}>
          {hit.source}
        </div>
      )}
    </div>
  )
}

export function ChangedPath({ path, undone }: { path: string; undone: boolean }) {
  const ctx = useContext(FileLinks)
  const rel = ctx && !undone ? relativeTo(ctx.root, path) : null
  if (!rel) return <span className="font-mono text-muted">{path}</span>
  return (
    <button type="button" onClick={() => openWorkspaceFile(rel)} title={`Open ${rel} in the file viewer`} className="rounded font-mono text-muted underline decoration-dotted decoration-dim underline-offset-[3px] hover:text-fg hover:decoration-crimson-hi focus-visible:outline focus-visible:outline-2 focus-visible:outline-crimson-hi">
      {path}
    </button>
  )
}
