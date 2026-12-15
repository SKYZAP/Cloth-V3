import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import clsx from 'clsx'
import { CaretDown, CaretUp, Check, Copy } from '@phosphor-icons/react'
import { api, useEvent } from '@/lib/api'
import { Button, Switch } from '@/components/ui'
import { useLemonade } from './lemonade'

const MAX_LINES = 2000
const HIDDEN_KEY = 'cloth.localLog.hidden'
const WARN = /\bwarn(?:ing)?\b/i
const ERROR = /\b(?:error|failed|fatal|exception)\b/i

type Source = 'runner' | 'lemonade'

const isAlert = (line: string) => WARN.test(line) || ERROR.test(line)

function useRunnerLog(id: string | null): string[] {
  const [lines, setLines] = useState<string[]>([])
  useEffect(() => {
    let current = true
    setLines([])
    if (id) void api.runs.logs(id).then((l) => current && setLines(l.slice(-MAX_LINES)), () => undefined)
    return () => {
      current = false
    }
  }, [id])
  useEvent('runs', (e) => {
    if (id && e.type === 'log' && e.id === id) setLines((l) => l.concat(e.lines).slice(-MAX_LINES))
  })
  return lines
}

function readHidden(): boolean {
  try {
    return localStorage.getItem(HIDDEN_KEY) === '1'
  } catch {
    return false
  }
}

/**
 * Models › Local's log, docked under the table and settings: the selected llama.cpp model's server output and
 * Lemonade Server's, as tabs, with a line filter, follow, copy and hide (remembered).
 */
