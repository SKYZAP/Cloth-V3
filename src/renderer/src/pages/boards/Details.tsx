import { useEffect, useState } from 'react'
import clsx from 'clsx'
import { ArrowCounterClockwise, ArrowSquareOut, GitPullRequest, PencilSimple } from '@phosphor-icons/react'
import type { BoardTicket, Detail, TicketDetails, TicketDetailsEdit } from '@shared/boards'
import { api } from '@/lib/api'
import { attempt } from '@/lib/store'
import { Button, IconButton, Spinner, Textarea, confirmAction } from '@/components/ui'
import { ConfidenceMark } from './HoloCard'

type ListKey = 'acceptance' | 'specs' | 'files'

const SOURCE: Record<Detail<unknown>['source'], { label: string; className: string }> = {
  tracker: { label: 'From the ticket', className: 'text-dim' },
  inferred: { label: 'Inferred', className: 'text-skill' },
  you: { label: 'Edited by you', className: 'text-crimson-text' }
}

function Source({ d }: { d: Detail<unknown> }) {
  const s = SOURCE[d.source]
  return (
    <span className={clsx('text-micro', s.className)} title={d.from ? `Inferred from ${d.from}` : undefined}>
      {s.label}
      {d.source === 'inferred' && d.from ? ` from ${d.from}` : ''}
    </span>
  )
}

/**
 * What's known about a ticket: the tracker's details, the gaps Cloth inferred from the code folder (criteria,
 * earlier specs, likely files), each marked with where it came from. Edit any list; Reset goes back to the
 * tracker's or the inferred one. The requirements agent starts from these.
 */
