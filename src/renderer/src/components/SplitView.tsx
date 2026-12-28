import { createContext, useContext, useEffect, type ReactNode } from 'react'
import { create } from 'zustand'
import clsx from 'clsx'
import { AnimatePresence, motion } from 'motion/react'
import { CaretLeft } from '@phosphor-icons/react'
import { useSideBySide } from '@/lib/platform'
import { useBackHandler } from '@/lib/back'
import { EASE_DRAWER } from './BottomSheet'

const SplitCtx = createContext<{ open: boolean; onBack(): void } | null>(null)
const BackCtx = createContext<(() => void) | null>(null)

export const SplitActiveContext = createContext(true)

export const useDetailOpen = create<{ count: number }>(() => ({ count: 0 }))

export function SplitRoot({ open, onBack, children }: { open: boolean; onBack(): void; children: ReactNode }) {
  const side = useSideBySide()
  const active = useContext(SplitActiveContext)
  const stacked = !side && open && active
  useBackHandler(stacked, onBack)
  useEffect(() => {
    if (!stacked) return
    useDetailOpen.setState((s) => ({ count: s.count + 1 }))
    return () => useDetailOpen.setState((s) => ({ count: s.count - 1 }))
  }, [stacked])
  return (
    <SplitCtx.Provider value={side ? null : { open, onBack }}>
      <div className={side ? 'flex h-full' : 'relative h-full overflow-hidden'}>{children}</div>
    </SplitCtx.Provider>
  )
}

export function SplitDetail({ children }: { children: ReactNode }) {
  const split = useContext(SplitCtx)
  if (!split) return <div className="min-w-0 flex-1">{children}</div>
  return (
    <AnimatePresence initial={false}>
      {split.open && (
        <motion.div
          key="detail"
          initial={{ x: '100%' }}
          animate={{ x: 0 }}
          exit={{ x: '100%' }}
          transition={{ duration: 0.42, ease: EASE_DRAWER }}
          className="absolute inset-0 z-20 bg-bg shadow-[-12px_0_40px_rgb(0_0_0/0.5)]"
        >
          <BackCtx.Provider value={split.onBack}>{children}</BackCtx.Provider>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

export function SplitBack({ className }: { className?: string }) {
  const back = useContext(BackCtx)
  if (!back) return null
  return (
    <button onClick={back} aria-label="Back" className={clsx('-ml-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] text-muted active:bg-elev-2', className)}>
      <CaretLeft size={20} weight="bold" />
    </button>
  )
}