export function LogDock({ runner, prefer, lemonade, lemonadeExternal }: { runner: { id: string; name: string } | null; prefer: Source; lemonade: boolean; lemonadeExternal?: boolean }) {
  const runnerLines = useRunnerLog(runner?.id ?? null)
  const lemonadeLines = useLemonade((s) => s.logs)
  const sources = useMemo(() => [...(lemonade ? (['lemonade'] as const) : []), ...(runner ? (['runner'] as const) : [])], [runner, lemonade])
  const [source, setSource] = useState<Source>(prefer)
  const [hidden, setHidden] = useState(readHidden)
  const [filter, setFilter] = useState('')
  const [follow, setFollow] = useState(true)
  const [copied, setCopied] = useState(false)
  const [unseen, setUnseen] = useState<Record<Source, number>>({ runner: 0, lemonade: 0 })
  const box = useRef<HTMLDivElement>(null)

  // Follow the selection: a llama.cpp model shows its own log, a Lemonade model shows Lemonade's.
  useEffect(() => setSource(prefer), [prefer, runner?.id])
  const shown: Source | null = sources.includes(source) ? source : (sources[0] ?? null)
  useEffect(() => {
    if (shown) setUnseen((u) => ({ ...u, [shown]: 0 }))
  }, [shown])

  // Count warnings and errors that arrive on the tab you aren't looking at.
  useEvent('runs', (e) => {
    if (shown !== 'runner' && runner && e.type === 'log' && e.id === runner.id) {
      const n = e.lines.filter(isAlert).length
      if (n) setUnseen((u) => ({ ...u, runner: u.runner + n }))
    }
  })
  useEvent('lemonade', (e) => {
    if (shown !== 'lemonade' && e.type === 'log') {
      const n = e.lines.filter(isAlert).length
      if (n) setUnseen((u) => ({ ...u, lemonade: u.lemonade + n }))
    }
  })

  const all = shown === 'runner' ? runnerLines : shown === 'lemonade' ? lemonadeLines : []
  const q = filter.trim().toLowerCase()
  const lines = q ? all.filter((l) => l.toLowerCase().includes(q)) : all

  useLayoutEffect(() => {
    if (follow && box.current) box.current.scrollTop = box.current.scrollHeight
  }, [lines, follow, hidden])

  const toggleHidden = () => {
    const next = !hidden
    setHidden(next)
    try {
      localStorage.setItem(HIDDEN_KEY, next ? '1' : '0')
    } catch {
      /* storage unavailable */
    }
  }

  const copy = () => {
    void navigator.clipboard.writeText(lines.join('\n'))
    setCopied(true)
    setTimeout(() => setCopied(false), 1200)
  }

  const label = (s: Source) => (s === 'runner' ? `${runner?.name ?? 'Model'} (PrismML)` : 'Lemonade Server')

  return (
    <section aria-label="Logs" className={clsx('flex min-w-0 shrink-0 flex-col overflow-hidden rounded-[12px] border border-line bg-panel', hidden ? '' : 'h-[300px] min-[1100px]:h-[220px]')}>
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-line pl-2 pr-1.5" style={hidden ? { borderBottom: 0 } : undefined}>
        <div className="flex min-w-0 gap-0.5 overflow-x-auto [scrollbar-width:none]" role="tablist" aria-label="Log source">
          {sources.length === 0 && <span className="px-2 text-caption text-dim">Log</span>}
          {sources.map((s) => (
            <button
              key={s}
              type="button"
              role="tab"
              aria-selected={shown === s}
              aria-controls="local-log"
              onClick={() => {
                setSource(s)
                if (hidden) toggleHidden()
              }}
              className={clsx(
                'inline-flex h-7 max-w-[220px] items-center gap-1.5 whitespace-nowrap rounded-[7px] px-2.5 text-caption transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line',
                shown === s ? 'bg-elev-2 text-fg' : 'text-muted hover:text-fg'
              )}
            >
              <span className="truncate" translate={s === 'runner' ? 'no' : undefined}>
                {label(s)}
              </span>
              {unseen[s] > 0 && (
                <span className="font-mono text-micro tabular-nums text-warn">
                  {unseen[s]} {unseen[s] === 1 ? 'alert' : 'alerts'}
                </span>
              )}
            </button>
          ))}
        </div>
        <span className="flex-1" />
        {!hidden && (
          <>
            <input
              type="search"
              aria-label="Filter log lines"
              placeholder="Filter lines…"
              autoComplete="off"
              spellCheck={false}
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              className="h-7 w-[170px] rounded-[7px] border border-line bg-card px-2 text-caption text-fg placeholder:text-dim focus:border-crimson-line focus:outline-none focus:ring-2 focus:ring-crimson-soft max-[700px]:hidden"
            />
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap px-1 text-caption text-muted">
              <Switch checked={follow} onChange={setFollow} ariaLabel="Follow new lines" />
              <span aria-hidden="true">Follow</span>
            </span>
            <Button size="sm" variant="ghost" icon={copied ? <Check size={13} className="text-ok" /> : <Copy size={13} aria-hidden="true" />} disabled={!lines.length} onClick={copy}>
              {copied ? 'Copied' : 'Copy'}
            </Button>
          </>
        )}
        <Button size="sm" variant="ghost" aria-expanded={!hidden} aria-controls="local-log" icon={hidden ? <CaretUp size={13} aria-hidden="true" /> : <CaretDown size={13} aria-hidden="true" />} onClick={toggleHidden}>
          {hidden ? 'Show log' : 'Hide'}
        </Button>
      </div>
      {!hidden && (
        <div
          ref={box}
          id="local-log"
          role="log"
          aria-label={shown ? `${label(shown)} log` : 'Log'}
          tabIndex={0}
          translate="no"
          onScroll={(e) => {
            const el = e.currentTarget
            const atEnd = el.scrollHeight - el.scrollTop - el.clientHeight < 24
            if (atEnd !== follow) setFollow(atEnd)
          }}
          className="selectable min-h-0 flex-1 overflow-auto overscroll-contain bg-card py-2 font-mono text-caption leading-relaxed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-crimson-line"
        >
          {lines.map((line, i) => (
            <div
              key={i}
              className={clsx(
                'whitespace-pre-wrap break-all px-3.5 min-[1100px]:whitespace-pre min-[1100px]:break-normal',
                ERROR.test(line) ? 'text-danger-hi' : WARN.test(line) ? 'text-warn' : 'text-muted'
              )}
            >
              {line || ' '}
            </div>
          ))}
          {!lines.length && (
            <p className="px-3.5 font-sans text-caption text-dim">
              {q
                ? 'No lines match. Clear the filter to see everything.'
                : !shown
                  ? 'Select a model to see its log.'
                  : shown === 'runner'
                    ? 'Nothing yet. Its output shows here once it starts.'
                    : lemonadeExternal
                      ? 'Lemonade was started outside Cloth, so Cloth can’t read its output. Start it from Cloth to see its log here.'
                      : 'Nothing yet. Lemonade’s output shows here once it starts.'}
            </p>
          )}
        </div>
      )}
    </section>
  )
}
