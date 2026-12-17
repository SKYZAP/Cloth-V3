import { useCallback, useEffect, useMemo, useState } from 'react'
import clsx from 'clsx'
import {
  ArrowLeft,
  CaretDown,
  CaretRight,
  CheckCircle,
  FileText,
  FolderSimple,
  GitBranch,
  Globe,
  PlugsConnected,
  PushPin,
  PushPinSlash,
  Swatches,
  TerminalWindow,
  WarningCircle,
  X
} from '@phosphor-icons/react'
import type { ChatSession, ChatSetup, McpClientStatus, UiMessage } from '@shared/types'
import type { PanelTab } from '@shared/panel-stack'
import { api, useEvent } from '@/lib/api'
import { useApp } from '@/lib/store'
import { chatAgents } from '@/lib/workbar'
import { useCapabilities, k } from './Setup'
import { openAgentRun, openPlan, openSwatchesTab } from './setupNav'

const NOOP_UPDATE = async () => undefined

interface ThreadOverviewProps {
  session: ChatSession
  messages: UiMessage[]
  gitChanges: number
  running: boolean
  pinned: boolean
  onPinToggle(): void
  onClose?(): void
  onOpenTab(tab: PanelTab): void
}

/**
 * Overview Concept #1 ("Atelier Floating Popover") implemented for both
 * floating HUD (`pinned={false}`) and docked Right Inspector tab (`pinned={true}`).
 */
