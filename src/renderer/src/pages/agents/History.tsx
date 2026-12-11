import { useEffect, useState } from 'react'
import clsx from 'clsx'
import { ArrowCounterClockwise, CaretRight } from '@phosphor-icons/react'
import type { Agent, AgentSnapshot, AgentVersion } from '@shared/types'
import { api, useEvent } from '@/lib/api'
import { attempt } from '@/lib/store'
import { timeAgo } from '@/lib/format'
import { confirmAction } from '@/components/ui'

/** How many versions show before "Show all". */
const FIRST = 6

const LABELS: Record<string, string> = {
  name: 'Name',
  purpose: 'What it does',
  instructions: 'Instructions',
  model: 'Model',
  thinking: 'Reasoning',
  tier: 'Tier',
  look: 'Face',
  memory: 'Memory',
  fileAccess: 'Folder access',
  shell: 'Shell',
  autoApprove: 'Approvals',
  webEnabled: 'Web',
  knowledgeEnabled: 'Knowledge',
  collectionIds: 'Collections',
  skillsEnabled: 'Skills',
  skillsOff: 'Skills turned off',
  skillsAlways: 'Always-on skills',
  subagents: 'Handing off work',
  customTools: 'Custom tools',
  codeIntel: 'Code intelligence',
  imagesEnabled: 'Images',
  mcpServers: 'Servers',
  disabledTools: 'Tools turned off'
}
const label = (k: string) => LABELS[k] ?? k.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase())

const ACTIONS: Record<AgentVersion['action'], string> = {
  created: 'Created',
  saved: 'History starts',
  edited: 'Edited',
  'rolled back': 'Rolled back',
  deleted: 'Deleted',
  restored: 'Restored'
}

function who(v: AgentVersion): string {
  if (v.source === 'mcp') return `via ${v.by ?? 'an app'}`
  if (v.source === 'chat') return v.by ? `by a chat (${v.by})` : 'by a chat'
  if (v.source === 'file') return 'in its file'
  if (v.source === 'cloth') return ''
  return 'in Cloth'
}

/** A setting's value in a line: "Write", "Claude Opus 5.5", "On". */
function show(k: string, v: unknown): string {
  if (v === null || v === undefined) return k === 'model' ? "The chat's model" : k === 'thinking' ? "The chat's" : k === 'mcpServers' ? 'All' : 'None'
  if (typeof v === 'boolean') return v ? 'On' : 'Off'
  if (k === 'model' && typeof v === 'object') return (v as { modelId?: string }).modelId ?? 'A model'
  if (k === 'look') return 'Changed'
  if (Array.isArray(v)) return v.length ? v.join(', ') : 'None'
  if (typeof v === 'string') return v.length > 140 ? `${v.slice(0, 140)}…` : v || '(empty)'
  return JSON.stringify(v)
}

/** Lines removed and added between two texts (longest common subsequence), with a little context around each change. */
function lineDiff(a: string, b: string): { kind: ' ' | '-' | '+'; text: string }[] {
  const x = a.split('\n')
  const y = b.split('\n')
  // Long instructions: a plain before/after is enough.
  if (x.length * y.length > 250_000) return [...x.map((t) => ({ kind: '-' as const, text: t })), ...y.map((t) => ({ kind: '+' as const, text: t }))]
  const n = x.length
  const m = y.length
  const L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1))
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = x[i] === y[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1])
  const out: { kind: ' ' | '-' | '+'; text: string }[] = []
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (x[i] === y[j]) out.push({ kind: ' ', text: x[i++] }), j++
    else if (L[i + 1][j] >= L[i][j + 1]) out.push({ kind: '-', text: x[i++] })
    else out.push({ kind: '+', text: y[j++] })
  }
  while (i < n) out.push({ kind: '-', text: x[i++] })
  while (j < m) out.push({ kind: '+', text: y[j++] })
  // Keep two lines of context around changes.
  const near = out.map((_, k) => out.slice(Math.max(0, k - 2), k + 3).some((l) => l.kind !== ' '))
  const kept: typeof out = []
  out.forEach((l, k) => {
    if (near[k]) kept.push(l)
    else if (kept.at(-1)?.text !== '…' || kept.at(-1)?.kind !== ' ') kept.push({ kind: ' ', text: '…' })
  })
  return kept
}

function Change({ k, before, after }: { k: string; before: unknown; after: unknown }) {
  if ((k === 'instructions' || k === 'purpose') && typeof before === 'string' && typeof after === 'string') {
    return (
      <div className="grid gap-1">
        <span className="text-caption text-dim">{label(k)}</span>
        <pre className="max-h-[260px] overflow-auto rounded-lg border border-line bg-bg px-2.5 py-2 font-mono text-micro leading-relaxed">
          {lineDiff(before, after).map((l, i) => (
            <div key={i} className={clsx('whitespace-pre-wrap break-words', l.kind === '+' ? 'bg-ok/10 text-ok' : l.kind === '-' ? 'bg-danger/10 text-danger-hi' : 'text-dim')}>
              <span aria-hidden="true" className="select-none">{l.kind === ' ' ? '  ' : `${l.kind} `}</span>
              <span className="sr-only">{l.kind === '+' ? 'Added: ' : l.kind === '-' ? 'Removed: ' : ''}</span>
              {l.text || ' '}
            </div>
          ))}
        </pre>
      </div>
    )
  }
  return (
    <div className="grid grid-cols-[130px_minmax(0,1fr)] items-baseline gap-2 text-ui mobile:grid-cols-1">
      <span className="text-caption text-dim">{label(k)}</span>
      <span className="min-w-0 break-words">
        <span className="text-dim line-through decoration-line-strong">{show(k, before)}</span>
        <span aria-label="changed to" className="px-1.5 text-dim">
          →
        </span>
        <span>{show(k, after)}</span>
      </span>
    </div>
  )
}

