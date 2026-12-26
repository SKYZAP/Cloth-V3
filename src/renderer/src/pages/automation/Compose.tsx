import { useEffect, useRef, useState } from 'react'
import clsx from 'clsx'
import { Loader2 } from 'lucide-react'
import type { AutomationDraft } from '@shared/types'
import { api } from '@/lib/api'
import { openSettings } from '@/lib/settings-place'
import { useApp } from '@/lib/store'
import { Button } from '@/components/ui'
import { FOCUS } from './focus'
import { IDEAS } from './ideas'

export function Compose({ initial = '', onCancel, onDraft, onScratch }: { initial?: string; onCancel(): void; onDraft(asked: string, draft: AutomationDraft): void; onScratch(asked: string): void }) {
  const [text, setText] = useState(initial)
  const [drafting, setDrafting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [empty, setEmpty] = useState(false)
  const ref = useRef<HTMLTextAreaElement>(null)
  const settings = useApp((s) => s.settings)
  useEffect(() => {
    const el = ref.current
    el?.focus()
    el?.setSelectionRange(el.value.length, el.value.length)
  }, [])

  const draft = async () => {
    const description = text.trim()
    if (drafting) return
    if (!description) {
      setEmpty(true)
      ref.current?.focus()
      return
    }
    setEmpty(false)
    setDrafting(true)
    setError(null)
    try {
      onDraft(description, await api.workflows.draftAutomation(description))
    } catch (err) {
      setError(err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(err))
      setDrafting(false)
    }
  }
  return (
    <div>
      <div className="mx-auto max-w-[744px] pb-12">
        <label htmlFor="automation-description" className="mb-2 block text-body font-semibold">
          What should happen, and when?
        </label>
        <div className="rounded-[16px] border border-line-strong bg-panel p-3 focus-within:border-crimson-line">
          <textarea
            id="automation-description"
            ref={ref}
            value={text}
            disabled={drafting}
            onChange={(e) => {
              setText(e.target.value)
              if (e.target.value.trim()) setEmpty(false)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                e.preventDefault()
                void draft()
              }
            }}
            placeholder="Every weekday at 8:30, run the tests in my Cloth folder and tell me what broke…"
            aria-invalid={empty || undefined}
            aria-describedby={empty ? 'draft-empty' : error ? 'draft-error' : undefined}
            className="min-h-[92px] w-full resize-none bg-transparent px-1 py-0.5 text-body leading-relaxed text-fg outline-none placeholder:text-dim disabled:opacity-70"
          />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" className={FOCUS} disabled={drafting} onClick={onCancel}>
              Cancel
            </Button>
            <Button variant="primary" className={FOCUS} disabled={drafting} onClick={() => void draft()} title="Draft it (Ctrl+Enter)">
              Draft it
            </Button>
          </div>
        </div>
        {empty && (
          <p id="draft-empty" role="alert" className="mt-1.5 text-ui text-danger-hi">
            Describe what the automation should do first.
          </p>
        )}

        {drafting ? (
          <p role="status" className="mt-3.5 flex items-center gap-2 text-ui text-muted">
            <Loader2 size={14} aria-hidden="true" className="animate-spin motion-reduce:animate-none" />
            Working out the steps…
          </p>
        ) : error ? (
          <div id="draft-error" role="alert" className="mt-3.5 grid gap-2 text-ui">
            <p className="text-danger-hi">Cloth couldn’t draft it: {error}</p>
            <p className="text-muted">{settings?.defaultModel ? 'Try again, or fill in the steps yourself.' : 'Set a default model in Settings to draft automations.'}</p>
            <div className="flex flex-wrap gap-2">
              {!settings?.defaultModel && (
                <Button className={FOCUS} onClick={() => openSettings('defaultModel')}>
                  Open Settings
                </Button>
              )}
              <Button className={FOCUS} onClick={() => onScratch(text.trim())}>
                Fill it in myself
              </Button>
            </div>
          </div>
        ) : null}

        {!drafting && (
          <div className="mt-4 grid gap-1.5">
            <h2 className="mb-1 text-ui font-semibold">Start from an example</h2>
            {IDEAS.map((i) => (
              <button
                key={i.title}
                type="button"
                onClick={() => {
                  setText(i.text)
                  setError(null)
                  setEmpty(false)
                  ref.current?.focus()
                }}
                className={clsx('rounded-[11px] border border-line px-3 py-2.5 text-left text-ui text-muted hover:border-line-strong hover:bg-panel hover:text-fg', FOCUS)}
              >
                <span className="font-medium text-fg">{i.title}</span> · {i.sub}
              </button>
            ))}
            {!error && (
              <button type="button" onClick={() => onScratch(text.trim())} className={clsx('mt-1 h-8 justify-self-start rounded text-ui text-dim underline-offset-2 hover:text-fg hover:underline', FOCUS)}>
                Or fill in the steps yourself
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
