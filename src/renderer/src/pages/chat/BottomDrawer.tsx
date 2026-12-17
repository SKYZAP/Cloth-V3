import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import clsx from 'clsx'
import { Cpu, PlugsConnected, TerminalWindow, X } from '@phosphor-icons/react'
import type { ChatSession, McpCallLog, McpStatus } from '@shared/types'
import { api, useEvent } from '@/lib/api'
import { useHarness, type BottomDrawerTab } from '@/lib/harness'
import { duration, preview } from '@/lib/format'

const Terminals = lazy(() => import('./Terminals').then((m) => ({ default: m.Terminals })))

const clock = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' })

/**
 * Collapsible worktree-scoped Bottom Drawer (Ctrl+` or ⌘J).
 * Hosts persistent xterm.js Terminals alongside live Local Models (Lemonade) logs and MCP Calls.
 */
export function BottomDrawer({
  session,
  onPickFolder
}: {
  session: ChatSession
  onPickFolder(): void
}) {
  const open = useHarness((s) => s.bottomOpen)
  const height = useHarness((s) => s.bottomHeight)
  const tab = useHarness((s) => s.bottomTab)
  const setOpen = useHarness((s) => s.setBottomOpen)
  const setHeight = useHarness((s) => s.setBottomHeight)
  const setTab = useHarness((s) => s.setBottomTab)

  const [terminalMounted, setTerminalMounted] = useState(open && tab === 'terminal')
  useEffect(() => {
    if (open && tab === 'terminal' && !terminalMounted) setTerminalMounted(true)
  }, [open, tab, terminalMounted])

  const drag = useRef<{ y: number; h: number } | null>(null)

  const branchLabel = session.worktree?.branch || (session.workspace ? session.workspace.split(/[\\/]/).pop() : null)

  return (
    <section
      aria-label="Worktree terminal and logs"
      className={clsx(
        'relative shrink-0 flex-col border-t border-line bg-elev',
        open ? 'flex' : 'hidden'
      )}
      style={open ? { height } : undefined}
    >
      {/* Top drag-resize handle */}
      <div
        role="separator"
        aria-orientation="horizontal"
        title="Drag to resize · double-click to reset"
        className="absolute inset-x-0 -top-1 z-20 h-2 cursor-row-resize hover:bg-crimson-line/40"
        onPointerDown={(e) => {
          drag.current = { y: e.clientY, h: height }
          e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onPointerMove={(e) => {
          if (!drag.current) return
          const max = Math.floor(window.innerHeight * 0.55)
          setHeight(Math.max(140, Math.min(max, drag.current.h - (e.clientY - drag.current.y))))
        }}
        onPointerUp={() => {
          drag.current = null
        }}
        onDoubleClick={() => setHeight(220)}
      />

      {/* Drawer header tabs */}
      <div className="flex h-8 shrink-0 items-center justify-between gap-2 border-b border-line px-3">
        <div role="tablist" aria-label="Bottom drawer tabs" className="flex items-center gap-1 overflow-x-auto">
          {(
            [
              { id: 'terminal', label: branchLabel ? `Terminal · ${branchLabel}` : 'Terminal', icon: TerminalWindow },
              { id: 'local-logs', label: 'Local Models Log', icon: Cpu },
              { id: 'mcp', label: 'MCP Calls', icon: PlugsConnected }
            ] as { id: BottomDrawerTab; label: string; icon: typeof TerminalWindow }[]
          ).map((t) => {
            const active = tab === t.id
            const Icon = t.icon
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(t.id)}
                className={clsx(
                  'flex h-6 items-center gap-1.5 whitespace-nowrap rounded px-2 text-caption transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line',
                  active ? 'bg-white/[0.1] font-medium text-fg' : 'text-dim hover:bg-white/[0.04] hover:text-fg'
                )}
              >
                <Icon size={13} weight={active ? 'fill' : 'regular'} className="shrink-0" />
                <span>{t.label}</span>
              </button>
            )
          })}
        </div>
        <button
          type="button"
          onClick={() => setOpen(false)}
          aria-label="Close terminal drawer"
          title="Close (Ctrl+`)"
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-dim transition-colors hover:bg-elev hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line"
        >
          <X size={13} />
        </button>
      </div>

      {/* Tab bodies: Terminal stays mounted once opened so running shells survive tab switches & hides */}
      <div className="relative min-h-0 flex-1 overflow-hidden bg-bg">
        {terminalMounted && (
          <div className={clsx('absolute inset-0', !(open && tab === 'terminal') && 'invisible pointer-events-none')}>
            <Suspense fallback={null}>
              <Terminals
                sessionId={session.id}
                visible={open && tab === 'terminal'}
                hasFolder={!!session.workspace}
                container={!!session.container}
                onPickFolder={onPickFolder}
              />
            </Suspense>
          </div>
        )}
        {open && tab === 'local-logs' && <LocalLogsPane />}
        {open && tab === 'mcp' && <McpCallsPane />}
      </div>
    </section>
  )
}