/**
 * The agent's history: each version, who made it (here, a chat, an app through Cloth's MCP server, or its file) and
 * what it changed. A version opens to show the changes, and any earlier one can be rolled back to (as a new version).
 */
export function AgentHistory({ agent, onRolledBack }: { agent: Agent; onRolledBack(a: Agent): void }) {
  const [versions, setVersions] = useState<AgentVersion[] | null>(null)
  const [open, setOpen] = useState<number | null>(null)
  const [all, setAll] = useState(false)
  const load = () => void api.agents.history(agent.id).then(setVersions, () => setVersions([]))
  useEffect(load, [agent.id, agent.updatedAt]) // eslint-disable-line react-hooks/exhaustive-deps
  useEvent('agents', (e) => e.type === 'history' && e.agentId === agent.id && load())

  if (!versions) return null
  const latest = versions[0]?.version
  const shown = all ? versions : versions.slice(0, FIRST)
  const prevOf = (v: AgentVersion) => versions.find((x) => x.version === v.version - 1)?.snapshot

  const rollback = async (v: AgentVersion) => {
    const changes = latest ? versions[0].snapshot : null
    const differ = changes ? Object.keys(LABELS).filter((k) => JSON.stringify(changes[k as keyof AgentSnapshot] ?? null) !== JSON.stringify(v.snapshot[k as keyof AgentSnapshot] ?? null)).map(label) : []
    const ok = await confirmAction(
      `${differ.length ? `This puts back ${differ.slice(0, 4).join(', ').toLowerCase()}${differ.length > 4 ? ` and ${differ.length - 4} more` : ''} as they were. ` : ''}It is saved as a new version, so you can undo it the same way.`,
      { title: `Roll ${agent.name} back to version ${v.version}?`, confirmLabel: 'Roll back' }
    )
    if (!ok) return
    const a = await attempt(() => api.agents.rollback(agent.id, v.version))
    if (a) {
      setOpen(null)
      onRolledBack(a)
    }
  }

  return (
    <div className="overflow-hidden rounded-[12px] border border-line">
      <ol aria-label="Versions">
        {shown.map((v) => {
          const expanded = open === v.version
          const prev = prevOf(v)
          const canOpen = v.changes.length > 0 && !!prev
          const by = who(v)
          return (
            <li key={v.id} className="border-line [&+li]:border-t">
              <div className="flex items-start gap-2.5 px-3.5 py-2.5">
                <button
                  type="button"
                  onClick={() => canOpen && setOpen(expanded ? null : v.version)}
                  aria-expanded={canOpen ? expanded : undefined}
                  disabled={!canOpen}
                  className="flex min-w-0 flex-1 items-start gap-2.5 rounded-md text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-crimson-line disabled:cursor-default"
                >
                  <span aria-hidden="true" className={clsx('mt-[5px] flex shrink-0 text-dim transition-transform', expanded && 'rotate-90', !canOpen && 'invisible')}>
                    <CaretRight size={11} />
                  </span>
                  <span className="grid min-w-0 gap-0.5">
                    <span className="flex flex-wrap items-baseline gap-x-2 text-ui">
                      <span className="font-medium tabular-nums">v{v.version}</span>
                      <span className={clsx(v.action === 'deleted' ? 'text-danger-hi' : v.action === 'rolled back' || v.action === 'restored' ? 'text-info' : 'text-fg')}>
                        {ACTIONS[v.action]}
                        {by && <span className="text-muted"> {by}</span>}
                      </span>
                      <time dateTime={new Date(v.at).toISOString()} title={new Date(v.at).toLocaleString()} className="text-caption text-dim">
                        {timeAgo(v.at)}
                      </time>
                      {v.version === latest && <span className="rounded-full bg-elev-2 px-1.5 text-micro text-muted">Current</span>}
                    </span>
                    {(v.changes.length > 0 || v.note) && (
                      <span className="truncate text-caption text-dim">
                        {v.changes.length > 0 && `Changed ${v.changes.map(label).join(', ').toLowerCase()}`}
                        {v.changes.length > 0 && v.note && ' · '}
                        {v.note && <q>{v.note}</q>}
                      </span>
                    )}
                  </span>
                </button>
                {v.version !== latest && v.action !== 'deleted' && (
                  <button
                    type="button"
                    onClick={() => void rollback(v)}
                    aria-label={`Roll back to version ${v.version}`}
                    className="flex shrink-0 items-center gap-1.5 rounded-lg px-2 py-1 text-caption text-muted transition-colors hover:bg-elev-2 hover:text-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-crimson-line"
                  >
                    <ArrowCounterClockwise size={12} aria-hidden="true" />
                    Roll back
                  </button>
                )}
              </div>
              {expanded && prev && (
                <div className="grid gap-2.5 border-t border-line bg-panel/60 px-3.5 py-3 pl-[34px]">
                  {v.changes.map((k) => (
                    <Change key={k} k={k} before={prev[k as keyof AgentSnapshot]} after={v.snapshot[k as keyof AgentSnapshot]} />
                  ))}
                </div>
              )}
            </li>
          )
        })}
      </ol>
      {versions.length > FIRST && (
        <button type="button" onClick={() => setAll(!all)} className="w-full border-t border-line px-3.5 py-2 text-left text-caption text-muted hover:bg-elev-2 hover:text-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-crimson-line">
          {all ? 'Show fewer' : `Show all ${versions.length} versions`}
        </button>
      )}
    </div>
  )
}

