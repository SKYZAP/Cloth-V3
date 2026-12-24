import { useState, type ReactNode } from 'react'
import clsx from 'clsx'
import { motion } from 'motion/react'
import { Lightning, ShieldCheck, ShieldWarning, Warning } from '@phosphor-icons/react'
import type { ApprovalDecision, ApprovalRisk, PendingApproval, Permissions } from '@shared/types'
import { DiffStat, DiffView } from './DiffView'
import { isMobile } from '@/lib/platform'
import { useWindowKey } from '@/lib/hooks'
import { Tooltip } from './Tooltip'

const NOUN = { write: 'write a file', edit: 'change a file', command: 'run a command', tool: 'use a tool', computer: 'use this computer' } as const

export function approvalTitle(a: PendingApproval): string {
  const n = a.risks?.length ?? 0
  if (a.kind === 'command' && n > 1) return `Cloth wants to run 1 command that does ${n} things`
  return `Cloth wants to ${NOUN[a.kind]}`
}

function risksOf(a: PendingApproval): ApprovalRisk[] {
  return a.risks?.length ? a.risks : a.risk ? [{ id: 'other', title: a.risk, detail: '' }] : []
}

function Key({ children, solid }: { children: string; solid?: boolean }) {
  if (isMobile) return null
  return <kbd className={clsx('font-mono text-micro font-normal', solid ? 'text-white' : 'text-dim')}>{children}</kbd>
}

const BUTTON = 'flex min-h-8 items-center gap-2 rounded-lg px-3.5 text-ui font-medium transition-colors disabled:opacity-50 mobile:min-h-11'

function Risk({ risk, whole }: { risk: ApprovalRisk; whole: string }) {
  const parts = (risk.commands ?? []).filter((c) => c.trim() !== whole.trim())
  return (
    <li className={clsx('grid items-center gap-x-5 gap-y-1.5 border-t border-line px-4 py-3 first:border-t-0 mobile:grid-cols-1', parts.length > 0 && 'grid-cols-[minmax(0,2fr)_minmax(0,3fr)]')}>
      {parts.length > 0 && (
        <span className="selectable grid min-w-0 gap-1 font-mono text-caption text-fg">
          {parts.map((c) => (
            <span key={c} className="line-clamp-3 break-words [overflow-wrap:anywhere]">
              {c}
            </span>
          ))}
        </span>
      )}
      <span className="flex min-w-0 items-center gap-3">
        <Warning size={16} className={clsx('shrink-0', risk.serious ? 'text-danger-hi' : 'text-warn')} aria-hidden="true" />
        <span className="min-w-0">
          <span className="block text-ui font-medium text-fg">{risk.title}</span>
          {risk.detail && <span className="block break-words text-caption text-muted">{risk.detail}</span>}
        </span>
      </span>
    </li>
  )
}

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
  const risks = risksOf(approval)
  const command = approval.command ?? ''
  const files = approval.kind === 'write' || approval.kind === 'edit'
  const switchToAuto = permissions === 'manual' && approval.kind !== 'tool' && approval.kind !== 'computer'
  const canAlways = switchToAuto || approval.kind === 'tool'
  const decide = async (d: ApprovalDecision) => {
    if (busy) return
    setBusy(true)
    try {
      await onDecide(d)
    } finally {
      setBusy(false)
    }
  }
  useWindowKey((e) => {
    if (isMobile || busy || e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return
    const t = e.target as HTMLElement | null
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable || !!t.closest('.xterm') || !!t.closest('[role="dialog"]'))) return
    if (document.querySelector('[role="dialog"]')) return
    const pick: Record<string, ApprovalDecision | undefined> = { y: 'allow', n: 'deny', a: canAlways ? 'always' : undefined, '1': approval.safePart ? 'safe' : undefined }
    const d = pick[e.key.toLowerCase()]
    if (!d) return
    e.preventDefault()
    void decide(d)
  })
  const where: ReactNode =
    approval.kind === 'command' ? (approval.path && approval.path !== '.' ? `in ${approval.path}` : '') : approval.kind === 'tool' ? `${approval.tool?.server} · ${approval.tool?.name}` : approval.kind === 'computer' ? '' : approval.path
  return (
    <motion.div
      role="alert"
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -6, transition: { duration: 0.16 } }}
      transition={{ type: 'spring', stiffness: 380, damping: 28 }}
      className="mb-4 overflow-hidden rounded-xl border border-warn/70 bg-card"
    >
      <div className="flex items-center gap-2.5 px-4 py-3">
        <ShieldWarning size={17} className="shrink-0 text-warn" aria-hidden="true" />
        <span className="shrink-0 text-body font-semibold text-fg mobile:shrink">{approvalTitle(approval)}</span>
        <span className="min-w-0 flex-1 truncate font-mono text-caption text-dim">{where}</span>
        {files && <DiffStat added={approval.added ?? 0} removed={approval.removed ?? 0} />}
      </div>
      <div className="border-t border-line px-4 py-3">
        {approval.kind === 'computer' ? (
          <p className="text-ui leading-relaxed text-fg">{command}</p>
        ) : files ? (
          <DiffView diff={approval.diff ?? ''} maxHeight={280} />
        ) : (
          <pre aria-label={approval.kind === 'command' ? 'The whole command' : 'What the tool gets'} className="selectable max-h-[220px] overflow-auto whitespace-pre-wrap break-words font-mono text-caption text-fg">
            {command}
          </pre>
        )}
      </div>
      {risks.length > 0 && (
        <ul aria-label="What needs your OK" className="border-t border-line">
          {risks.map((r) => (
            <Risk key={r.id} risk={r} whole={command} />
          ))}
        </ul>
      )}
      {approval.safePart && (
        <p className="break-words border-t border-line px-4 py-2.5 text-caption text-muted">
          The safe part is <code className="selectable font-mono text-fg">{approval.safePart.command}</code>. It leaves out <code className="selectable font-mono text-fg">{approval.safePart.rest}</code>.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2 border-t border-line px-4 py-3">
        <button type="button" disabled={busy} onClick={() => void decide('allow')} className={clsx(BUTTON, 'bg-crimson text-white hover:bg-crimson-hi')}>
          {approval.kind === 'command' ? (approval.safePart ? 'Run it all' : 'Run') : files ? 'Apply' : 'Allow'}
          <Key solid>Y</Key>
        </button>
        {approval.safePart && (
          <button type="button" disabled={busy} onClick={() => void decide('safe')} className={clsx(BUTTON, 'border border-line-strong text-fg hover:bg-elev-2')}>
            Run only the safe part
            <Key>1</Key>
          </button>
        )}
        <button type="button" disabled={busy} onClick={() => void decide('deny')} className={clsx(BUTTON, 'border border-line-strong text-fg hover:bg-elev-2')}>
          Deny
          <Key>N</Key>
        </button>
        <div className="flex-1" />
        {canAlways && (
          <Tooltip content={switchToAuto ? 'Runs this and stops asking in this chat, even for risky actions' : `Stops asking for ${approval.tool?.server} tools in this chat`}>
            <button type="button" aria-label={switchToAuto ? 'Switch to Auto' : `Always allow ${approval.tool?.server} here`} disabled={busy} onClick={() => void decide('always')} className={clsx(BUTTON, 'px-2.5 text-caption text-muted hover:bg-elev-2 hover:text-fg')}>
              {switchToAuto ? <Lightning size={14} /> : <ShieldCheck size={14} />}
              {switchToAuto ? 'Switch to Auto' : `Always allow ${approval.tool?.server} here`}
              <Key>A</Key>
            </button>
          </Tooltip>
        )}
      </div>
    </motion.div>
  )
}
