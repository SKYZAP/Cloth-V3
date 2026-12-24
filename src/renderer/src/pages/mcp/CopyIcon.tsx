import { useState } from 'react'
import { Check, Copy } from '@phosphor-icons/react'

export function CopyIcon({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false)
  return (
    <button
      type="button"
      className="flex h-7 w-7 shrink-0 items-center justify-center rounded border border-line bg-elev text-dim hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line"
      title={label}
      aria-label={done ? 'Copied' : label}
      onClick={() => {
        void navigator.clipboard.writeText(text)
        setDone(true)
        setTimeout(() => setDone(false), 1200)
      }}
    >
      {done ? <Check size={13} className="text-ok" /> : <Copy size={13} />}
    </button>
  )
}
