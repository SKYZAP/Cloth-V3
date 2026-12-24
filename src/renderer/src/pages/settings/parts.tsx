import { useState, type ReactNode } from 'react'
import clsx from 'clsx'
import { useSyncEffect } from '@/lib/hooks'
import { trackedSetting } from '@/lib/settings-changes'
import { useApp } from '@/lib/store'
import { Input, RowLabel } from '@/components/ui'

export function Group({ title, note, children }: { title?: string; note?: ReactNode; children: ReactNode }) {
  return (
    <section className="mb-6">
      {title && <div className="mb-2 px-1 text-caption font-medium text-dim">{title}</div>}
      <div className="divide-y divide-line overflow-hidden rounded-[10px] border border-line bg-panel p-1">{children}</div>
      {note && <div className="mt-1.5 px-1 text-caption text-dim">{note}</div>}
    </section>
  )
}

export function Row({ label, hint, children, stacked, track }: { label: string; hint?: ReactNode; children: ReactNode; stacked?: boolean; track?: string }) {
  const settings = useApp((s) => s.settings)
  const update = useApp((s) => s.updateSettings)
  const t = track ? trackedSetting(track) : undefined
  const changed = !!(t && settings && t.changed(settings))
  return (
    <div className={clsx('relative gap-x-6 gap-y-2.5 rounded-[7px] px-3 py-3.5', changed && 'bg-info/[0.07]', stacked ? 'space-y-2.5' : 'flex items-center mobile:flex-col mobile:items-stretch')}>
      {changed && <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 -inset-y-px z-[1] rounded-[7px] ring-1 ring-inset ring-info/45" />}
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 text-ui font-medium">
          {label}
          {changed && (
            <button type="button" className="rounded px-1.5 text-caption font-normal text-info hover:bg-info/15" onClick={() => void update(t!.reset(settings!))} aria-label={`Reset ${label} to the default`} title="Changed from the default">
              Reset
            </button>
          )}
        </div>
        {hint && <div className="mt-0.5 text-caption leading-snug text-dim">{hint}</div>}
      </div>
      <div className={clsx(!stacked && 'shrink-0')}>
        <RowLabel.Provider value={label}>{children}</RowLabel.Provider>
      </div>
    </div>
  )
}

export function NumberInput({ value, min, max, step = 1, suffix, onCommit }: { value: number; min: number; max: number; step?: number; suffix?: string; onCommit(n: number): void }) {
  const [text, setText] = useState(String(value))
  useSyncEffect(() => setText(String(value)), [value])
  const commit = () => {
    const n = Math.round(Math.max(min, Math.min(max, Number(text))))
    if (!Number.isFinite(n)) return setText(String(value))
    setText(String(n))
    if (n !== value) onCommit(n)
  }
  return (
    <div className="flex items-center gap-2">
      <Input type="number" className="w-28" min={min} max={max} step={step} value={text} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
      {suffix && <span className="text-caption text-dim">{suffix}</span>}
    </div>
  )
}
