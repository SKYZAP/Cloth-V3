import { useContext, useRef, useState, type InputHTMLAttributes, type ReactNode } from 'react'
import clsx from 'clsx'
import { ArrowCounterClockwise, Eye, EyeSlash } from '@phosphor-icons/react'
import type { Settings } from '@shared/types'
import { useSyncEffect } from '@/lib/hooks'
import { trackedSetting } from '@/lib/settings-changes'
import { parseMoneyInput, parseNumberInput } from '@/lib/settings-parse'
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
    <div data-setting={id} className={clsx('border-t border-line py-3 first:border-t-0', found && 'setting-found')}>
      <div className="flex min-h-9 flex-wrap items-center gap-x-4 gap-y-2">
        <div className="min-w-[180px] flex-1">
          <div className="flex items-center gap-2 text-ui font-medium text-fg">
            {name}
            {onReset && (
              <button type="button" onClick={onReset} aria-label={`Reset ${typeof name === 'string' ? name : 'this'}`} title="Put back the default" className="-my-1 flex h-7 w-7 items-center justify-center rounded-md text-info outline-none hover:bg-info/15 focus-visible:ring-2 focus-visible:ring-crimson-line mobile:h-9 mobile:w-9">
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

export function Row({ id, hint, below, onReset, children }: { id: SettingsRowId; hint?: ReactNode; below?: ReactNode; onReset?(): void; children?: ReactNode }) {
  const [settings, update] = useSettings()
  const row = settingsRow(id)
  const tracked = row.track ? trackedSetting(row.track) : undefined
  const reset = onReset ?? (tracked?.changed(settings) ? () => update(tracked.reset(settings)) : undefined)
  return (
    <RowLabel.Provider value={row.name}>
      <Line id={id} name={row.name} hint={hint ?? row.hint} below={below} onReset={reset}>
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
  return <h3 className="mb-2 px-1 text-micro font-semibold uppercase tracking-wider text-muted">{children}</h3>
}

export function NumberInput({ value, min, max, unit, showRange, onCommit }: { value: number; min: number; max: number; unit?: string; showRange?: boolean; onCommit(n: number): void }) {
  const [text, setText] = useState(String(value))
  const [note, setNote] = useState<string | null>(null)
  const label = useContext(RowLabel)
  const flushRef = useRef<() => void>(() => undefined)
  useSyncEffect(() => {
    setText(String(value))
    setNote(null)
  }, [value])
  const commit = (raw: string) => {
    const res = parseNumberInput(raw, min, max, value)
    if (!res.ok) {
      setNote(res.message ?? null)
      return
    }
    setNote(res.message ?? null)
    setText(String(res.value))
    if (res.value !== value) onCommit(res.value)
  }
  flushRef.current = () => {
    const res = parseNumberInput(text, min, max, value)
    if (res.ok && res.value !== value) onCommit(res.value)
  }
  useSyncEffect(() => () => flushRef.current(), [])
  const rangeLabel = showRange ? `${min.toLocaleString()}–${max.toLocaleString()}` : null
  const suffix = [unit, rangeLabel].filter(Boolean).join(' · ')
  return (
    <div className="flex flex-col items-end gap-1 mobile:items-start">
      <div className="flex items-center gap-2">
        <Input
          type="text"
          inputMode="numeric"
          className="w-24 tabular-nums"
          aria-label={label}
          value={text}
          onChange={(e) => {
            setText(e.target.value)
            if (note) setNote(null)
          }}
          onBlur={() => commit(text)}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
        {suffix && <span className="text-caption text-dim">{suffix}</span>}
      </div>
      {note && <span role="status" className="text-caption text-danger-hi">{note}</span>}
    </div>
  )
}

export function PasswordInput({ className, ...rest }: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>) {
  const [shown, setShown] = useState(false)
  return (
    <div className={clsx('relative flex items-center', className)}>
      <Input {...rest} type={shown ? 'text' : 'password'} className="w-full pr-8" />
      <button
        type="button"
        onClick={() => setShown((v) => !v)}
        aria-label={shown ? 'Hide password' : 'Show password'}
        title={shown ? 'Hide' : 'Show'}
        className="absolute right-1 flex h-6 w-6 items-center justify-center rounded text-dim outline-none hover:bg-tint/[0.06] hover:text-fg focus-visible:ring-2 focus-visible:ring-crimson-line"
      >
        {shown ? <EyeSlash size={14} /> : <Eye size={14} />}
      </button>
    </div>
  )
}

export function TextInput({ value, placeholder, secret, onCommit }: { value: string; placeholder?: string; secret?: boolean; onCommit(text: string): void }) {
  const [text, setText] = useState(value)
  const label = useContext(RowLabel)
  const flushRef = useRef<() => void>(() => undefined)
  useSyncEffect(() => setText(value), [value])
  const commit = () => {
    const next = text.trim()
    setText(next)
    if (next !== value) onCommit(next)
  }
  flushRef.current = () => {
    const next = text.trim()
    if (next !== value) onCommit(next)
  }
  useSyncEffect(() => () => flushRef.current(), [])
  if (secret) {
    return <PasswordInput autoComplete="off" spellCheck={false} className={WIDE} aria-label={label} placeholder={placeholder} value={text} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
  }
  return <Input type="text" autoComplete="off" spellCheck={false} className={WIDE} aria-label={label} placeholder={placeholder} value={text} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
}

export function MoneyInput({ value, onCommit }: { value: number | null; onCommit(usd: number | null): void }) {
  const shown = value === null ? '' : String(value)
  const [text, setText] = useState(shown)
  const [note, setNote] = useState<string | null>(null)
  const label = useContext(RowLabel)
  const flushRef = useRef<() => void>(() => undefined)
  useSyncEffect(() => {
    setText(shown)
    setNote(null)
  }, [shown])
  const commit = (raw: string) => {
    const res = parseMoneyInput(raw, value)
    if (!res.ok) {
      setNote(res.message ?? null)
      return
    }
    setNote(null)
    setText(res.value === null ? '' : String(res.value))
    if (res.value !== value) onCommit(res.value)
  }
  flushRef.current = () => {
    const res = parseMoneyInput(text, value)
    if (res.ok && res.value !== value) onCommit(res.value)
  }
  useSyncEffect(() => () => flushRef.current(), [])
  return (
    <div className="flex flex-col items-end gap-1 mobile:items-start">
      <div className="flex items-center gap-2">
        <span className="text-ui text-dim">$</span>
        <Input
          type="text"
          inputMode="decimal"
          className="w-24 tabular-nums"
          placeholder="None"
          aria-label={`${label} (US dollars)`}
          value={text}
          onChange={(e) => {
            setText(e.target.value)
            if (note) setNote(null)
          }}
          onBlur={() => commit(text)}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
      </div>
      {note && <span role="status" className="text-caption text-danger-hi">{note}</span>}
    </div>
  )
}
