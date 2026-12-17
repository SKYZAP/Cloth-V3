import { useEffect, useRef, useState } from 'react'
import clsx from 'clsx'
import { motion } from 'motion/react'
import { ChatCircleDots, Check, PaperPlaneRight } from '@phosphor-icons/react'
import type { PendingQuestion } from '@shared/types'
import { isMobile } from '@/lib/platform'

/** Inline question from the agent (`ask_user`): pick an option, type an answer, or skip. */
export function QuestionCard({ question, onAnswer }: { question: PendingQuestion; onAnswer(answer: string | null): Promise<void> | void }) {
  const [busy, setBusy] = useState(false)
  const [picked, setPicked] = useState<string[]>([])
  const [other, setOther] = useState('')
  const send = async (answer: string | null) => {
    setBusy(true)
    try {
      await onAnswer(answer)
    } finally {
      setBusy(false)
    }
  }
  const multiAnswer = [...picked, other.trim()].filter(Boolean).join(', ')
  const submitTyped = () => {
    if (question.multiple) {
      if (multiAnswer) void send(multiAnswer)
    } else if (other.trim()) void send(other.trim())
  }

  // Number keys 1–9 pick single-select options immediately when no text field or dialog is focused.
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => undefined)
  keyRef.current = (e: KeyboardEvent) => {
    if (busy || question.multiple || !question.options.length || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return
    const t = e.target as HTMLElement | null
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable || !!t.closest('.xterm') || !!t.closest('[role="dialog"]'))) return
    if (document.querySelector('[role="dialog"]')) return
    const n = Number(e.key)
    if (n >= 1 && n <= Math.min(9, question.options.length)) {
      e.preventDefault()
      void send(question.options[n - 1])
    }
  }
  useEffect(() => {
    if (isMobile) return
    const onKey = (e: KeyboardEvent) => keyRef.current(e)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -6, transition: { duration: 0.16 } }}
      transition={{ type: 'spring', stiffness: 380, damping: 28 }}
      className="mb-4 overflow-hidden rounded-xl border border-line bg-elev"
    >
      <div className="flex items-center gap-2 border-b border-line px-3.5 py-2.5">
        <ChatCircleDots size={14} className="shrink-0 text-warn" />
        <span className="flex-1 text-caption font-medium text-warn">Question for you</span>
        <span className="font-mono text-micro text-dim">Waiting</span>
      </div>
      <div className="space-y-3 p-3">
        <div className="selectable whitespace-pre-wrap text-body leading-relaxed text-fg">{question.question}</div>
        {question.options.length > 0 && (
          <div className="flex flex-col gap-1.5">
            {question.options.map((o, i) => {
              const on = picked.includes(o)
              return (
                <button
                  key={o}
                  disabled={busy}
                  onClick={() => (question.multiple ? setPicked((p) => (on ? p.filter((x) => x !== o) : [...p, o])) : void send(o))}
                  className={clsx(
                    'flex min-h-9 items-center gap-2.5 rounded-lg border px-3 py-1.5 text-left text-ui transition-colors disabled:opacity-50',
                    on ? 'border-crimson-line bg-elev-2 text-fg' : 'border-line bg-bg text-muted hover:border-line-strong hover:text-fg'
                  )}
                >
                  {question.multiple ? (
                    <span className={clsx('flex h-4 w-4 shrink-0 items-center justify-center rounded border', on ? 'border-crimson bg-crimson text-white' : 'border-line-strong')}>
                      {on && <Check size={10} weight="bold" />}
                    </span>
                  ) : (
                    <span className="w-4 shrink-0 font-mono text-caption text-dim">{i + 1}</span>
                  )}
                  <span className="min-w-0 flex-1">{o}</span>
                </button>
              )
            })}
          </div>
        )}
        {question.allowOther && (
          <div className="flex items-center gap-2">
            <input
              value={other}
              disabled={busy}
              onChange={(e) => setOther(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  submitTyped()
                }
              }}
              aria-label="Your answer"
              placeholder={question.options.length ? 'Or type your own answer' : 'Type your answer'}
              className="h-9 min-w-0 flex-1 rounded-lg border border-line bg-bg px-3 text-ui text-fg outline-none placeholder:text-dim focus:border-crimson-line"
            />
            {!question.multiple && (
              <button
                disabled={busy || !other.trim()}
                onClick={submitTyped}
                title="Send answer"
                aria-label="Send answer"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-crimson text-white transition-colors hover:bg-crimson-hi disabled:bg-elev-2 disabled:text-dim"
              >
                <PaperPlaneRight size={14} weight="fill" />
              </button>
            )}
          </div>
        )}
        <div className="flex items-center gap-2">
          {question.multiple && (
            <button
              disabled={busy || !multiAnswer}
              onClick={submitTyped}
              className="h-8 rounded-lg bg-crimson px-3.5 text-ui font-semibold text-white transition-colors hover:bg-crimson-hi disabled:bg-elev-2 disabled:text-dim"
            >
              Send answer
            </button>
          )}
          <div className="flex-1" />
          <button
            disabled={busy}
            onClick={() => void send(null)}
            title="Let the agent continue with its best judgement"
            className="h-8 rounded-lg px-2.5 text-caption text-dim transition-colors hover:bg-elev-2 hover:text-muted disabled:opacity-50"
          >
            Skip question
          </button>
        </div>
      </div>
    </motion.div>
  )
}