export function TicketDetailsBox({ ticket: t, editable }: { ticket: BoardTicket; editable: boolean }) {
  const [d, setD] = useState<TicketDetails | null>(null)
  const [editing, setEditing] = useState<ListKey | null>(null)
  const [draft, setDraft] = useState('')
  // Reload when the agents change the requirements or the goal.
  const stamp = `${t.pipeline?.requirements.length ?? 0}:${t.pipeline?.goal ?? ''}:${t.description.length}`
  useEffect(() => {
    let live = true
    void api.boards.details(t.id).then((x) => live && setD(x), () => undefined)
    return () => {
      live = false
    }
  }, [t.id, stamp])

  if (!d) return <div className="flex justify-center py-3"><Spinner /></div>
  const save = async (edit: TicketDetailsEdit) => {
    const next = await attempt(() => api.boards.editDetails(t.id, edit))
    if (next) setD(next)
    setEditing(null)
  }
  const rows: { key: ListKey; label: string; empty: string; mono?: boolean }[] = [
    { key: 'acceptance', label: 'Acceptance criteria', empty: 'None yet: the requirements agent writes them.' },
    { key: 'specs', label: 'Earlier specs', empty: 'No earlier spec on the same subject.', mono: true },
    { key: 'files', label: 'Likely files', empty: 'No file names match the ticket.', mono: true }
  ]
  return (
    <div className="divide-y divide-line rounded-[10px] border border-line bg-card">
      {rows.map((r) => {
        const detail = d[r.key]
        return (
          <div key={r.key} className="group px-3 py-2.5">
            <div className="mb-1 flex items-center gap-2">
              <span className="text-caption font-medium text-muted">{r.label}</span>
              <Source d={detail} />
              {editable && editing !== r.key && (
                <span className="ml-auto flex items-center gap-0.5 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100">
                  {detail.source === 'you' && (
                    <IconButton aria-label={`Reset ${r.label.toLowerCase()}`} title="Go back to the ticket's or the inferred one" onClick={async () => {
                        if (!(await confirmAction(`Your edits to ${r.label.toLowerCase()} are discarded, and the list goes back to the ticket's or the inferred one.`, { title: `Reset ${r.label.toLowerCase()}?`, confirmLabel: 'Reset', danger: true }))) return
                        void save({ [r.key]: null } as unknown as TicketDetailsEdit)
                      }}>
                      <ArrowCounterClockwise size={13} />
                    </IconButton>
                  )}
                  <IconButton aria-label={`Edit ${r.label.toLowerCase()}`} title="Edit" onClick={() => { setDraft(detail.value.join('\n')); setEditing(r.key) }}>
                    <PencilSimple size={13} />
                  </IconButton>
                </span>
              )}
            </div>
            {editing === r.key ? (
              <div className="grid gap-2">
                <Textarea aria-label={r.label} rows={Math.min(8, Math.max(3, detail.value.length + 1))} value={draft} onChange={(e) => setDraft(e.target.value)} autoFocus className={clsx(r.mono && 'font-mono text-caption')} />
                <div className="flex items-center gap-1.5">
                  <span className="text-micro text-dim">One per line.</span>
                  <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setEditing(null)}>Cancel</Button>
                  <Button size="sm" variant="primary" onClick={() => void save({ [r.key]: draft.split('\n').map((x) => x.trim()).filter(Boolean) })}>Save</Button>
                </div>
              </div>
            ) : detail.value.length ? (
              <ul className={clsx('grid gap-1 pl-4 leading-relaxed text-muted', r.mono ? 'list-none pl-0 font-mono text-caption' : 'list-disc')}>
                {detail.value.map((v, i) => (
                  <li key={`${i}:${v}`} className="[overflow-wrap:anywhere]">{v}</li>
                ))}
              </ul>
            ) : (
              <div className="text-caption text-dim">{r.empty}</div>
            )}
          </div>
        )
      })}
      {d.links.value.length > 0 && (
        <div className="px-3 py-2.5">
          <div className="mb-1 flex items-center gap-2">
            <span className="text-caption font-medium text-muted">Links</span>
            <Source d={d.links} />
          </div>
          <ul className="grid gap-1">
            {d.links.value.map((l) => (
              <li key={l}>
                <button type="button" onClick={() => void api.app.openExternal(l)} className="flex max-w-full items-center gap-1.5 text-left text-caption text-crimson-text hover:underline">
                  <ArrowSquareOut size={12} className="shrink-0" />
                  <span className="truncate">{l.replace(/^https?:\/\//, '')}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

/** A pull request someone else opened for the ticket (its title or branch names the key): checks and review. */
export function LinkedPrBox({ ticket: t }: { ticket: BoardTicket }) {
  const pr = t.linkedPr
  if (!pr) return null
  return (
    <div className="grid gap-2 rounded-[10px] border border-line bg-card px-3 py-2.5">
      <div className="flex min-w-0 items-center gap-2">
        <GitPullRequest size={15} className="shrink-0 text-ok" />
        <span className="min-w-0 flex-1 truncate text-ui text-fg" title={pr.title}>#{pr.number} {pr.title}</span>
        <Button size="sm" variant="outline" onClick={() => void api.app.openExternal(pr.url)}>Open</Button>
      </div>
      <div className="flex flex-wrap gap-1.5 text-caption text-dim">
        <span className="font-mono">{pr.branch}</span>
        {pr.draft && <span>· Draft</span>}
        <span>· {pr.checks === 'fail' ? `Checks failed${pr.failing?.length ? `: ${pr.failing.slice(0, 3).join(', ')}` : ''}` : pr.checks === 'pending' ? 'Checks running' : pr.checks === 'pass' ? 'Checks pass' : 'No checks'}</span>
        <span>· {pr.review === 'approved' ? 'Approved' : pr.review === 'changes' ? 'Changes requested' : pr.review === 'pending' ? 'Review requested' : 'No review yet'}</span>
      </div>
      <p className="text-caption text-dim">Linked because its title or branch names {t.key}. Hand the ticket to agents to have them build their own PR instead.</p>
    </div>
  )
}

/** The merge confidence of the agents' PR, when it has been scored. */
export function ConfidenceRow({ ticket: t, onOpen }: { ticket: BoardTicket; onOpen?(): void }) {
  const c = t.pipeline?.pr?.confidence
  if (!c) return null
  return (
    <div className="flex items-center gap-2 rounded-[10px] border border-line bg-card px-3 py-2.5 text-caption text-muted">
      <ConfidenceMark c={c} />
      <span className="flex-1">Merge confidence {c.score}/100, {c.verdict}.</span>
      {onOpen && c.signals && <Button size="sm" variant="ghost" onClick={onOpen}>See what cost points</Button>}
    </div>
  )
}
