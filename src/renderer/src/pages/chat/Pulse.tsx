import clsx from 'clsx'
import type { StripTone } from '@/lib/strip'
import { useWindowHidden } from '@/lib/visibility'

export const TONE_TEXT: Record<StripTone, string> = { idle: 'text-line-strong', work: 'text-info', ask: 'text-warn', done: 'text-ok' }
export const TONE_EDGE: Record<StripTone, string> = { idle: 'border-line-strong', work: 'border-info/55', ask: 'border-warn/55', done: 'border-ok/55' }

export function Pulse({ tone, part, run }: { tone: StripTone; part: 'card' | 'box'; run: string }) {
  const hidden = useWindowHidden()
  if (tone === 'idle') return null
  return (
    <svg key={`${tone}:${run}`} aria-hidden="true" className={clsx('pulse-run', TONE_TEXT[tone])} data-part={part} data-once={tone === 'done'} data-paused={hidden}>
      <rect className="halo" x="0.5" y="0.5" rx="12" pathLength={100} />
      <rect x="0.5" y="0.5" rx="12" pathLength={100} />
    </svg>
  )
}
