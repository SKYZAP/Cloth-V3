import { Fragment, memo, useMemo, useState } from 'react'
import clsx from 'clsx'
import { CaretRight, Plus } from '@phosphor-icons/react'
import { isMobile } from '@/lib/platform'
import { diffLineWords, highlightCode, type WordDiffPart } from '@/lib/syntax'

type DiffRow = {
  kind: 'add' | 'del' | 'ctx' | 'hunk' | 'meta'
  text: string
  a?: number
  b?: number
  hunkId: number
  words?: WordDiffPart[]
}
type SplitRow =
  | { kind: 'hunk'; text: string; hunkId: number }
  | { kind: 'meta'; text: string; hunkId: number }
  | { kind: 'pair'; hunkId: number; left?: DiffRow; right?: DiffRow }

const INITIAL_DIFF_ROWS = 250
const GIT_HEADER_RE = /^(diff --git|index |--- |\+\+\+ |new file|deleted file|similarity|rename |old mode|new mode)/

function parseDiff(diff: string): DiffRow[] {
  const rows: DiffRow[] = []
  let a = 0
  let b = 0
  let hunkId = 0
  for (const line of diff.split('\n')) {
    if (GIT_HEADER_RE.test(line)) continue
    const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line)
    if (h) {
      hunkId++
      a = Number(h[1])
      b = Number(h[2])
      rows.push({ kind: 'hunk', text: line, hunkId })
    } else if (line.startsWith('+')) rows.push({ kind: 'add', text: line.slice(1), b: b++, hunkId })
    else if (line.startsWith('-')) rows.push({ kind: 'del', text: line.slice(1), a: a++, hunkId })
    else if (line.startsWith('…') || line.startsWith('\\')) rows.push({ kind: 'meta', text: line, hunkId })
    else if (line.length || rows.length) rows.push({ kind: 'ctx', text: line.slice(1), a: a++, b: b++, hunkId })
  }
  // Annotate paired del/add blocks with word-level change spans.
  let i = 0
  while (i < rows.length) {
    if (rows[i].kind !== 'del') {
      i++
      continue
    }
    const delStart = i
    while (i < rows.length && rows[i].kind === 'del') i++
    const addStart = i
    while (i < rows.length && rows[i].kind === 'add') i++
    const pairs = Math.min(addStart - delStart, i - addStart)
    for (let k = 0; k < pairs; k++) {
      const d = rows[delStart + k]
      const ad = rows[addStart + k]
      const wd = diffLineWords(d.text, ad.text)
      d.words = wd.left
      ad.words = wd.right
    }
  }
  return rows
}

function pairSplitRows(rows: DiffRow[]): SplitRow[] {
  const out: SplitRow[] = []
  let i = 0
  while (i < rows.length) {
    const r = rows[i]
    if (r.kind === 'hunk' || r.kind === 'meta') {
      out.push({ kind: r.kind, text: r.text, hunkId: r.hunkId })
      i++
      continue
    }
    if (r.kind === 'ctx') {
      out.push({ kind: 'pair', hunkId: r.hunkId, left: r, right: r })
      i++
      continue
    }
    const dels: DiffRow[] = []
    const adds: DiffRow[] = []
    const hid = r.hunkId
    while (i < rows.length && rows[i].kind === 'del') dels.push(rows[i++])
    while (i < rows.length && rows[i].kind === 'add') adds.push(rows[i++])
    const n = Math.max(dels.length, adds.length)
    for (let k = 0; k < n; k++) out.push({ kind: 'pair', hunkId: hid, left: dels[k], right: adds[k] })
  }
  return out
}

function renderDiffText(row: DiffRow) {
  if (row.words?.length) {
    const hl = row.kind === 'add' ? 'rounded-[2px] bg-ok/25 text-fg' : 'rounded-[2px] bg-danger/30 text-fg'
    return row.words.map((p, idx) =>
      p.changed ? (
        <span key={idx} className={hl}>
          {p.text}
        </span>
      ) : (
        <span key={idx}>{p.text}</span>
      )
    )
  }
  return row.kind === 'ctx' ? highlightCode(row.text) : row.text
}

