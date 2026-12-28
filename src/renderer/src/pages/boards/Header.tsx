import { useRef, type ReactNode } from 'react'
import { CaretUpDown, MagnifyingGlass, Plus, X } from '@phosphor-icons/react'
import { useWindowKey } from '@/lib/hooks'
import { Button, IconButton, Input, PageHeader, PageTitle } from '@/components/ui'

export function BoardHeader({ title, beside, onSwitch, query, onQuery, onNew, newBlocked, children }: { title: string; beside?: ReactNode; onSwitch?(at: { x: number; y: number }): void; query: string | null; onQuery(q: string | null): void; onNew(): void; newBlocked?: string; children: ReactNode }) {
  const searchRef = useRef<HTMLInputElement>(null)
  useWindowKey(
    (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'f') return
      if (document.querySelector('[role="dialog"][aria-modal="true"], [role="alertdialog"]')) return
      e.preventDefault()
      if (query === null) onQuery('')
      else {
        searchRef.current?.focus()
        searchRef.current?.select()
      }
    },
    [query, onQuery]
  )
  return (
    <PageHeader
      title={
        <span className="flex min-w-0 items-center gap-1.5">
          <PageTitle>{title}</PageTitle>
          {onSwitch && (
            <IconButton
              aria-label="Switch board"
              title="Switch board"
              aria-haspopup="menu"
              className="shrink-0"
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect()
                onSwitch({ x: r.left, y: r.bottom + 4 })
              }}
            >
              <CaretUpDown size={15} />
            </IconButton>
          )}
          {beside && <span className="ml-2 shrink-0">{beside}</span>}
        </span>
      }
      actions={
        <>
          {query !== null && (
            <span className="relative w-56 mobile:order-last mobile:w-full">
              <MagnifyingGlass size={14} aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-dim" />
              <Input
                ref={searchRef}
                autoFocus
                aria-label="Search tickets"
                placeholder="Search tickets…"
                className="h-8 pr-8 pl-8"
                value={query}
                onChange={(e) => onQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== 'Escape') return
                  e.preventDefault()
                  e.stopPropagation()
                  if (query) onQuery('')
                  else onQuery(null)
                }}
              />
              <IconButton aria-label="Close search" title="Close search" className="absolute top-1/2 right-0.5 -translate-y-1/2" onClick={() => onQuery(null)}><X size={13} /></IconButton>
            </span>
          )}
          {children}
          <Button variant="primary" className="mobile:ml-auto" icon={<Plus size={14} weight="bold" />} disabled={!!newBlocked} title={newBlocked} onClick={onNew}>New ticket</Button>
        </>
      }
    />
  )
}
