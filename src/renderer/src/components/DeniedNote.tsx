import { useState } from 'react'
import { motion } from 'motion/react'
import { X } from '@phosphor-icons/react'
import type { PendingApproval } from '@shared/types'
import { attempt } from '@/lib/store'
import { tellChat } from '@/lib/tell'
import { Button, IconButton, Input } from './ui'

const WHAT: Record<PendingApproval['kind'], string> = {
  command: 'The command did not run.',
  write: 'The file was not written.',
  edit: 'The file was not changed.',
  tool: 'The tool was not used.',
  computer: 'Cloth did not use this computer.'
}

export function DeniedNote({ sessionId, kind, onClose }: { sessionId: string; kind: PendingApproval['kind']; onClose(): void }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const send = async () => {
    const said = text.trim()
    if (!said || busy) return
    setBusy(true)
    const ok = await attempt(() => tellChat(sessionId, said).then(() => true))
    setBusy(false)
    if (ok) onClose()
  }
  return (
    <motion.form
      aria-label="After you deny"
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, transition: { duration: 0.14 } }}
      onSubmit={(e) => {
        e.preventDefault()
        void send()
      }}
      className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-dashed border-line-strong px-4 py-2.5"
    >
      <span className="text-ui text-muted">
        <b className="font-medium text-fg">Denied.</b> {WHAT[kind]}
      </span>
      <Input value={text} onChange={(e) => setText(e.target.value)} aria-label="What to do instead (optional)" placeholder="Say what to do instead (optional)" className="h-8 min-w-[200px] flex-1" />
      <Button type="submit" disabled={!text.trim()} loading={busy}>
        Send
      </Button>
      <IconButton type="button" aria-label="Close" onClick={onClose}>
        <X size={14} />
      </IconButton>
    </motion.form>
  )
}
