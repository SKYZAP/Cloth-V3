import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import clsx from 'clsx'
import { Switch } from '@/components/ui'

export interface InspectorSection {
  id: string
  label: string
}

/**
 * Models › Local's settings panel: a header, a row of section tabs that jump to a section and follow the
 * scroll, the sections, and a footer pinned under them. In a wide window the sections scroll inside the
 * panel; stacked (narrow window, phone) the page scrolls and the tabs still follow.
 */
export function InspectorFrame({
  label,
  head,
  sections,
  children,
  footer
}: {
  label: string
  head: ReactNode
  sections: InspectorSection[]
  children: ReactNode
  footer?: ReactNode
}) {
  const prefix = useId()
  const body = useRef<HTMLDivElement>(null)
  const nav = useRef<HTMLElement>(null)
  const [current, setCurrent] = useState(sections[0]?.id)
  const lock = useRef<number | null>(null)
  const sectionKey = sections.map((s) => s.id).join()

  useEffect(() => {
    let frame = 0
    const spy = () => {
      if (lock.current !== null) return
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const el = body.current
        const bar = nav.current
        if (!el || !bar) return
        const line = bar.getBoundingClientRect().bottom + 12
        let cur = sections[0]?.id
        for (const s of sections) {
          const node = document.getElementById(`${prefix}${s.id}`)
          if (node && node.getBoundingClientRect().top <= line) cur = s.id
        }
        // Scrolled to the end: the last section is the one being read, however short it is.
        if (el.scrollHeight > el.clientHeight && el.scrollTop + el.clientHeight >= el.scrollHeight - 4) cur = sections[sections.length - 1]?.id
        setCurrent(cur)
      })
    }
    document.addEventListener('scroll', spy, true)
    return () => {
      document.removeEventListener('scroll', spy, true)
      cancelAnimationFrame(frame)
    }
  }, [prefix, sectionKey]) // eslint-disable-line react-hooks/exhaustive-deps

  const jump = (id: string) => {
    const node = document.getElementById(`${prefix}${id}`)
    if (!node) return
    setCurrent(id)
    if (lock.current !== null) clearTimeout(lock.current)
    lock.current = window.setTimeout(() => (lock.current = null), 700)
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    node.scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' })
  }

  return (
    <section aria-label={label} className="@container flex min-h-0 min-w-0 flex-col overflow-hidden rounded-[12px] border border-line bg-panel">
      <div className="grid gap-1.5 border-b border-line px-4 pt-3.5">
        {head}
        <nav ref={nav} aria-label="Settings sections" className="-mx-1 mt-1 flex gap-0.5 overflow-x-auto [scrollbar-width:none]">
          {sections.map((s) => (
            <a
              key={s.id}
              href={`#${prefix}${s.id}`}
              aria-current={current === s.id ? 'true' : undefined}
              onClick={(e) => {
                e.preventDefault()
                jump(s.id)
              }}
              className={clsx(
                'relative whitespace-nowrap rounded-t-[6px] px-2 pb-2.5 pt-1.5 text-caption transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-crimson-line',
                current === s.id ? 'text-fg' : 'text-muted hover:text-fg'
              )}
            >
              {s.label}
              {current === s.id && <span aria-hidden="true" className="absolute inset-x-1.5 -bottom-px h-0.5 rounded-t bg-crimson" />}
            </a>
          ))}
        </nav>
      </div>
      <div ref={body} className="min-h-0 flex-1 overflow-y-auto overscroll-contain" data-prefix={prefix}>
        <SectionPrefix.Provider value={prefix}>{children}</SectionPrefix.Provider>
      </div>
      {footer && <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-card px-4 py-2.5">{footer}</div>}
    </section>
  )
}

const SectionPrefix = createContext('')

/** One section of the settings panel; `id` matches its tab in InspectorFrame's `sections`. */
export function Sec({ id, title, aside, children }: { id: string; title: string; aside?: ReactNode; children: ReactNode }) {
  const prefix = useContext(SectionPrefix)
  return (
    <section id={`${prefix}${id}`} aria-labelledby={`${prefix}${id}-h`} className="grid scroll-mt-2 grid-cols-[minmax(0,1fr)] gap-3 border-b border-line px-4 py-3.5 last:border-b-0">
      <h3 id={`${prefix}${id}-h`} className="flex items-baseline justify-between gap-2 text-ui font-semibold text-fg">
        {title}
        {aside && <span className="text-caption font-normal text-dim">{aside}</span>}
      </h3>
      {children}
    </section>
  )
}

