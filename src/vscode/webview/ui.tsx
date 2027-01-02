import { memo, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { agentLook, CLOTH_LOOK, lookTheme, type AgentLook } from '@shared/agent-look'
import type { Agent } from '@shared/types'
import { patternStill } from '@/lib/pattern-still'
import { useBriefly, useDismiss } from './lib/hooks'

const PATHS = {
  plus: 'M8 3v10M3 8h10',
  down: 'M4.5 6.5 8 10l3.5-3.5',
  right: 'M6.5 4.5 10 8l-3.5 3.5',
  back: 'M9.5 4.5 6 8l3.5 3.5',
  chats: 'M13.5 8a5.5 5.5 0 1 1-11 0 5.5 5.5 0 0 1 11 0M8 5v3l2 1.5',
  close: 'M4.5 4.5l7 7M11.5 4.5l-7 7',
  send: 'M8 13V3.5M4 7.2 8 3.2l4 4',
  clip: 'M12 7.2 7.6 11.6a2.6 2.6 0 0 1-3.7-3.7l5-5a1.8 1.8 0 0 1 2.5 2.5l-4.9 4.9a.8.8 0 0 1-1.2-1.2l4.2-4.2',
  check: 'M3.5 8.5 6.5 11.5 12.5 5',
  file: 'M4 2.5h5L12 5.5v8H4zM9 2.5v3h3',
  page: 'M2.5 3.5h11v9h-11zM2.5 6.2h11M4.5 4.9v.1M6.3 4.9v.1',
  steps: 'M2.5 4.2l1 1 1.8-2M2.5 11.2l1 1 1.8-2M8 4.5h5.5M8 11.5h5.5',
  image: 'M2.5 3.5h11v9h-11zM2.5 10.5l3-3 3 3 1.5-1.5 3.5 3.5M10 6.5v.1',
  search: 'M11 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0M10 10l3 3',
  terminal: 'm3.5 5 3 3-3 3M8 11.5h4.5',
  edit: 'M10.5 3 13 5.5 6 12.5l-3 .5.5-3z',
  globe: 'M13.5 8a5.5 5.5 0 1 1-11 0 5.5 5.5 0 0 1 11 0M2.5 8h11M8 2.5c2 2 2 9 0 11M8 2.5c-2 2-2 9 0 11',
  tool: 'M13 5a3 3 0 0 1-4 2.8L5 12a1.4 1.4 0 0 1-2-2l4.2-4A3 3 0 0 1 11 3L9.5 4.7l1.8 1.8z',
  thought: 'M8 3.2a4.6 4.6 0 0 1 0 9.2c-.8 0-1.5-.2-2.2-.5l-2.4.7.8-2.1A4.6 4.6 0 0 1 8 3.2',
  shield: 'M8 2.2 3.2 4v3.7c0 3 2 5 4.8 6.1 2.8-1.1 4.8-3.1 4.8-6.1V4zM8 5.5v3M8 10.6v.1',
  undo: 'M5.5 3 3 5.5 5.5 8M3 5.5h6.2a3.6 3.6 0 0 1 0 7.2H6',
  copy: 'M5.5 5.5h8v8h-8zM10.5 5.5v-3h-8v8h3'
} as const

export type IconName = keyof typeof PATHS

export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  )
}

export const StopIcon = () => (
  <svg width={16} height={16} viewBox="0 0 16 16" aria-hidden="true">
    <rect x="4.5" y="4.5" width="7" height="7" rx="1" fill="currentColor" />
  </svg>
)

export function IconButton({ icon, label, onClick, children, className = '', disabled }: { icon?: IconName; label: string; onClick(): void; children?: ReactNode; className?: string; disabled?: boolean }) {
  return (
    <button type="button" className={`icon-button ${className}`} aria-label={label} title={label} onClick={onClick} disabled={disabled}>
      {icon ? <Icon name={icon} /> : children}
    </button>
  )
}

