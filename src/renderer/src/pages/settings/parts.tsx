import { useContext, useState, type ReactNode } from 'react'
import clsx from 'clsx'
import { ArrowCounterClockwise } from '@phosphor-icons/react'
import type { Settings } from '@shared/types'
import { useSyncEffect } from '@/lib/hooks'
import { trackedSetting } from '@/lib/settings-changes'
import { useSettingsPlace } from '@/lib/settings-place'
import { settingsRow, type SettingsRowId } from '@/lib/settings-rows'
import { useApp } from '@/lib/store'
import { Input, RowLabel } from '@/components/ui'

export const WIDE = 'w-60 max-w-full'

export function useSettings(): [Settings, (patch: Partial<Settings>) => void] {
  const settings = useApp((s) => s.settings)!
  const update = useApp((s) => s.updateSettings)
  return [settings, (patch) => void update(patch)]
}

export function Line({ id, name, hint, onReset, below, children }: { id?: SettingsRowId; name: ReactNode; hint?: ReactNode; onReset?(): void; below?: ReactNode; children?: ReactNode }) {
  const found = useSettingsPlace((s) => !!id && s.row === id)
  return (
    <div data-setting={id} className={clsx('border-t border-line py-2.5 first:border-t-0', found && 'setting-found')}>
      <div className="flex min-h-9 flex-wrap items-center gap-x-4 gap-y-2">
        <div className="min-w-[180px] flex-1">
          <div className="flex items-center gap-2 text-ui font-medium text-fg">
            {name}
            {onReset && (
              <button type="button" onClick={onReset} aria-label={`Reset ${typeof name === 'string' ? name : 'this'}`} title="Put back the default" className="-my-1 flex h-6 w-6 items-center justify-center rounded-md text-info outline-none hover:bg-info/15 focus-visible:ring-2 focus-visible:ring-crimson-line">
                <ArrowCounterClockwise size={14} />
              </button>
            )}
          </div>
          {hint && <div className="mt-0.5 text-caption leading-snug text-dim">{hint}</div>}
        </div>
        {children && <div className="flex max-w-full flex-wrap items-center gap-2">{children}</div>}
      </div>
      {below}
    </div>
  )
}

export function Row({ id, hint, below, children }: { id: SettingsRowId; hint?: ReactNode; below?: ReactNode; children?: ReactNode }) {
  const [settings, update] = useSettings()
  const row = settingsRow(id)
  const tracked = row.track ? trackedSetting(row.track) : undefined
  return (
    <RowLabel.Provider value={row.name}>
      <Line id={id} name={row.name} hint={hint ?? row.hint} below={below} onReset={tracked?.changed(settings) ? () => update(tracked.reset(settings)) : undefined}>
        {children}
      </Line>
    </RowLabel.Provider>
  )
}

export function Problem({ children }: { children: ReactNode }) {
  return (
    <div role="alert" className="my-2 rounded-lg border border-danger-line bg-danger-soft px-3 py-2 text-caption text-danger-hi">
      {children}
    </div>
  )
}

export function GroupName({ children }: { children: ReactNode }) {
  return <h3 className="pb-1 pt-4 text-caption font-semibold text-muted first:pt-1">{children}</h3>
}

export function NumberInput({ value, min, max, step = 1, onCommit }: { value: number; min: number; max: number; step?: number; onCommit(n: number): void }) {
  const [text, setText] = useState(String(value))
  const label = useContext(RowLabel)
  useSyncEffect(() => setText(String(value)), [value])
  const commit = () => {
    const n = Math.round(Math.max(min, Math.min(max, Number(text))))
    if (!text.trim() || !Number.isFinite(n)) return setText(String(value))
    setText(String(n))
    if (n !== value) onCommit(n)
  }
  return <Input type="number" className="w-24" aria-label={label} min={min} max={max} step={step} value={text} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
}

export function TextInput({ value, placeholder, secret, onCommit }: { value: string; placeholder?: string; secret?: boolean; onCommit(text: string): void }) {
  const [text, setText] = useState(value)
  const label = useContext(RowLabel)
  useSyncEffect(() => setText(value), [value])
  const commit = () => {
    const next = text.trim()
    setText(next)
    if (next !== value) onCommit(next)
  }
  return <Input type={secret ? 'password' : 'text'} autoComplete="off" spellCheck={false} className={WIDE} aria-label={label} placeholder={placeholder} value={text} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
}

export function MoneyInput({ value, onCommit }: { value: number | null; onCommit(usd: number | null): void }) {
  const shown = value === null ? '' : String(value)
  const [text, setText] = useState(shown)
  const label = useContext(RowLabel)
  useSyncEffect(() => setText(shown), [shown])
  const commit = () => {
    const n = Number(text)
    const next = text.trim() && Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null
    setText(next === null ? '' : String(next))
    if (next !== value) onCommit(next)
  }
  return (
    <>
      <span className="text-ui text-dim">$</span>
      <Input type="number" min={0} step={0.5} className="w-24" placeholder="None" aria-label={`${label} (US dollars)`} value={text} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
    </>
  )
}