/** A command-line flag, shown small and grey beside the plain name of the setting it sets. */
export function Flag({ children }: { children: ReactNode }) {
  return (
    <code className="ml-1 font-mono text-micro font-normal text-dim" translate="no">
      {children}
    </code>
  )
}

/** A labelled control with an optional hint under it. Pass `htmlFor` when the control is a single input. */
export function Field({
  label,
  flag,
  aside,
  hint,
  hintTone = 'dim',
  htmlFor,
  hintId,
  children
}: {
  label: ReactNode
  flag?: string
  aside?: ReactNode
  hint?: ReactNode
  hintTone?: 'dim' | 'warn'
  htmlFor?: string
  hintId?: string
  children: ReactNode
}) {
  const Label = htmlFor ? 'label' : 'span'
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <Label {...(htmlFor ? { htmlFor } : {})} className="text-ui font-medium text-fg">
          {label}
          {flag && <>{' '}<Flag>{flag}</Flag></>}
        </Label>
        {aside && <span className="text-caption text-dim">{aside}</span>}
      </div>
      {children}
      {hint && (
        <span id={hintId} className={clsx('text-caption', hintTone === 'warn' ? 'text-warn' : 'text-dim')}>
          {hint}
        </span>
      )}
    </div>
  )
}

/** An on/off setting: its name, flag and hint on the left, the switch on the right. */
export function ToggleRow({
  title,
  flag,
  hint,
  checked,
  onChange,
  disabled
}: {
  title: string
  flag?: string
  hint?: ReactNode
  checked: boolean
  onChange(v: boolean): void
  disabled?: boolean
}) {
  return (
    <div className={clsx('flex items-center justify-between gap-4', disabled && 'opacity-60')}>
      <div className="min-w-0">
        <div className="text-ui font-medium text-fg">
          {title}
          {flag && <>{' '}<Flag>{flag}</Flag></>}
        </div>
        {hint && <div className="text-caption text-dim">{hint}</div>}
      </div>
      <Switch checked={checked} onChange={onChange} ariaLabel={title} disabled={disabled} />
    </div>
  )
}

/** Two columns of fields, one on a narrow panel. */
export function Pair({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-1 gap-x-4 gap-y-3.5 @[400px]:grid-cols-2">{children}</div>
}

/** Choices shown as a row of pressed/unpressed buttons, named as a group. */
export function Choice<T extends string | number>({
  label,
  value,
  options,
  onChange,
  mono
}: {
  label: string
  value: T
  options: { value: T; label: ReactNode }[]
  onChange(v: T): void
  mono?: boolean
}) {
  return (
    <div className="inline-flex w-fit max-w-full flex-wrap rounded-[8px] border border-line bg-card p-0.5" role="group" aria-label={label}>
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
          className={clsx(
            'h-7 whitespace-nowrap rounded-[6px] px-2.5 text-caption font-medium tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line',
            mono && 'font-mono',
            value === o.value ? 'bg-elev-2 text-fg' : 'text-muted hover:text-fg'
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

/** A stacked memory bar with a legend under it. */
export function MemoryMeter({
  label,
  cap,
  parts
}: {
  label: string
  cap: number
  parts: { name: string; gb: number; color: string }[]
}) {
  const total = parts.reduce((n, p) => n + p.gb, 0)
  const scale = Math.max(cap || 16, total || 1)
  return (
    <div className="grid gap-2">
      <div
        className="flex h-2.5 gap-0.5 overflow-hidden rounded-full border border-line bg-elev-2 p-px"
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={Math.round(scale)}
        aria-valuenow={Number(Math.min(scale, total).toFixed(1))}
        aria-valuetext={`${total.toFixed(1)} GB of ${Math.round(cap || scale)} GB`}
      >
        {parts
          .filter((p) => p.gb > 0)
          .map((p) => (
            <div key={p.name} className={clsx('h-full rounded-full transition-[width] duration-200 motion-reduce:transition-none', p.color)} style={{ width: `${((p.gb / scale) * 100).toFixed(1)}%` }} />
          ))}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-caption tabular-nums text-muted">
        {parts
          .filter((p) => p.gb > 0)
          .map((p) => (
            <span key={p.name} className="inline-flex items-center gap-1.5">
              <span aria-hidden="true" className={clsx('h-2 w-2 rounded-[2px]', p.color)} />
              {p.name} {p.gb.toFixed(2)}&nbsp;GB
            </span>
          ))}
      </div>
    </div>
  )
}
