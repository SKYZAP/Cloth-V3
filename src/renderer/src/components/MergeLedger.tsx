import type { ReactNode } from 'react'
import clsx from 'clsx'
import type { MergeConfidence, MergeSignal } from '@shared/merge'

/*
 * Merge confidence as a ledger: the score, then what each signal found and the points it cost.
 * Signals that cost nothing share one row at the end. Used for merge_confidence results in chat and
 * for a ticket's pull request on the board.
 */

const VERDICT = {
  high: { label: 'High confidence', text: 'text-ok', border: 'border-ok/40', tint: 'rgb(92 203 137 / 0.08)' },
  medium: { label: 'Medium confidence', text: 'text-warn', border: 'border-warn/40', tint: 'rgb(246 184 77 / 0.08)' },
  low: { label: 'Low confidence', text: 'text-danger-hi', border: 'border-danger-line', tint: 'rgb(239 74 95 / 0.08)' }
} as const

export function MergeLedger({
  score,
  verdict,
  subject,
  summary,
  signals,
  action,
  className
}: Pick<MergeConfidence, 'score' | 'verdict'> & { subject?: string; summary?: MergeConfidence['summary']; signals: MergeSignal[]; action?: ReactNode; className?: string }) {
  const v = VERDICT[verdict]
  const cost = signals.filter((s) => s.penalty > 0).sort((a, b) => b.penalty - a.penalty)
  const clean = signals.filter((s) => s.penalty <= 0)
  const size = summary ? `${summary.files} ${summary.files === 1 ? 'file' : 'files'}, ${(summary.added + summary.removed).toLocaleString()} lines` : ''
  return (
    <div className={clsx('grid gap-3', className)}>
      <div className={clsx('flex flex-wrap items-center gap-4 rounded-[14px] border p-4', v.border)} style={{ background: `linear-gradient(160deg, ${v.tint}, var(--color-panel) 60%)` }}>
        <div className={clsx('text-[40px] leading-none font-bold tabular-nums', v.text)}>
          <span aria-hidden>{score}</span>
          <span className="sr-only">Merge confidence {score} out of 100</span>
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-section font-semibold">{v.label}</div>
          {(subject || size) && <div className="text-ui text-muted [overflow-wrap:anywhere]">{[subject, size].filter(Boolean).join(', ')}</div>}
        </div>
        {action}
      </div>
      <div className="overflow-x-auto rounded-[12px] border border-line bg-card">
        <table className="w-full min-w-[420px] border-collapse text-ui">
          <caption className="sr-only">What each signal found and the points it cost</caption>
          <thead>
            <tr className="border-b border-line text-left text-micro text-dim">
              <th scope="col" className="px-3 py-2 font-medium">Signal</th>
              <th scope="col" className="px-3 py-2 font-medium">What was found</th>
              <th scope="col" className="px-3 py-2 text-right font-medium">Points</th>
            </tr>
          </thead>
          <tbody>
            {cost.map((s) => (
              <tr key={s.key} className="border-b border-line/60 align-top last:border-b-0">
                <th scope="row" className="px-3 py-2.5 text-left font-medium whitespace-nowrap">{s.label}</th>
                <td className="px-3 py-2.5 text-muted [overflow-wrap:anywhere]">{s.detail}</td>
                <td className={clsx('px-3 py-2.5 text-right whitespace-nowrap tabular-nums', s.penalty >= 10 ? 'text-danger-hi' : 'text-warn')}>−{s.penalty}</td>
              </tr>
            ))}
            {clean.length > 0 && (
              <tr className="align-top">
                <th scope="row" className="px-3 py-2.5 text-left font-medium text-dim">{clean.map((s) => s.label).join(', ')}</th>
                <td className="px-3 py-2.5 text-dim">Nothing found</td>
                <td className="px-3 py-2.5 text-right text-dim tabular-nums">0</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}