function LocalLogsPane() {
  const [lines, setLines] = useState<string[]>([])
  const [status, setStatus] = useState<string>('Checking Lemonade Server…')
  const boxRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let live = true
    void api.lemonade
      .status()
      .then((s) => {
        if (!live) return
        setStatus(s.state === 'running' ? `Lemonade Server · port ${s.port}${s.loadedModels.length ? ` · ${s.loadedModels.length} loaded` : ''}` : s.installed ? 'Lemonade Server stopped' : 'Lemonade Server not installed')
      })
      .catch(() => live && setStatus('Local server unavailable'))
    void api.lemonade
      .logs()
      .then((l) => live && setLines(l.slice(-400)))
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [])

  useEvent('lemonade', (e) => {
    if (e.type === 'log') setLines((cur) => cur.concat(e.lines).slice(-400))
    if (e.type === 'status') {
      const s = e.status
      setStatus(s.state === 'running' ? `Lemonade Server · port ${s.port}${s.loadedModels.length ? ` · ${s.loadedModels.length} loaded` : ''}` : s.installed ? 'Lemonade Server stopped' : 'Lemonade Server not installed')
    }
  })

  useEffect(() => {
    if (boxRef.current) boxRef.current.scrollTop = boxRef.current.scrollHeight
  }, [lines.length])

  return (
    <div ref={boxRef} className="h-full overflow-y-auto p-3 font-mono text-caption leading-relaxed text-muted">
      <div className="mb-1.5 text-micro text-dim">{status}</div>
      {lines.length === 0 ? (
        <div className="text-dim">No server log output yet. Start Lemonade Server from Models › Local to stream logs here.</div>
      ) : (
        lines.map((line, i) => (
          <div key={i} className={clsx('whitespace-pre-wrap break-all', /error|fatal|failed/i.test(line) ? 'text-danger-hi' : /warn/i.test(line) ? 'text-warn' : 'text-muted')}>
            {line}
          </div>
        ))
      )}
    </div>
  )
}

function McpCallsPane() {
  const [status, setStatus] = useState<McpStatus | null>(null)
  const [outCalls, setOutCalls] = useState<McpCallLog[]>([])

  useEffect(() => {
    let live = true
    void api.mcp.status().then((s) => live && setStatus(s), () => undefined)
    void api.mcp.externalCalls().then((c) => live && setOutCalls(c), () => undefined)
    return () => {
      live = false
    }
  }, [])

  useEvent('mcp', setStatus)
  useEvent('mcpCalls', (c) => setOutCalls((list) => [c, ...list].slice(0, 50)))

  const calls = useMemo(
    () => [...(status?.recent ?? []).map((c) => ({ ...c, direction: 'in' as const })), ...outCalls].sort((a, b) => b.at - a.at).slice(0, 50),
    [status?.recent, outCalls]
  )

  return (
    <div className="h-full overflow-y-auto p-3 font-mono text-caption leading-relaxed">
      {calls.length === 0 ? (
        <div className="text-dim">No MCP tool calls recorded in this session yet.</div>
      ) : (
        <div className="space-y-1">
          {calls.map((c, i) => (
            <div key={`${c.at}-${i}`} className="flex items-center gap-3 text-caption">
              <span className="shrink-0 tabular-nums text-dim">{clock.format(c.at)}</span>
              <span className="shrink-0 text-muted">{c.direction === 'out' ? `out → ${c.peer ?? 'server'}` : `in ← ${c.peer ?? 'app'}`}</span>
              <span className="min-w-0 flex-1 truncate text-fg">
                {c.tool} <span className="text-dim">{c.error ?? preview(c.args, 100)}</span>
              </span>
              <span className="shrink-0 tabular-nums text-dim">{duration(c.durationMs)}</span>
              <span className={clsx('shrink-0', c.ok ? 'text-ok' : 'text-danger-hi')}>{c.ok ? 'ok' : 'err'}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
