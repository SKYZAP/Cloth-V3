import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import clsx from 'clsx'
import { api, useEvent } from '@/lib/api'
import { Button } from '@/components/ui'
import { useLemonade } from './lemonade'

const MAX_LINES = 2000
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

const LINE = /^(?:\d{4}-\d\d-\d\d[ T])?(\d\d:\d\d:\d\d)(?:[.,]\d+)?\s+\[?([A-Za-z]+)\]?\s+(.*)$/

function LogLine({ line }: { line: string }) {
  const tone = ERROR.test(line) ? 'text-danger-hi' : WARN.test(line) ? 'text-warn' : 'text-muted'
  const [, time, level, rest] = LINE.exec(line) ?? []
  return (
    <div className={clsx('whitespace-pre-wrap px-4 [overflow-wrap:anywhere]', tone)}>
      {time ? (
        <>
          <span className="text-dim">{time}</span> <span className={clsx('font-medium', tone === 'text-muted' && 'text-ok')}>{level.toUpperCase()}</span> {rest}
        </>
      ) : (
        line || ' '
      )}
    </div>
  )
}

const SOURCES: Source[] = ['lemonade', 'runner']

export function LogDock({ runner, runnerLive, prefer, lemonadeLive, lemonadeExternal }: { runner: { id: string; name: string } | null; runnerLive: boolean; prefer: Source; lemonadeLive: boolean; lemonadeExternal?: boolean }) {
  const runnerLines = useRunnerLog(runner?.id ?? null)
  const lemonadeLines = useLemonade((s) => s.logs)
  const [source, setSource] = useState<Source>(prefer)
  const [filter, setFilter] = useState('')
  const [follow, setFollow] = useState(true)
  const [copied, setCopied] = useState(false)
  const [unseen, setUnseen] = useState<Record<Source, number>>({ runner: 0, lemonade: 0 })
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => setSource(prefer), [prefer, runner?.id])
  const shown = source
  useEffect(() => {
    setUnseen((u) => ({ ...u, [shown]: 0 }))
  }, [shown])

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

  const isLive = shown === 'runner' ? runnerLive : lemonadeLive
  const all = shown === 'runner' ? runnerLines : lemonadeLines
  const q = filter.trim().toLowerCase()
  const lines = q ? all.filter((l) => l.toLowerCase().includes(q)) : all

  useLayoutEffect(() => {
    if (follow && box.current) box.current.scrollTop = box.current.scrollHeight
  }, [lines, follow])

  const copy = () => {
    void navigator.clipboard.writeText(lines.join('\n'))
    setCopied(true)
    setTimeout(() => setCopied(false), 1200)
  }

  const label = (s: Source) => (s === 'runner' ? 'PrismML runner' : 'Lemonade Server')

  return (
    <section
      aria-label="Logs"
      className="flex h-[min(460px,52vh)] min-w-0 shrink-0 flex-col overflow-hidden rounded-xl border border-line bg-panel min-[901px]:h-full min-[901px]:shrink"
    >
      <div className="grid shrink-0 gap-2 border-b border-line px-3 pb-2 pt-2.5">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-body font-semibold text-fg">Logs</h2>
          {isLive && (
            <span className="flex items-center gap-1.5 text-caption text-muted">
              <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-ok" />
              Live
            </span>
          )}
        </div>
        <div className="flex min-w-0 gap-1 overflow-x-auto [scrollbar-width:none]" role="tablist" aria-label="Log source">
          {SOURCES.map((s) => (
            <button
              key={s}
              type="button"
              role="tab"
              aria-selected={shown === s}
              aria-controls="local-log"
              title={s === 'runner' ? runner?.name : undefined}
              onClick={() => setSource(s)}
              className={clsx(
                'inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 text-caption font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-crimson-line mobile:h-11',
                shown === s ? 'bg-elev-2 text-fg' : 'text-muted hover:text-fg'
              )}
            >
              {label(s)}
              {unseen[s] > 0 && (
                <span className="font-mono text-micro tabular-nums text-warn">
                  {unseen[s]} {unseen[s] === 1 ? 'alert' : 'alerts'}
                </span>
              )}
            </button>
          ))}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1.5 border-b border-line px-3 py-2">
        <input
          type="search"
          aria-label="Filter log lines"
          placeholder="Filter lines…"
          autoComplete="off"
          spellCheck={false}
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          className="h-7 min-w-0 flex-1 rounded-md border border-line bg-card px-2.5 text-caption text-fg placeholder:text-dim focus:border-crimson-line focus:outline-none focus:ring-2 focus:ring-crimson-soft"
        />
        <Button size="sm" aria-label="Follow new lines" aria-pressed={follow} onClick={() => setFollow(!follow)}>
          {follow ? 'Following' : 'Follow'}
        </Button>
        <Button size="sm" disabled={!lines.length} onClick={copy}>
          {copied ? 'Copied' : 'Copy'}
        </Button>
      </div>
      <div
        ref={box}
        id="local-log"
        role="log"
        aria-label={`${label(shown)} log`}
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
          <LogLine key={i} line={line} />
        ))}
        {!lines.length && (
          <p className="px-4 font-sans text-caption text-dim">
            {q
              ? 'No lines match. Clear the filter to see everything.'
              : shown === 'runner'
                ? 'Nothing yet. A PrismML model’s output shows here once it starts.'
                : lemonadeExternal
                  ? 'Lemonade was started outside Cloth, so Cloth can’t read its output. Start it from Cloth to see its log here.'
                  : 'Nothing yet. Lemonade’s output shows here once it starts.'}
          </p>
        )}
      </div>
    </section>
  )
}
