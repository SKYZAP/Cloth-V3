import { useEffect, useRef, useState } from 'react'
import clsx from 'clsx'
import { AnimatePresence, motion } from 'motion/react'
import { Question, Warning } from '@phosphor-icons/react'
import { useBackHandler } from '@/lib/back'

export interface ConfirmOptions {
  title?: string
  confirmLabel?: string
  cancelLabel?: string
  danger?: boolean
  alternative?: string
}

export type ConfirmChoice = 'confirm' | 'alternative' | 'cancel'

interface Request extends ConfirmOptions {
  id: number
  message: string
  resolve(choice: ConfirmChoice): void
}

let seq = 0
let push: ((r: Request) => void) | null = null
const pending: Request[] = []

export function confirmAction(message: string, opts: ConfirmOptions = {}): Promise<boolean> {
  return chooseAction(message, opts).then((c) => c === 'confirm')
}

export function chooseAction(message: string, opts: ConfirmOptions = {}): Promise<ConfirmChoice> {
  return new Promise((resolve) => {
    const req: Request = { ...opts, id: ++seq, message, resolve }
    if (push) push(req)
    else pending.push(req)
  })
}

export function ConfirmHost() {
  const [queue, setQueue] = useState<Request[]>([])
  useEffect(() => {
    push = (r) => setQueue((q) => [...q, r])
    if (pending.length) setQueue((q) => [...q, ...pending.splice(0)])
    return () => {
      push = null
    }
  }, [])
  const current = queue[0]
  const close = (choice: ConfirmChoice) => {
    if (!current) return
    current.resolve(choice)
    setQueue((q) => q.slice(1))
  }
  return <AnimatePresence>{current && <Dialog key={current.id} req={current} onClose={close} />}</AnimatePresence>
}

function Dialog({ req, onClose }: { req: Request; onClose(choice: ConfirmChoice): void }) {
  const confirmRef = useRef<HTMLButtonElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const done = useRef(false)
  const finish = (choice: ConfirmChoice) => {
    if (done.current) return
    done.current = true
    onClose(choice)
  }
  useBackHandler(true, () => finish('cancel'))
  useEffect(() => {
    ;(req.danger ? cancelRef : confirmRef).current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        finish('cancel')
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])
  const Icon = req.danger ? Warning : Question
  const [first, ...rest] = req.message.split(/\n\n+/)
  return (
    <motion.div
      data-dims
      className="fixed inset-0 z-[90] flex items-center justify-center bg-black/55 backdrop-blur-[3px]"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, transition: { duration: 0.15 } }}
      onMouseDown={() => finish('cancel')}
    >
      <motion.div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={`confirm-title-${req.id}`}
        aria-describedby={`confirm-body-${req.id}`}
        initial={{ opacity: 0, scale: 0.95, y: 10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.97, y: 6, transition: { duration: 0.14 } }}
        transition={{ type: 'spring', stiffness: 420, damping: 32 }}
        onMouseDown={(e) => e.stopPropagation()}
        className="w-[440px] max-w-[calc(100vw-32px)] overflow-hidden rounded-[14px] border border-line-strong bg-panel shadow-[0_24px_60px_-12px_rgb(0_0_0/0.8)]"
      >
        <div className="flex gap-3.5 px-5 pt-5">
          <div className={clsx('flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px]', req.danger ? 'bg-danger-soft text-danger-hi' : 'bg-elev-2 text-muted')}>
            <Icon size={18} weight="fill" />
          </div>
          <div className="min-w-0 pt-0.5">
            <div id={`confirm-title-${req.id}`} className="text-body font-semibold tracking-tight text-fg">
              {req.title ?? first}
            </div>
            <div id={`confirm-body-${req.id}`} className="selectable mt-1.5 space-y-2 text-ui leading-relaxed text-muted">
              {(req.title ? [first, ...rest] : rest).map((p, i) => (
                <p key={i} className="whitespace-pre-wrap break-words">
                  {p}
                </p>
              ))}
            </div>
          </div>
        </div>
        <div className="mt-5 flex justify-end gap-2 border-t border-line bg-bg/40 px-5 py-3.5">
          <button
            ref={cancelRef}
            onClick={() => finish('cancel')}
            className="h-8 rounded-lg border border-line-strong px-3.5 text-ui font-medium text-muted transition-colors hover:border-line-strong hover:bg-elev-2 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line"
          >
            {req.cancelLabel ?? 'Cancel'}
          </button>
          {req.alternative && (
            <button
              onClick={() => finish('alternative')}
              className="h-8 rounded-lg border border-line-strong px-3.5 text-ui font-medium text-fg transition-colors hover:bg-elev-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line"
            >
              {req.alternative}
            </button>
          )}
          <button
            ref={confirmRef}
            onClick={() => finish('confirm')}
            className={clsx(
              'h-8 rounded-lg px-3.5 text-ui font-semibold text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-offset-panel',
              req.danger ? 'bg-danger hover:bg-danger-hi focus-visible:ring-danger' : 'bg-crimson hover:bg-crimson-hi focus-visible:ring-crimson-line'
            )}
          >
            {req.confirmLabel ?? 'Confirm'}
          </button>
        </div>
      </motion.div>
    </motion.div>
  )
}