export const Face = memo(function Face({ agent, look, size, busy }: { agent?: Pick<Agent, 'id' | 'look'> | null; look?: AgentLook; size: number; busy?: boolean }) {
  const l = look ?? (agent ? agentLook(agent) : CLOTH_LOOK)
  const url = useMemo(() => patternStill(lookTheme(l), 3 + l.seed * 0.37, Math.round(size * Math.min(window.devicePixelRatio || 1, 2))), [l.pattern, l.hue, l.seed, size])
  const eye = { width: Math.max(3, Math.round(size * 0.13)), height: Math.max(3, Math.round(size * 0.13)) }
  return (
    <span className={`face${busy ? ' busy' : ''}`} aria-hidden="true" style={{ width: size, height: size, borderRadius: Math.round(size * 0.28), background: url ? undefined : `hsl(${l.hue} 60% 38%)` }}>
      {url && <img src={url} alt="" />}
      <span style={{ gap: Math.round(size * 0.16), marginTop: -Math.round(size * 0.08) }}>
        <i style={eye} />
        <i style={eye} />
      </span>
    </span>
  )
})

export interface MenuItem {
  key: string
  name: string
  hint?: string
  face?: Pick<Agent, 'id' | 'look'> | null
  on?: boolean
  pick(): void
}

export function MenuList({ items, at, label, id, onHover }: { items: MenuItem[]; at: number; label: string; id?: string; onHover?(i: number): void }) {
  const list = useRef<HTMLDivElement>(null)
  const scroll = (el: HTMLElement | null) => el?.scrollIntoView({ block: 'nearest' })
  return (
    <div ref={list} className="menu-list" role="listbox" aria-label={label} id={id}>
      {items.map((m, i) => (
        <div key={m.key} id={id && `${id}-${i}`} ref={i === at ? scroll : undefined} role="option" aria-selected={i === at} className={`menu-item${i === at ? ' at' : ''}`} onPointerMove={() => i !== at && onHover?.(i)} onPointerDown={(e) => e.preventDefault()} onClick={m.pick}>
          {m.face !== undefined && <Face agent={m.face} size={26} />}
          <span className="grow">
            <b>{m.name}</b>
            {m.hint && <small>{m.hint}</small>}
          </span>
          {m.on && <Icon name="check" />}
        </div>
      ))}
    </div>
  )
}

export function Dropdown({ label, button, items, search, up, footer, className = '' }: { label: string; button: ReactNode; items: MenuItem[]; search?: string; up?: boolean; footer?: { name: string; pick(): void }; className?: string }) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [at, setAt] = useState(0)
  const close = () => setOpen(false)
  const ref = useDismiss(open, close)
  const q = query.trim().toLowerCase()
  const shown = q ? items.filter((i) => `${i.name} ${i.hint ?? ''}`.toLowerCase().includes(q)) : items
  const all: MenuItem[] = [...shown, ...(footer ? [{ key: 'footer', ...footer }] : [])].map((i) => ({ ...i, pick: () => (close(), i.pick()) }))
  const toggle = () => {
    setQuery('')
    setAt(Math.max(0, items.findIndex((i) => i.on)))
    setOpen(!open)
  }
  const key = (e: KeyboardEvent) => {
    if (!open || !all.length) return
    if (e.key === 'ArrowDown') setAt((at + 1) % all.length)
    else if (e.key === 'ArrowUp') setAt((at + all.length - 1) % all.length)
    else if (e.key === 'Enter' || (e.key === ' ' && !search)) all[at]?.pick()
    else if (e.key === 'Tab') return close()
    else return
    e.preventDefault()
  }
  return (
    <div ref={ref} className={`dropdown ${className}`} onKeyDown={key}>
      <button type="button" className="quiet" aria-label={label} title={label} aria-haspopup="listbox" aria-expanded={open} onClick={toggle}>
        {button}
        <Icon name="down" size={12} />
      </button>
      {open && (
        <div className={`popover${up ? ' up' : ''}`}>
          {search && <input autoFocus type="search" className="input" aria-label={search} placeholder={search} value={query} onChange={(e) => (setQuery(e.target.value), setAt(0))} />}
          <MenuList items={all} at={at} label={label} onHover={setAt} />
          {!all.length && <p className="empty">Nothing matches “{query}”</p>}
        </div>
      )}
    </div>
  )
}

export function Copy({ text, onCopy }: { text: string; onCopy(text: string): void }) {
  const [done, setDone] = useBriefly(1500)
  return <IconButton icon={done ? 'check' : 'copy'} label={done ? 'Copied' : 'Copy'} className="copy" onClick={() => (onCopy(text), setDone())} />
}
