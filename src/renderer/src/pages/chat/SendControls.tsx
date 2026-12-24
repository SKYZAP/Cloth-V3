import { ArrowUp, ArrowBendDownRight, ClockCountdown, Paperclip, PencilSimple, X } from '@phosphor-icons/react'
import type { PendingNudge } from '@shared/types'
import { type QueuedMessage } from '@/lib/queue'

export function Key({ children }: { children: React.ReactNode }) {
  return <kbd className="rounded border border-b-2 border-line-strong px-1 font-mono text-micro text-muted">{children}</kbd>
}

export const NO_QUEUE: QueuedMessage[] = []
export const NO_NUDGES: PendingNudge[] = []

export function NudgeList({ items, approving, onRemove }: { items: PendingNudge[]; approving: boolean; onRemove(n: PendingNudge): void }) {
  if (!items.length) return null
  return (
    <ul aria-label="Added messages" className="flex flex-col gap-1 border-b border-line px-2.5 pb-2 pt-2.5">
      {items.map((n) => (
        <li key={n.id} className="flex min-w-0 items-center gap-2 rounded-[10px] bg-elev py-1 pl-2.5 pr-1 text-ui">
          <ArrowBendDownRight size={14} className="shrink-0 text-crimson-hi" aria-hidden="true" />
          <span className="shrink-0 text-dim" title={approving ? 'Cloth reads it once you answer what it asked and its step ends' : 'Cloth reads it when its current step ends'}>
            {approving ? 'Read after your answer' : 'Read after this step'}
          </span>
          <span className="min-w-0 flex-1 truncate text-fg" title={n.text}>
            {n.text || `${n.attachments} file${n.attachments === 1 ? '' : 's'}`}
          </span>
          {n.attachments > 0 && n.text && (
            <span className="flex shrink-0 items-center gap-0.5 text-caption text-dim">
              <Paperclip size={12} aria-hidden="true" />
              {n.attachments}
            </span>
          )}
          <button type="button" onClick={() => onRemove(n)} aria-label="Take back the message" title="Take back" className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] text-dim hover:bg-elev-2 hover:text-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-crimson-hi">
            <X size={14} />
          </button>
        </li>
      ))}
    </ul>
  )
}

export function QueuedList({ items, running, onSendNow, onEdit, onRemove }: { items: QueuedMessage[]; running: boolean; onSendNow(m: QueuedMessage): void; onEdit(m: QueuedMessage): void; onRemove(m: QueuedMessage): void }) {
  if (!items.length) return null
  return (
    <ul aria-label="Queued messages" className="flex flex-col gap-1 border-b border-line px-2.5 pb-2 pt-2.5">
      {items.map((m, i) => (
        <li key={m.id} className="flex min-w-0 items-center gap-2 rounded-[10px] bg-elev py-1 pl-2.5 pr-1 text-ui">
          <ClockCountdown size={14} className="shrink-0 text-dim" aria-hidden="true" />
          <span className="shrink-0 text-dim">{i === 0 ? (running ? 'Next' : 'Sending') : `Queued ${i + 1}`}</span>
          <span className="min-w-0 flex-1 truncate text-fg" title={m.text}>
            {m.text || `${m.attachments.length} file${m.attachments.length === 1 ? '' : 's'}`}
          </span>
          {m.attachments.length > 0 && m.text && (
            <span className="flex shrink-0 items-center gap-0.5 text-caption text-dim" title={m.attachments.map((a) => a.name).join(', ')}>
              <Paperclip size={12} aria-hidden="true" />
              {m.attachments.length}
            </span>
          )}
          <button
            type="button"
            onClick={() => onSendNow(m)}
            title={running ? 'Cloth reads it after this step, without stopping' : 'Send this now'}
            className="flex h-7 shrink-0 items-center gap-1 rounded-[8px] px-2 font-medium text-fg hover:bg-elev-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-crimson-hi"
          >
            <ArrowUp size={13} weight="bold" aria-hidden="true" />
            {running ? 'Add now' : 'Send now'}
          </button>
          {!m.attachments.length && (
            <button type="button" onClick={() => onEdit(m)} aria-label="Edit queued message" title="Edit: back into the message box" className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] text-dim hover:bg-elev-2 hover:text-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-crimson-hi">
              <PencilSimple size={14} />
            </button>
          )}
          <button type="button" onClick={() => onRemove(m)} aria-label="Remove queued message" title="Remove" className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] text-dim hover:bg-elev-2 hover:text-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-crimson-hi">
            <X size={14} />
          </button>
        </li>
      ))}
    </ul>
  )
}
