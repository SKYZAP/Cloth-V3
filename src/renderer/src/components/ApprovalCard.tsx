import { useEffect, useRef, useState } from 'react'
import { motion } from 'motion/react'
import { Desktop, FilePlus, Lightning, NotePencil, Plugs, ShieldCheck, TerminalWindow, WarningCircle } from '@phosphor-icons/react'
import type { ApprovalDecision, PendingApproval, Permissions } from '@shared/types'
import { DiffStat, DiffView } from './DiffView'
import { isMobile } from '@/lib/platform'

const KIND = {
  write: { icon: FilePlus, verb: 'Write file' },
  edit: { icon: NotePencil, verb: 'Edit file' },
  command: { icon: TerminalWindow, verb: 'Run command' },
  tool: { icon: Plugs, verb: 'Use tool' },
  computer: { icon: Desktop, verb: 'Use this computer' }
} as const

/**
 * Inline request for the user's go-ahead on a write, edit or shell command. A risky action (what
 * Manual asks about) says why it needs a look and offers Allow once / Deny / "Switch to Auto"
 * (which allows this one and stops asking). MCP tools set to ask can be always allowed per server.
 */
export function ApprovalCard({
  approval,
  permissions,
  onDecide
}: {
  approval: PendingApproval
  permissions?: Permissions
  onDecide(decision: ApprovalDecision, reason?: string): Promise<void> | void
}) {
  const [busy, setBusy] = useState(false)
  const [denying, setDenying] = useState(false)
  const [reason, setReason] = useState('')
  const reasonInput = useRef<HTMLInputElement>(null)
  const k = KIND[approval.kind]
  const manual = permissions === 'manual'
  // Manual asks only about risky actions; its third button switches the chat to Auto.
  const risky = !!approval.risk
  const switchToAuto = manual && approval.kind !== 'tool' && approval.kind !== 'computer'
  const canAlways = switchToAuto || approval.kind === 'tool'
  const decide = async (d: ApprovalDecision, denyReason?: string) => {
    setBusy(true)
    try {
      await onDecide(d, denyReason?.trim() || undefined)
    } finally {
      setBusy(false)
    }
  }
  const openDeny = () => {
    setDenying(true)
    requestAnimationFrame(() => reasonInput.current?.focus())
  }
  // Keyboard-first safety loop: Y = allow, N = deny (with optional reason), A = always (when no input/dialog is focused).
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => undefined)
  keyRef.current = (e: KeyboardEvent) => {
    if (busy || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return
    const t = e.target as HTMLElement | null
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable || !!t.closest('.xterm') || !!t.closest('[role="dialog"]'))) return
    if (document.querySelector('[role="dialog"]')) return
    const key = e.key.toLowerCase()
    if (key === 'y') {
      e.preventDefault()
      void decide('allow')
    } else if (key === 'n') {
      e.preventDefault()
      openDeny()
    } else if (key === 'a' && canAlways) {
      e.preventDefault()
      void decide('always')
    }
  }
  useEffect(() => {
    if (isMobile) return
    const onKey = (e: KeyboardEvent) => keyRef.current(e)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  return (
    <motion.div
      role="alert"
      initial={{ opacity: 0, y: 10, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: -6, scale: 0.98, transition: { duration: 0.18 } }}
      transition={{ type: 'spring', stiffness: 380, damping: 28 }}
      className="mb-4 ml-11 overflow-hidden rounded-[14px] border border-warn/40 bg-panel shadow-[0_0_0_4px_rgb(245_225_71/0.06)] mobile:ml-0"
    >
      <div className="flex items-center gap-2.5 border-b border-line px-3 py-2.5">
        <span className="flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-lg bg-warn/15 text-warn">
          <k.icon size={14} weight="fill" />
        </span>
        <span className="text-ui font-semibold">{k.verb}</span>
        <span className="min-w-0 flex-1 truncate font-mono text-caption text-muted">{approval.kind === 'command' ? `in ${approval.path}` : approval.kind === 'tool' ? `${approval.tool?.server} · ${approval.tool?.name}` : approval.kind === 'computer' ? '' : approval.path}</span>
        {(approval.kind === 'write' || approval.kind === 'edit') && <DiffStat added={approval.added ?? 0} removed={approval.removed ?? 0} />}
        <span className="ml-1 flex items-center gap-1 rounded-full bg-warn/10 px-2 py-0.5 text-micro font-medium text-warn">
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-warn" />
          needs approval
        </span>
      </div>
      {approval.risk && (
        <div className="flex items-center gap-2 border-b border-line bg-warn/[0.08] px-3 py-2 text-ui font-medium text-warn">
          <WarningCircle size={15} weight="fill" className="shrink-0" />
          <span className="min-w-0">Needs your OK: {approval.risk}</span>
        </div>
      )}
      <div className="p-3">
        {approval.kind === 'computer' ? (
          <p className="text-ui leading-relaxed text-fg">{approval.command}</p>
        ) : approval.kind === 'tool' ? (
          <pre className="selectable max-h-[220px] overflow-auto whitespace-pre-wrap rounded-lg border border-line bg-bg p-2.5 font-mono text-caption text-muted">{approval.command}</pre>
        ) : approval.kind === 'command' ? (
          <pre className="selectable overflow-auto whitespace-pre-wrap rounded-lg border border-line bg-bg p-2.5 font-mono text-caption text-fg">
            <span className="select-none text-dim">$ </span>
            {approval.command}
          </pre>
        ) : (
          <DiffView diff={approval.diff ?? ''} maxHeight={280} />
        )}
        {denying && (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void decide('deny', reason)
            }}
            className="mt-3 flex items-center gap-2"
          >
            <input
              ref={reasonInput}
              value={reason}
              disabled={busy}
              onChange={(e) => setReason(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault()
                  setDenying(false)
                  setReason('')
                }
              }}
              placeholder="Optional: tell the agent why or what to do instead…"
              aria-label="Reason for declining"
              className="h-8 min-w-0 flex-1 rounded-lg border border-line-strong bg-bg px-2.5 text-ui text-fg outline-none placeholder:text-dim focus:border-crimson-line"
            />
            <button
              type="submit"
              disabled={busy}
              className="h-8 shrink-0 rounded-lg border border-danger-line bg-danger-soft px-3 text-ui font-medium text-danger-hi transition-colors hover:bg-danger/20 disabled:opacity-50"
            >
              {reason.trim() ? 'Deny & tell agent' : risky ? 'Deny' : 'Decline'}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => (setDenying(false), setReason(''))}
              className="h-8 shrink-0 rounded-lg px-2 text-caption text-dim transition-colors hover:bg-elev-2 hover:text-muted"
            >
              Cancel
            </button>
          </form>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            disabled={busy}
            onClick={() => void decide('allow')}
            className="flex h-8 items-center gap-1.5 rounded-lg bg-crimson px-3.5 text-ui font-semibold text-white transition-colors hover:bg-crimson-hi disabled:bg-elev-2 disabled:text-dim"
          >
            <span>{risky ? 'Allow once' : approval.kind === 'command' ? 'Run' : approval.kind === 'tool' || approval.kind === 'computer' ? 'Allow' : 'Apply'}</span>
            {!isMobile && <kbd className="rounded bg-black/25 px-1 font-mono text-[10px] font-normal text-white/80">Y</kbd>}
          </button>
          <button
            disabled={busy}
            onClick={() => (denying ? void decide('deny', reason) : openDeny())}
            className="flex h-8 items-center gap-1.5 rounded-lg border border-line-strong px-3.5 text-ui font-medium text-muted transition-colors hover:border-crimson-line hover:text-fg disabled:opacity-50"
          >
            <span>{risky ? 'Deny' : 'Decline'}</span>
            {!isMobile && <kbd className="rounded border border-line bg-elev px-1 font-mono text-[10px] text-dim">N</kbd>}
          </button>
          <div className="flex-1" />
          {canAlways && (
            <button
              disabled={busy}
              onClick={() => void decide('always')}
              title={
                switchToAuto ? 'Allow this and stop asking: the chat takes risky actions without asking too' : `Stop asking for ${approval.tool?.server} tools in this chat`
              }
              className="flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-caption text-dim transition-colors hover:bg-elev-2 hover:text-muted disabled:opacity-50"
            >
              {switchToAuto ? <Lightning size={14} /> : <ShieldCheck size={14} />}
              <span>{switchToAuto ? 'Switch to Auto' : `Always allow ${approval.tool?.server} here`}</span>
              {!isMobile && <kbd className="rounded border border-line bg-elev px-1 font-mono text-[10px] text-dim">A</kbd>}
            </button>
          )}
        </div>
      </div>
    </motion.div>
  )
}
