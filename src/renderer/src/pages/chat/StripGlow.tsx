import clsx from 'clsx'
import type { StripTone } from '@/lib/strip'
import { useWindowHidden } from '@/lib/visibility'

const TONE_TEXT: Record<StripTone, string> = { idle: 'text-line-strong', work: 'text-info', ask: 'text-warn', done: 'text-ok' }
export const TONE_EDGE: Record<StripTone, string> = { idle: 'border-line-strong', work: 'border-info/55', ask: 'border-warn/55', done: 'border-line-strong' }

export function StripGlow({ tone, run }: { tone: StripTone; run: string }) {
  const hidden = useWindowHidden()
  if (tone === 'idle') return null
  return (
    <span key={`${tone}:${run}`} aria-hidden="true" className={clsx('strip-glow', TONE_TEXT[tone])} data-once={tone === 'done'} data-paused={hidden}>
      <span />
    </span>
  )
}
