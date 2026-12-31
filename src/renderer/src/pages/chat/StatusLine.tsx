import { useEffect, useRef, useState, type ReactNode } from 'react'
import clsx from 'clsx'
import { AnimatePresence, motion } from 'motion/react'
import type { Icon } from '@phosphor-icons/react'
import type { ChatSession } from '@shared/types'
import { effortFor, effortLabel, effortOptions, type Effort } from '@shared/effort'
import { isMobile } from '@/lib/platform'
import { ModelMenu } from '@/components/ModelPicker'
import { BottomSheet } from '@/components/BottomSheet'

export { effortLabel }

type Update = (p: Partial<ChatSession>) => Promise<void>

export function ComposerPopover({
  trigger,
  width,
  sheetTitle,
  role = 'dialog',
  align = 'left',
  side = 'top',
  className,
  open: openProp,
  onOpen,
  children
}: {
  trigger(open: boolean, toggle: () => void): ReactNode
  width: number
  sheetTitle: string
  role?: 'dialog' | 'menu'
  align?: 'left' | 'right'
  side?: 'top' | 'bottom'
  className?: string
  open?: boolean
  onOpen?(open: boolean): void
  children(close: () => void): ReactNode
}) {
  const [own, setOwn] = useState(false)
  const open = openProp ?? own
  const setOpen = (on: boolean) => (onOpen ? onOpen(on) : setOwn(on))
  const latest = useRef(setOpen)
  latest.current = setOpen
  const wrap = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open || isMobile) return
    const onDown = (e: MouseEvent) => {
      const target = e.target as Element
      if (!wrap.current?.contains(target) && !target.closest?.('[aria-modal="true"]')) latest.current(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || document.querySelector('[aria-modal="true"]')) return
      latest.current(false)
      wrap.current?.querySelector<HTMLElement>('[aria-expanded]')?.focus()
    }
    const onBlur = () => document.activeElement?.tagName === 'IFRAME' && latest.current(false)
    window.addEventListener('blur', onBlur)
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('blur', onBlur)
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])
  const close = () => setOpen(false)
  return (
    <div ref={wrap} className={clsx('relative', className ?? 'shrink-0')}>
      {trigger(open, () => setOpen(!open))}
      {isMobile ? (
        <BottomSheet open={open} onClose={close} title={sheetTitle} portal>
          {children(close)}
        </BottomSheet>
      ) : (
        <AnimatePresence>
          {open && (
            <motion.div
              role={role}
              aria-label={sheetTitle}
              initial={{ opacity: 0, y: side === 'top' ? 6 : -6, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: side === 'top' ? 4 : -4, scale: 0.98, transition: { duration: 0.12 } }}
              transition={{ type: 'spring', stiffness: 460, damping: 32 }}
              style={{ width, transformOrigin: `${side === 'top' ? 'bottom' : 'top'} ${align}` }}
              className={clsx(
                'absolute z-40 flex max-h-[min(520px,70vh)] max-w-[calc(100vw-32px)] flex-col overflow-hidden rounded-xl border border-line-strong bg-elev shadow-[0_24px_60px_-18px_rgb(0_0_0/0.6)]',
                side === 'top' ? 'bottom-full mb-2' : 'top-full mt-1.5',
                align === 'left' ? 'left-0' : 'right-0'
              )}
            >
              {children(close)}
            </motion.div>
          )}
        </AnimatePresence>
      )}
    </div>
  )
}

export function ModelEffortMenu({ session, update, reasoning, efforts, onPicked }: { session: ChatSession; update: Update; reasoning: boolean; efforts?: readonly Effort[]; onPicked(): void }) {
  const list = (
    <div key="list" className="flex min-h-0 flex-1 flex-col" style={{ height: isMobile ? undefined : 360 }}>
      <ModelMenu autoFocus={!isMobile} value={session.model} onChange={(model) => void update({ model }).then(() => !reasoning && onPicked())} />
    </div>
  )
  const effort = reasoning && (
    <div key="effort" className={clsx('shrink-0 px-3 py-2.5', isMobile ? 'border-b border-line' : 'border-t border-line')}>
      <div className="mb-1.5 flex items-baseline justify-between text-caption">
        <span className="font-medium text-fg">Reasoning</span>
        <span className="text-dim">More takes longer</span>
      </div>
      <Segmented value={effortFor(session.thinking, efforts)} onChange={(thinking) => void update({ thinking })} options={effortOptions(efforts)} label="Reasoning" />
    </div>
  )
  return <>{isMobile ? [effort, list] : [list, effort]}</>
}

export function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
  disabled = [],
  size = 'md'
}: {
  value: T
  onChange(v: T): void
  options: { value: T; label: string; icon?: Icon; title?: string }[]
  label: string
  disabled?: string[]
  size?: 'sm' | 'md'
}) {
  return (
    <div role="group" aria-label={label} className={clsx('flex border border-line bg-bg', size === 'sm' ? 'rounded-[8px] p-[2px]' : 'rounded-[10px] p-[3px]')}>
      {options.map((o) => {
        const on = o.value === value
        return (
          <button
            key={o.value}
            aria-pressed={on}
            disabled={disabled.includes(o.value)}
            title={o.title}
            onClick={() => onChange(o.value)}
            className={clsx(
              'flex min-w-0 flex-1 items-center justify-center gap-1.5 transition-colors disabled:opacity-40',
              size === 'sm' ? 'h-6 rounded-[6px] px-1.5 text-caption' : 'h-7 rounded-[7px] px-2 text-caption',
              on ? 'bg-elev-2 text-fg shadow-sm' : 'text-dim hover:text-muted'
            )}
          >
            {o.icon && <o.icon size={13} weight={on ? 'fill' : 'regular'} className="shrink-0" />}
            <span className="truncate">{o.label}</span>
          </button>
        )
      })}
    </div>
  )
}