export function ThreadOverview({
  session,
  messages,
  gitChanges,
  running,
  pinned,
  onPinToggle,
  onClose,
  onOpenTab
}: ThreadOverviewProps) {
  const [setup, setSetup] = useState<ChatSetup | null>(null)
  const [clients, setClients] = useState<McpClientStatus[]>([])
  const [slideSetup, setSlideSetup] = useState(false)
  const [sections, setSections] = useState({ subagents: true, tasks: false, artifacts: true })
  const [taskFilter, setTaskFilter] = useState<'all' | 'running' | 'done'>('all')
  const [seeAllArtifacts, setSeeAllArtifacts] = useState(false)

  const loadMeta = useCallback(() => {
    void api.chat.setup(session.id).then(setSetup, () => undefined)
    void api.mcp.clients().then(setClients, () => undefined)
  }, [session.id])

  useEffect(() => {
    loadMeta()
  }, [loadMeta, session.updatedAt])

  useEvent('mcpClients', loadMeta)

  const caps = useCapabilities(session, NOOP_UPDATE, setup)
  const mcpClientsCfg = useApp((s) => s.settings?.mcpClients)
  const clientName = (id: string) => mcpClientsCfg?.find((c) => c.id === id)?.name ?? id
  const runs = useMemo(() => chatAgents(messages).runs, [messages])

  const tasks = useMemo(() => {
    const out: { id: string; label: string; status: 'ok' | 'running' | 'error'; hasRun: boolean }[] = []
    for (const m of messages) {
      if (m.role !== 'assistant') continue
      for (const b of m.blocks) {
        if (b.type !== 'tool' || b.trace.name === 'todo_write') continue
        out.push({
          id: b.trace.id,
          label: b.trace.subagent?.description || b.trace.name,
          status: b.trace.status,
          hasRun: !!b.trace.subagent
        })
      }
    }
    return out.reverse()
  }, [messages])

  const filteredTasks = useMemo(
    () =>
      tasks.filter((t) =>
        taskFilter === 'all' ? true : taskFilter === 'running' ? t.status === 'running' : t.status !== 'running'
      ),
    [tasks, taskFilter]
  )
  const runningTasksCount = useMemo(() => tasks.filter((t) => t.status === 'running').length, [tasks])

  const artifacts = useMemo(() => {
    const out: { id: string; title: string; kind: 'swatch' | 'plan'; doc?: string }[] = []
    for (const m of messages) {
      if (m.role !== 'assistant') continue
      for (const b of m.blocks) {
        if (b.type !== 'tool') continue
        if (b.trace.swatch) {
          out.push({ id: b.trace.id, title: b.trace.swatch.title || 'Preview swatch', kind: 'swatch' })
        }
        if (b.trace.plan) {
          out.push({
            id: `${b.trace.id}-plan`,
            title: b.trace.plan.title || 'Plan',
            kind: 'plan',
            doc: b.trace.plan.file
          })
        }
      }
    }
    return out.reverse()
  }, [messages])

  const visibleArtifacts = seeAllArtifacts ? artifacts : artifacts.slice(0, 4)

  const openAndDismiss = (tab: PanelTab) => {
    onOpenTab(tab)
    if (!pinned) onClose?.()
  }

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden text-fg" aria-label="Thread Overview">
      {/* Header */}
      <div className="flex shrink-0 items-center justify-between border-b border-line px-3 py-2.5">
        <div className="flex items-center gap-2">
          <h2 className="text-[12.5px] font-semibold tracking-tight text-fg">Overview</h2>
          {running && (
            <>
              <span
                aria-hidden="true"
                className="h-1.5 w-1.5 animate-pulse rounded-full bg-agent shadow-[0_0_8px_var(--color-agent)] motion-reduce:animate-none"
              />
              <span className="sr-only">Agent running</span>
            </>
          )}
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onPinToggle}
            aria-pressed={pinned}
            title={pinned ? 'Unpin back to floating Overview' : 'Pin Overview to Right Sidebar'}
            className={clsx(
              'inline-flex h-6 items-center gap-1 rounded-md border px-2 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line',
              pinned
                ? 'border-line-strong bg-white/[0.08] text-fg'
                : 'border-line bg-white/[0.03] text-muted hover:border-line-strong hover:bg-white/[0.07] hover:text-fg'
            )}
          >
            {pinned ? <PushPinSlash size={12} aria-hidden="true" /> : <PushPin size={12} aria-hidden="true" />}
            <span>{pinned ? 'Unpin' : 'Pin'}</span>
          </button>
          {!pinned && onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Overview"
              title="Close Overview"
              className="flex h-6 w-6 items-center justify-center rounded-md text-dim transition-colors hover:bg-white/[0.08] hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line"
            >
              <X size={13} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {/* 2-Pane Slide Viewport */}
      <div className="min-h-0 flex-1 overflow-hidden">
        <div
          className={clsx(
            'flex h-full w-[200%] transition-transform duration-200 ease-out motion-reduce:transition-none',
            slideSetup && '-translate-x-1/2'
          )}
        >
          {/* Pane 0: Main Overview */}
          <div className="flex h-full w-1/2 shrink-0 flex-col gap-2 overflow-y-auto overscroll-contain p-2.5 [&>*]:shrink-0">
            {/* Review Card */}
            <button
              type="button"
              onClick={() => openAndDismiss('git')}
              className="flex w-full flex-col gap-1.5 rounded-[10px] border border-line bg-white/[0.03] px-2.5 py-2 text-left transition-colors hover:border-line-strong hover:bg-white/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line"
            >
              <div className="flex items-center justify-between text-[12.5px] font-medium">
                <span className="inline-flex items-center gap-2 text-fg">
                  <GitBranch size={14} className="text-muted" aria-hidden="true" />
                  <span>Review</span>
                </span>
                <span className="font-mono text-[11.5px] tabular-nums">
                  {gitChanges > 0 ? (
                    <span className="text-ok">±{gitChanges} files</span>
                  ) : (
                    <span className="text-dim">Clean</span>
                  )}
                </span>
              </div>
              <div className="flex h-[3px] w-full overflow-hidden rounded-full bg-white/[0.08]" aria-hidden="true">
                <span
                  className={clsx('h-full transition-all', gitChanges > 0 ? 'w-[72%] bg-ok' : 'w-full bg-white/15')}
                />
                {gitChanges > 0 && <span className="h-full w-[28%] bg-crimson-hi" />}
              </div>
            </button>

            {/* Quick Navigation Stack */}
            <div className="overflow-hidden rounded-[10px] border border-line bg-white/[0.02]">
              <button
                type="button"
                onClick={() => openAndDismiss('files')}
                className="flex w-full items-center justify-between border-b border-line px-2.5 py-2 text-left text-[12.5px] text-muted transition-colors hover:bg-white/[0.05] hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-crimson-line"
              >
                <span className="inline-flex items-center gap-2">
                  <FolderSimple size={14} aria-hidden="true" />
                  <span>Files</span>
                </span>
                <span className="font-mono text-[10.5px] tabular-nums text-dim">
                  {session.workspace ? (gitChanges > 0 ? `${gitChanges} changed` : 'workspace') : 'none'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => openAndDismiss('terminal')}
                className="flex w-full items-center justify-between border-b border-line px-2.5 py-2 text-left text-[12.5px] text-muted transition-colors hover:bg-white/[0.05] hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-crimson-line"
              >
                <span className="inline-flex items-center gap-2">
                  <TerminalWindow size={14} aria-hidden="true" />
                  <span>Terminal</span>
                </span>
                <span className="font-mono text-[10.5px] text-dim">shell</span>
              </button>
              <button
                type="button"
                onClick={() => openAndDismiss('swatches')}
                className="flex w-full items-center justify-between border-b border-line px-2.5 py-2 text-left text-[12.5px] text-muted transition-colors hover:bg-white/[0.05] hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-crimson-line"
              >
                <span className="inline-flex items-center gap-2">
                  <Globe size={14} aria-hidden="true" />
                  <span>Browser · Preview</span>
                </span>
                <span className="font-mono text-[10.5px] text-dim">swatches</span>
              </button>
              <button
                type="button"
                onClick={() => setSlideSetup(true)}
                className="flex w-full items-center justify-between px-2.5 py-2 text-left text-[12.5px] text-muted transition-colors hover:bg-white/[0.05] hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-crimson-line"
              >
                <span className="inline-flex items-center gap-2">
                  <PlugsConnected size={14} aria-hidden="true" />
                  <span>Setup / Extensions</span>
                </span>
                <span className="inline-flex items-center gap-1 font-mono text-[10.5px] tabular-nums text-dim">
                  <span>{setup ? `${k(caps.total)} tok` : '…'}</span>
                  <CaretRight size={11} aria-hidden="true" />
                </span>
              </button>
            </div>

            {/* Subagents Accordion */}
            <div className="overflow-hidden rounded-[10px] border border-line bg-white/[0.02]">
              <button
                type="button"
                aria-expanded={sections.subagents}
                onClick={() => setSections((s) => ({ ...s, subagents: !s.subagents }))}
                className="flex w-full items-center justify-between px-2.5 py-2 text-left text-[12px] font-medium text-fg transition-colors hover:bg-white/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-crimson-line"
              >
                <span className="inline-flex items-center gap-2">
                  <span>Subagents</span>
                  <span className="rounded-full border border-line bg-elev px-1.5 font-mono text-[10.5px] tabular-nums text-muted">
                    {runs.length}
                  </span>
                </span>
                {sections.subagents ? (
                  <CaretDown size={11} className="text-dim" aria-hidden="true" />
                ) : (
                  <CaretRight size={11} className="text-dim" aria-hidden="true" />
                )}
              </button>
              {sections.subagents && (
                <div className="flex flex-col gap-0.5 border-t border-line p-1.5">
                  {runs.length === 0 ? (
                    <div className="px-2 py-1.5 text-[11.5px] text-dim">No subagent runs yet</div>
                  ) : (
                    runs.map((r) => (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() => {
                          openAgentRun(r.cardId)
                          if (!pinned) onClose?.()
                        }}
                        className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1 text-left text-[12px] text-muted transition-colors hover:bg-white/[0.05] hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line"
                      >
                        <span className="inline-flex min-w-0 items-center gap-1.5">
                          <span
                            aria-hidden="true"
                            className={clsx(
                              'h-1.5 w-1.5 shrink-0 rounded-full',
                              r.status === 'running'
                                ? 'bg-agent'
                                : r.status === 'failed'
                                  ? 'bg-danger'
                                  : 'bg-ok'
                            )}
                          />
                          <span className="truncate text-fg">{r.description || r.name}</span>
                        </span>
                        <span className="inline-flex shrink-0 items-center gap-1.5 font-mono text-[10.5px] tabular-nums text-dim">
                          <span>{r.status}</span>
                          {r.cost > 0 && <span>${r.cost.toFixed(2)}</span>}
                        </span>
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>

            {/* Background Tasks Accordion */}
            <div className="overflow-hidden rounded-[10px] border border-line bg-white/[0.02]">
              <button
                type="button"
                aria-expanded={sections.tasks}
                onClick={() => setSections((s) => ({ ...s, tasks: !s.tasks }))}
                className="flex w-full items-center justify-between px-2.5 py-2 text-left text-[12px] font-medium text-fg transition-colors hover:bg-white/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-crimson-line"
              >
                <span className="inline-flex items-center gap-2">
                  <span>Background Tasks</span>
                  <span className="rounded-full border border-line bg-elev px-1.5 font-mono text-[10.5px] tabular-nums text-muted">
                    {tasks.length}
                  </span>
                </span>
                <span className="font-mono text-[10.5px] tabular-nums text-dim">{runningTasksCount} live</span>
              </button>
              {sections.tasks && (
                <div className="flex flex-col gap-1 border-t border-line p-1.5">
                  <div className="flex gap-1 px-1 pb-0.5" role="group" aria-label="Filter background tasks">
                    {(['all', 'running', 'done'] as const).map((f) => (
                      <button
                        key={f}
                        type="button"
                        aria-pressed={taskFilter === f}
                        onClick={() => setTaskFilter(f)}
                        className={clsx(
                          'rounded-md border px-2 py-0.5 text-[11px] capitalize transition-colors',
                          taskFilter === f
                            ? 'border-line-strong bg-fg font-medium text-bg'
                            : 'border-line bg-elev-2 text-muted hover:text-fg'
                        )}
                      >
                        {f}
                      </button>
                    ))}
                  </div>
                  {filteredTasks.length === 0 ? (
                    <div className="px-2 py-1.5 text-[11.5px] text-dim">No matching tasks</div>
                  ) : (
                    filteredTasks.slice(0, 8).map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => {
                          if (t.hasRun) openAgentRun(t.id)
                          else onOpenTab('agents')
                          if (!pinned) onClose?.()
                        }}
                        className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1 text-left text-[12px] text-muted transition-colors hover:bg-white/[0.05] hover:text-fg"
                      >
                        <span className="truncate">{t.label}</span>
                        <span className="shrink-0 font-mono text-[10.5px] text-dim">
                          {t.status === 'running' ? 'live' : t.status === 'error' ? 'err' : 'ok'}
                        </span>
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>

            {/* Artifacts Accordion */}
            <div className="overflow-hidden rounded-[10px] border border-line bg-white/[0.02]">
              <button
                type="button"
                aria-expanded={sections.artifacts}
                onClick={() => setSections((s) => ({ ...s, artifacts: !s.artifacts }))}
                className="flex w-full items-center justify-between px-2.5 py-2 text-left text-[12px] font-medium text-fg transition-colors hover:bg-white/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-crimson-line"
              >
                <span className="inline-flex items-center gap-2">
                  <span>Artifacts</span>
                  <span className="rounded-full border border-line bg-elev px-1.5 font-mono text-[10.5px] tabular-nums text-muted">
                    {artifacts.length}
                  </span>
                </span>
                {sections.artifacts ? (
                  <CaretDown size={11} className="text-dim" aria-hidden="true" />
                ) : (
                  <CaretRight size={11} className="text-dim" aria-hidden="true" />
                )}
              </button>
              {sections.artifacts && (
                <div className="flex flex-col gap-0.5 border-t border-line p-1.5">
                  {artifacts.length === 0 ? (
                    <div className="px-2 py-1.5 text-[11.5px] text-dim">No artifacts yet</div>
                  ) : (
                    <>
                      {visibleArtifacts.map((art) => (
                        <button
                          key={art.id}
                          type="button"
                          onClick={() => {
                            if (art.kind === 'swatch') openSwatchesTab()
                            else if (art.doc) openPlan(art.doc)
                            else onOpenTab('spec')
                            if (!pinned) onClose?.()
                          }}
                          className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-[12px] text-muted transition-colors hover:bg-white/[0.05] hover:text-fg"
                        >
                          {art.kind === 'swatch' ? (
                            <Swatches size={13} className="shrink-0 text-dim" aria-hidden="true" />
                          ) : (
                            <FileText size={13} className="shrink-0 text-dim" aria-hidden="true" />
                          )}
                          <span className="truncate">{art.title}</span>
                        </button>
                      ))}
                      {artifacts.length > 4 && (
                        <button
                          type="button"
                          onClick={() => setSeeAllArtifacts((s) => !s)}
                          className="rounded-md px-2 py-1 text-left text-[11.5px] text-dim transition-colors hover:bg-white/[0.05] hover:text-fg"
                        >
                          {seeAllArtifacts ? 'Show less' : `See all (${artifacts.length})`}
                        </button>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Pane 1: Setup & Extensions Snapshot */}
          <div className="flex h-full w-1/2 shrink-0 flex-col gap-2 overflow-y-auto overscroll-contain p-2.5 [&>*]:shrink-0">
            <button
              type="button"
              onClick={() => setSlideSetup(false)}
              className="flex w-full items-center gap-2 rounded-lg border border-line bg-white/[0.03] px-2.5 py-2 text-left text-[12px] font-medium text-fg transition-colors hover:border-line-strong hover:bg-white/[0.06]"
            >
              <ArrowLeft size={13} aria-hidden="true" />
              <span>Back to Overview</span>
            </button>

            <div className="px-0.5 pt-1 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-dim">
              Setup &amp; Extensions Snapshot
            </div>

            <div className="rounded-[10px] border border-line bg-elev p-2.5">
              <div className="flex items-center justify-between text-[12px] font-semibold text-fg">
                <span>Added to each request</span>
                <span className="font-mono text-[11.5px] tabular-nums">{setup ? `${k(caps.total)} tok` : '…'}</span>
              </div>
              <div className="mt-1 font-mono text-[11px] tabular-nums text-muted">
                MCP {k(caps.parts.servers)} · Skills {k(caps.parts.skills)} · Tools {k(caps.parts.builtin)} · Knowledge {k(caps.parts.knowledge)}
              </div>
            </div>

            <div className="overflow-hidden rounded-[10px] border border-line bg-white/[0.02]">
              {clients.length === 0 ? (
                <div className="px-2.5 py-2 text-[11.5px] text-dim">No MCP servers configured</div>
              ) : (
                clients.map((c) => (
                  <div
                    key={c.id}
                    className="flex items-center justify-between border-b border-line px-2.5 py-1.5 text-[11.5px] last:border-b-0"
                  >
                    <span className="truncate text-fg">{clientName(c.id)}</span>
                    <span className="inline-flex items-center gap-1 font-mono text-[10.5px] text-muted">
                      {c.state === 'ready' ? (
                        <CheckCircle size={12} className="text-ok" aria-hidden="true" />
                      ) : c.state === 'error' ? (
                        <WarningCircle size={12} className="text-danger" aria-hidden="true" />
                      ) : null}
                      <span>{c.state}</span>
                    </span>
                  </div>
                ))
              )}
            </div>

            <button
              type="button"
              onClick={() => openAndDismiss('setup')}
              className="self-start rounded-lg border border-line-strong bg-elev-2 px-3 py-1.5 text-[11.5px] font-medium text-fg transition-colors hover:bg-hover"
            >
              Open Full Setup Bento →
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