/** Unified or side-by-side split diff with syntax coloring, word-level highlights, collapsible hunks, and optional inline line comments (⌘↵). */
export const DiffView = memo(function DiffView({
  diff,
  maxHeight = 320,
  fill,
  filePath,
  onCommentLine
}: {
  diff: string
  maxHeight?: number | null
  fill?: boolean
  filePath?: string
  onCommentLine?(line: number | null, code: string, text: string): void
}) {
  const rows = useMemo(() => parseDiff(diff), [diff])
  const [expanded, setExpanded] = useState(false)
  const [mode, setMode] = useState<'unified' | 'split'>('unified')
  const [foldedHunks, setFoldedHunks] = useState<Set<number>>(() => new Set())
  const [commentIdx, setCommentIdx] = useState<number | null>(null)
  const [commentDraft, setCommentDraft] = useState('')
  const hasChanges = useMemo(() => rows.some((r) => r.kind === 'add' || r.kind === 'del'), [rows])
  const truncated = !expanded && rows.length > INITIAL_DIFF_ROWS
  const visible = useMemo(() => {
    const base = truncated ? rows.slice(0, INITIAL_DIFF_ROWS) : rows
    if (!foldedHunks.size) return base
    return base.filter((r) => r.kind === 'hunk' || !foldedHunks.has(r.hunkId))
  }, [rows, truncated, foldedHunks])
  const splitRows = useMemo(() => (mode === 'split' ? pairSplitRows(visible) : []), [mode, visible])

  const submitLineComment = (r: DiffRow) => {
    const text = commentDraft.trim()
    if (!text || !onCommentLine) return
    onCommentLine(r.b ?? r.a ?? null, r.text, text)
    setCommentDraft('')
    setCommentIdx(null)
  }

  const toggleHunk = (hunkId: number) =>
    setFoldedHunks((prev) => {
      const next = new Set(prev)
      if (next.has(hunkId)) next.delete(hunkId)
      else next.add(hunkId)
      return next
    })

  if (!rows.length) {
    return <div className={clsx('grid place-items-center p-6 text-center text-ui text-dim', fill && 'min-h-0 flex-1')}>No textual changes.</div>
  }

  return (
    <div className={clsx('flex flex-col overflow-hidden bg-bg', fill ? 'min-h-0 flex-1' : 'rounded-lg border border-line')}>
      {!isMobile && hasChanges && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line/70 bg-elev/40 px-2.5 py-1">
          <span className="truncate font-sans text-micro text-dim">
            {onCommentLine ? 'Click any line number to comment (⌘↵ to send)' : ''}
          </span>
          <div className="inline-flex rounded-md border border-line bg-bg p-0.5 text-micro">
            <button
              type="button"
              onClick={() => setMode('unified')}
              className={clsx('rounded px-2 py-0.5 transition-colors', mode === 'unified' ? 'bg-elev-2 text-fg' : 'text-dim hover:text-muted')}
            >
              Unified
            </button>
            <button
              type="button"
              onClick={() => setMode('split')}
              className={clsx('rounded px-2 py-0.5 transition-colors', mode === 'split' ? 'bg-elev-2 text-fg' : 'text-dim hover:text-muted')}
            >
              Split
            </button>
          </div>
        </div>
      )}
      <div className={clsx('selectable overflow-auto font-mono text-caption leading-[1.55]', fill && 'min-h-0 flex-1')} style={fill || maxHeight == null ? undefined : { maxHeight }}>
        {mode === 'unified' ? (
          <table className="w-full border-collapse">
            <tbody>
              {visible.map((r, i) =>
                r.kind === 'hunk' ? (
                  <tr key={i} className="bg-elev/60 hover:bg-elev">
                    <td colSpan={3} className="p-0">
                      <button
                        type="button"
                        onClick={() => toggleHunk(r.hunkId)}
                        className="flex w-full items-center gap-1.5 px-2 py-0.5 text-left text-micro text-dim hover:text-muted"
                      >
                        <CaretRight size={10} className={clsx('shrink-0 transition-transform', !foldedHunks.has(r.hunkId) && 'rotate-90')} />
                        <span>{r.text}</span>
                      </button>
                    </td>
                  </tr>
                ) : r.kind === 'meta' ? (
                  <tr key={i} className="bg-elev/60">
                    <td colSpan={3} className="px-2 py-0.5 text-micro text-dim">
                      {r.text}
                    </td>
                  </tr>
                ) : (
                  <Fragment key={i}>
                    <tr className={clsx('group/dline', r.kind === 'add' && 'bg-ok/[0.08]', r.kind === 'del' && 'bg-danger/[0.09]')}>
                      <td className="w-9 select-none border-r border-line/60 px-1.5 text-right text-micro tabular-nums text-dim/70">{r.a ?? ''}</td>
                      <td className="relative w-9 select-none border-r border-line/60 px-1.5 text-right text-micro tabular-nums text-dim/70">
                        {onCommentLine ? (
                          <button
                            type="button"
                            onClick={() => {
                              setCommentIdx(commentIdx === i ? null : i)
                              setCommentDraft('')
                            }}
                            aria-label={`Comment on ${filePath ?? 'file'} line ${r.b ?? r.a ?? i + 1}`}
                            title="Add inline review comment"
                            className="inline-flex w-full items-center justify-end gap-0.5 text-right text-dim hover:text-fg focus-visible:text-fg focus-visible:outline-none"
                          >
                            <Plus size={10} weight="bold" className="opacity-0 transition-opacity group-hover/dline:opacity-100 focus-visible:opacity-100 text-crimson-hi" />
                            <span>{r.b ?? ''}</span>
                          </button>
                        ) : (
                          r.b ?? ''
                        )}
                      </td>
                      <td className={clsx('whitespace-pre px-2', r.kind === 'add' ? 'text-ok' : r.kind === 'del' ? 'text-danger-hi' : 'text-muted')}>
                        <span className="mr-1.5 select-none opacity-60">{r.kind === 'add' ? '+' : r.kind === 'del' ? '−' : ' '}</span>
                        {renderDiffText(r)}
                      </td>
                    </tr>
                    {onCommentLine && commentIdx === i && (
                      <tr className="bg-panel">
                        <td colSpan={3} className="border-y border-line px-3 py-2 font-sans">
                          <div className="space-y-2 rounded-lg border border-line-strong bg-bg p-2.5">
                            <div className="flex items-center justify-between text-micro text-dim">
                              <span className="font-mono">
                                Comment on {filePath ? `${filePath.split('/').pop()}:` : 'line '}
                                {r.b ?? r.a ?? i + 1}
                              </span>
                              <span>⌘↵ to send to thread</span>
                            </div>
                            <textarea
                              autoFocus
                              rows={2}
                              value={commentDraft}
                              onChange={(e) => setCommentDraft(e.target.value)}
                              onKeyDown={(e) => {
                                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                                  e.preventDefault()
                                  submitLineComment(r)
                                } else if (e.key === 'Escape') {
                                  e.preventDefault()
                                  setCommentIdx(null)
                                }
                              }}
                              placeholder="Tell Cloth what to change on this line…"
                              aria-label="Inline diff review comment"
                              className="w-full resize-none rounded-md border border-line bg-panel px-2.5 py-1.5 text-ui text-fg outline-none placeholder:text-dim focus:border-crimson-line"
                            />
                            <div className="flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => setCommentIdx(null)}
                                className="h-7 rounded-md px-2.5 text-caption text-muted transition-colors hover:bg-elev hover:text-fg"
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                disabled={!commentDraft.trim()}
                                onClick={() => submitLineComment(r)}
                                className="h-7 rounded-md bg-crimson px-3 text-caption font-medium text-white transition-colors hover:bg-crimson-hi disabled:opacity-40"
                              >
                                Send to agent (⌘↵)
                              </button>
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              )}
            </tbody>
          </table>
        ) : (
          <table className="w-full table-fixed border-collapse">
            <tbody>
              {splitRows.map((r, i) =>
                r.kind === 'hunk' ? (
                  <tr key={i} className="bg-elev/60 hover:bg-elev">
                    <td colSpan={4} className="p-0">
                      <button
                        type="button"
                        onClick={() => toggleHunk(r.hunkId)}
                        className="flex w-full items-center gap-1.5 px-2 py-0.5 text-left text-micro text-dim hover:text-muted"
                      >
                        <CaretRight size={10} className={clsx('shrink-0 transition-transform', !foldedHunks.has(r.hunkId) && 'rotate-90')} />
                        <span>{r.text}</span>
                      </button>
                    </td>
                  </tr>
                ) : r.kind === 'meta' ? (
                  <tr key={i} className="bg-elev/60">
                    <td colSpan={4} className="px-2 py-0.5 text-micro text-dim">
                      {r.text}
                    </td>
                  </tr>
                ) : (
                  <tr key={i}>
                    <td className={clsx('w-9 select-none border-r border-line/60 px-1.5 text-right text-micro text-dim/70', r.left?.kind === 'del' && 'bg-danger/[0.09]')}>
                      {r.left?.a ?? ''}
                    </td>
                    <td
                      className={clsx(
                        'w-1/2 overflow-x-auto whitespace-pre border-r border-line px-2',
                        r.left?.kind === 'del' ? 'bg-danger/[0.09] text-danger-hi' : 'text-muted'
                      )}
                    >
                      {r.left ? (
                        <>
                          <span className="mr-1.5 select-none opacity-60">{r.left.kind === 'del' ? '−' : ' '}</span>
                          {renderDiffText(r.left)}
                        </>
                      ) : null}
                    </td>
                    <td className={clsx('w-9 select-none border-r border-line/60 px-1.5 text-right text-micro text-dim/70', r.right?.kind === 'add' && 'bg-ok/[0.08]')}>
                      {r.right?.b ?? ''}
                    </td>
                    <td
                      className={clsx(
                        'w-1/2 overflow-x-auto whitespace-pre px-2',
                        r.right?.kind === 'add' ? 'bg-ok/[0.08] text-ok' : 'text-muted'
                      )}
                    >
                      {r.right ? (
                        <>
                          <span className="mr-1.5 select-none opacity-60">{r.right.kind === 'add' ? '+' : ' '}</span>
                          {renderDiffText(r.right)}
                        </>
                      ) : null}
                    </td>
                  </tr>
                )
              )}
            </tbody>
          </table>
        )}
        {truncated && (
          <button
            type="button"
            onClick={() => setExpanded(true)}
            className="w-full border-t border-line bg-elev/60 py-1.5 text-center font-sans text-caption text-muted hover:bg-elev hover:text-fg"
          >
            Show remaining {rows.length - INITIAL_DIFF_ROWS} lines ({rows.length} total)
          </button>
        )}
      </div>
    </div>
  )
})

export function DiffStat({ added, removed }: { added: number; removed: number }) {
  return (
    <span className="font-mono text-micro">
      <span className="text-ok">+{added}</span> <span className="text-danger-hi">−{removed}</span>
    </span>
  )
}
