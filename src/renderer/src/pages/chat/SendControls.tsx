import { AnimatePresence, motion } from 'motion/react'
import { ArrowUp, ArrowBendDownRight, ClockCountdown, Paperclip, PencilSimple, Stop, X } from '@phosphor-icons/react'
import type { PendingNudge } from '@shared/types'
import { isMobile } from '@/lib/platform'
import { type QueuedMessage } from '@/lib/queue'

export function Key({ children }: { children: React.ReactNode }) {
  return <kbd className="rounded border border-b-2 border-line-strong px-1 font-mono text-micro text-muted">{children}</kbd>
}

/** Send; Stop while the chat works; Queue while it works and there's something written (it goes when the reply ends). */
/**
 * Send, or while the chat works: nudge (with something written) or stop (with nothing). A nudge goes to the agent after
 * its current step; the clock beside it queues the message for after the reply instead.
 */
export function SendButton({ running, queue, disabled, onSend, onLater, onStop }: { running: boolean; queue: boolean; disabled: boolean; onSend(): void; onLater(): void; onStop(): void }) {
  const stop = running && !queue
  const nudging = running && queue
  return (
    <div className="flex items-center gap-1">
      <AnimatePresence initial={false}>
        {nudging && (
          <motion.button
            key="stop-while-typing"
            initial={{ opacity: 0, scale: 0.8 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.8 }}
            whileTap={{ scale: 0.92 }}
            onClick={onStop}
            title={isMobile ? 'Stop reply' : 'Stop reply (or press Esc twice)'}
            aria-label="Stop the reply"
            className="flex h-9 w-9 items-center justify-center rounded-[10px] border border-danger-line bg-danger-soft text-danger-hi transition-colors hover:bg-danger/20"
          >
            <Stop size={15} weight="fill" />
          </motion.button>
        )}
        {nudging && (
          <motion.button
            key="later"
            initial={{ opacity: 0, scale: 0.8 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.8 }}
            whileTap={{ scale: 0.92 }}
            onClick={onLater}
            title={isMobile ? 'Queue: send when the reply finishes' : 'Queue (Alt+Enter): send when the reply finishes'}
            aria-label="Queue for after the reply"
            className="flex h-9 w-9 items-center justify-center rounded-[10px] text-dim transition-colors hover:bg-elev-2 hover:text-fg"
          >
            <ClockCountdown size={17} />
          </motion.button>
        )}
      </AnimatePresence>
      <motion.button
        whileTap={{ scale: 0.92 }}
        onClick={stop ? onStop : onSend}
        disabled={disabled}
        title={stop ? 'Stop' : nudging ? (isMobile ? 'Nudge: Cloth reads it after its current step, without stopping' : 'Nudge (Enter): Cloth reads it after its current step, without stopping') : isMobile ? 'Send' : 'Send (Enter) — Shift+Enter for a new line'}
        aria-label={stop ? 'Stop the reply' : nudging ? 'Nudge: send without stopping the reply' : 'Send message'}
        className="relative h-9 w-9 overflow-hidden rounded-[10px] bg-crimson text-white transition-colors hover:bg-crimson-hi disabled:bg-elev-2 disabled:text-dim"
      >
        <AnimatePresence initial={false} mode="popLayout">
          <motion.span
            key={stop ? 'stop' : nudging ? 'nudge' : 'send'}
            initial={{ opacity: 0, scale: 0.6, y: stop ? 8 : -8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.6, y: stop ? -8 : 8 }}
            transition={{ type: 'spring', stiffness: 500, damping: 26 }}
            className="absolute inset-0 flex items-center justify-center"
          >
            {stop ? <Stop size={16} weight="fill" /> : nudging ? <ArrowBendDownRight size={17} weight="bold" /> : <ArrowUp size={17} weight="bold" />}
          </motion.span>
        </AnimatePresence>
      </motion.button>
    </div>
  )
}

export const NO_QUEUE: QueuedMessage[] = []
export const NO_NUDGES: PendingNudge[] = []

/** Nudges the running agent hasn't read yet, above the queue: each can be taken back until it does. */
export function NudgeList({ items, approving, onRemove }: { items: PendingNudge[]; approving: boolean; onRemove(n: PendingNudge): void }) {
  if (!items.length) return null
  return (
    <ul aria-label="Nudges waiting" className="flex flex-col gap-1 border-b border-line px-2.5 pb-2 pt-2.5">
      {items.map((n) => (
        <li key={n.id} className="flex min-w-0 items-center gap-2 rounded-[10px] bg-elev py-1 pl-2.5 pr-1 text-ui">
          <ArrowBendDownRight size={14} className="shrink-0 text-crimson-hi" aria-hidden="true" />
          <span className="shrink-0 text-dim" title={approving ? 'Cloth reads it once you answer what it asked and its step ends' : 'Cloth reads it when its current step ends'}>
            {approving ? 'Nudge · after your answer' : 'Nudge · next step'}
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
          <button type="button" onClick={() => onRemove(n)} aria-label="Take back nudge" title="Take back" className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] text-dim hover:bg-elev-2 hover:text-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-crimson-hi">
            <X size={14} />
          </button>
        </li>
      ))}
    </ul>
  )
}

/** Messages waiting for the chat to finish, above the message box: each can go now, go back for editing, or be dropped. */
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
            title={running ? 'Nudge: Cloth reads it after its current step, without stopping' : 'Send this now'}
            className="flex h-7 shrink-0 items-center gap-1 rounded-[8px] px-2 font-medium text-fg hover:bg-elev-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-crimson-hi"
          >
            <ArrowUp size={13} weight="bold" aria-hidden="true" />
            Send now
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
