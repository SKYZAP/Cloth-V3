import { useState } from 'react'
import { Button, Input, Modal, Switch, Textarea } from '@/components/ui'

export function NewTicketModal({ name, agent, noFolder, onClose, onCreate }: { name: string; agent?: string; noFolder?: boolean; onClose(): void; onCreate(input: { title: string; goal: string; auto: boolean }): Promise<boolean> }) {
  const [title, setTitle] = useState('')
  const [goal, setGoal] = useState('')
  const [auto, setAuto] = useState(!noFolder)
  const [busy, setBusy] = useState(false)
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!title.trim() || busy) return
    setBusy(true)
    const ok = await onCreate({ title: title.trim(), goal: goal.trim(), auto: !!agent && auto })
    setBusy(false)
    if (ok) onClose()
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={`New ticket on ${name}`}
      width={500}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" form="new-ticket" loading={busy} disabled={!title.trim()}>{agent && auto ? 'Start work' : 'Add ticket'}</Button>
        </>
      }
    >
      <form id="new-ticket" onSubmit={submit} className="grid gap-4">
        <label className="grid gap-1.5 text-ui font-medium text-muted">
          Title
          <Input className="h-9" value={title} autoFocus autoComplete="off" onChange={(e) => setTitle(e.target.value)} placeholder="Add a search box to the orders page…" />
        </label>
        <label className="grid gap-1.5 text-ui font-medium text-muted">
          What should be true when it’s done?
          <Textarea rows={3} value={goal} onChange={(e) => setGoal(e.target.value)} />
        </label>
        {agent && (
          <div className="flex items-center gap-3 text-ui">
            <div className="min-w-0 flex-1">
              <div className="font-medium">Start now</div>
              <div className="text-caption text-dim">{noFolder ? 'Choose a folder in board settings first' : `${agent} writes a spec first`}</div>
            </div>
            <Switch checked={auto} disabled={noFolder} onChange={setAuto} ariaLabel="Start now" />
          </div>
        )}
      </form>
    </Modal>
  )
}
