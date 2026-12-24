import { useState } from 'react'
import clsx from 'clsx'
import { Warning } from '@phosphor-icons/react'
import { warned } from '@shared/failures'
import type { CustomTool, CustomToolKind } from '@shared/types'
import { appName } from '@shared/mcp-setup'
import { api, useEvent } from '@/lib/api'
import { useCachedState } from '@/lib/cache'
import { pretty } from '@/lib/format'
import { useSyncEffect } from '@/lib/hooks'
import { isMobile } from '@/lib/platform'
import { attempt } from '@/lib/store'
import { Button, Modal, confirmAction } from '@/components/ui'

const DOES: Record<CustomToolKind, string> = {
  http: 'It calls a web address.',
  javascript: 'It runs a script.',
  command: 'It runs a command.',
  prompt: 'It asks a model.'
}

const LABELS: Record<string, string> = { url: 'Address', method: 'Method', headers: 'Headers', body: 'Body', code: 'Script', command: 'Program', args: 'Arguments', cwd: 'Folder', timeoutMs: 'Time limit (ms)', system: 'Instructions', prompt: 'Prompt', model: 'Model' }

export function WaitingTools() {
  const [tools, setTools] = useCachedState<CustomTool[]>('tools:custom', [])
  const [checking, setChecking] = useState<string | null>(null)
  const load = () => void api.tools.list().then(setTools, warned('listing tools'))
  useSyncEffect(load, [])
  useEvent('tools', load)
  const waiting = tools.filter((t) => t.waitingFrom)
  const open = waiting.find((t) => t.id === checking)
  if (!waiting.length) return null

  const remove = async (t: CustomTool) => {
    if (!(await confirmAction(`This deletes the tool ${appName(t.waitingFrom ?? '')} made.`, { title: `Remove “${t.name}”?`, confirmLabel: 'Remove', danger: true }))) return
    await attempt(() => api.tools.remove(t.id))
    load()
  }
  const approve = async (t: CustomTool) => {
    if (await attempt(() => api.tools.approve(t.id, t.updatedAt), 'Tool turned on')) setChecking(null)
    load()
  }

  return (
    <section aria-labelledby="mcp-waiting" className="grid gap-3 rounded-xl border border-warn/60 bg-elev p-4">
      <h2 id="mcp-waiting" className="text-ui font-semibold">
        Waiting for your OK
      </h2>
      <ul className="grid gap-3">
        {waiting.map((t) => (
          <li key={t.id} className="flex flex-wrap items-center gap-3">
            <Warning size={16} className="shrink-0 text-warn" aria-hidden="true" />
            <div className="min-w-[200px] flex-1">
              <div className="text-ui font-semibold">
                {appName(t.waitingFrom ?? '')} made a tool called “{t.name}”
              </div>
              <div className="text-caption text-muted">
                {DOES[t.kind]} {isMobile ? 'Off until you check it on your computer.' : 'Off until you check it.'}
              </div>
            </div>
            {!isMobile && (
              <div className="flex gap-2">
                <Button size="sm" variant="primary" aria-label={`Check ${t.name}`} onClick={() => setChecking(t.id)}>
                  Check it
                </Button>
                <Button size="sm" aria-label={`Remove ${t.name}`} onClick={() => void remove(t)}>
                  Remove
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {open && !isMobile && (
        <Modal
          open
          onClose={() => setChecking(null)}
          width={640}
          title={`Check “${open.name}”`}
          footer={
            <>
              <Button variant="ghost" onClick={() => setChecking(null)}>
                Leave it off
              </Button>
              <Button variant="primary" onClick={() => void approve(open)}>
                Turn on
              </Button>
            </>
          }
        >
          <div className="grid gap-4">
            <p className="text-ui">{DOES[open.kind]} Once it’s on, every chat can use it.</p>
            <Part label={`What ${appName(open.waitingFrom ?? '')} says it does`} text={open.description} />
            {Object.entries(open.config)
              .filter(([, v]) => v !== '' && v !== null && v !== undefined)
              .map(([k, v]) => (
                <Part key={k} label={LABELS[k] ?? k} text={typeof v === 'string' ? v : pretty(v)} mono />
              ))}
            {open.params.length > 0 && <Part label="What a chat gives it" text={open.params.map((p) => `${p.name}: ${p.description || p.type}`).join('\n')} />}
          </div>
        </Modal>
      )}
    </section>
  )
}

function Part({ label, text, mono }: { label: string; text: string; mono?: boolean }) {
  return (
    <div className="grid gap-1">
      <h3 className="text-caption font-semibold text-muted">{label}</h3>
      <div className={clsx('selectable max-h-[260px] overflow-auto whitespace-pre-wrap break-words rounded-card border border-line bg-panel px-3 py-2', mono ? 'font-mono text-caption' : 'text-ui')} translate={mono ? 'no' : undefined}>
        {text}
      </div>
    </div>
  )
}
