import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { ArrowUp, ChatCircleDots, Eraser, SpinnerGap, X } from '@phosphor-icons/react'
import { api } from '@/lib/api'
import { useHarness } from '@/lib/harness'
import { Markdown } from '@/components/Markdown'

interface SideTurn {
  id: number
  role: 'user' | 'assistant'
  text: string
  error?: boolean
}

let turnSeq = 0

/**
 * Floating tangential Side Chat popover (⌘; — Claude Code Desktop ergonomics).
 * Uses the active thread's model & recent messages as read-only context without modifying thread history.
 */
export function SideChat({ sessionId, sessionTitle }: { sessionId: string; sessionTitle: string }) {
  const open = useHarness((s) => s.sideChatOpen)
  const setOpen = useHarness((s) => s.setSideChatOpen)
  const [turnsBySession, setTurnsBySession] = useState<Record<string, SideTurn[]>>({})
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const logRef = useRef<HTMLDivElement>(null)

  const turns = turnsBySession[sessionId] ?? []

  useEffect(() => {
    if (open) requestAnimationFrame(() => inputRef.current?.focus())
  }, [open, sessionId])

  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight
  }, [turns.length, busy, open])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        setOpen(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, setOpen])

  const append = (t: SideTurn) =>
    setTurnsBySession((prev) => ({
      ...prev,
      [sessionId]: [...(prev[sessionId] ?? []), t]
    }))

  const ask = async () => {
    const q = input.trim()
    if (!q || busy) return
    setInput('')
    const history = turns.filter((t) => !t.error).map((t) => ({ role: t.role, text: t.text }))
    append({ id: ++turnSeq, role: 'user', text: q })
    setBusy(true)
    try {
      const answer = await api.chat.sideAsk(sessionId, q, history)
      append({ id: ++turnSeq, role: 'assistant', text: answer })
    } catch (err) {
      append({ id: ++turnSeq, role: 'assistant', text: err instanceof Error ? err.message : String(err), error: true })
    } finally {
      setBusy(false)
      requestAnimationFrame(() => inputRef.current?.focus())
    }
  }

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          role="dialog"
          aria-label="Quick side chat"
          initial={{ opacity: 0, y: 12, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 10, scale: 0.98 }}
          transition={{ duration: 0.16 }}
          className="fixed bottom-20 right-6 z-40 flex w-[380px] max-w-[calc(100vw-32px)] flex-col overflow-hidden rounded-xl border border-line-strong bg-panel shadow-[0_24px_60px_-14px_rgb(0_0_0/0.85)]"
        >
          <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-line bg-elev/60 px-3">
            <div className="flex min-w-0 items-center gap-2">
              <ChatCircleDots size={14} className="shrink-0 text-muted" />
              <span className="truncate text-ui font-medium text-fg">Side chat</span>
              <kbd className="rounded border border-line bg-bg px-1 py-px font-mono text-micro text-dim">⌘;</kbd>
            </div>
            <div className="flex items-center gap-1">
              {turns.length > 0 && (
                <button
                  type="button"
                  onClick={() => setTurnsBySession((p) => ({ ...p, [sessionId]: [] }))}
                  aria-label="Clear side chat"
                  title="Clear side chat"
                  className="flex h-6 w-6 items-center justify-center rounded-md text-dim transition-colors hover:bg-elev-2 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line"
                >
                  <Eraser size={13} />
                </button>
              )}
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close side chat"
                className="flex h-6 w-6 items-center justify-center rounded-md text-dim transition-colors hover:bg-elev-2 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line"
              >
                <X size={13} />
              </button>
            </div>
          </div>

          <div ref={logRef} className="max-h-72 min-h-[120px] space-y-2.5 overflow-y-auto px-3 py-3 text-ui">
            {turns.length === 0 ? (
              <p className="text-caption leading-relaxed text-dim">
                Ask a quick tangential question using <span className="text-muted">“{sessionTitle}”</span> as context without adding to the main thread.
              </p>
            ) : (
              turns.map((t) =>
                t.role === 'user' ? (
                  <div key={t.id} className="ml-6 rounded-lg border border-line bg-elev px-2.5 py-1.5 text-ui text-fg">
                    {t.text}
                  </div>
                ) : (
                  <div key={t.id} className={t.error ? 'rounded-lg border border-danger-line bg-danger/10 px-2.5 py-1.5 text-caption text-danger-hi' : 'text-ui leading-relaxed text-fg/95'}>
                    {t.error ? t.text : <Markdown text={t.text} />}
                  </div>
                )
              )
            )}
            {busy && (
              <div className="flex items-center gap-1.5 text-caption text-dim">
                <SpinnerGap size={13} className="animate-spin" />
                <span>Thinking…</span>
              </div>
            )}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault()
              void ask()
            }}
            className="flex items-center gap-1.5 border-t border-line bg-bg/60 p-2"
          >
            <input
              ref={inputRef}
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask a quick question…"
              aria-label="Ask a tangential question"
              className="h-8 min-w-0 flex-1 rounded-md border border-line bg-bg px-2.5 text-ui text-fg outline-none placeholder:text-dim focus:border-crimson-line"
            />
            <button
              type="submit"
              disabled={busy || !input.trim()}
              aria-label="Send side question"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-crimson text-white transition-colors hover:bg-crimson-hi disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line"
            >
              <ArrowUp size={14} weight="bold" />
            </button>
          </form>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
