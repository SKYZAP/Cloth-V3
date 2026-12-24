import { useState } from 'react'
import { Warning } from '@phosphor-icons/react'
import type { Agent } from '@shared/types'
import type { AgentPackAdded, AgentPackPreview } from '@shared/agent-pack'
import { AGENT_PACK_EXT } from '@shared/agent-pack'
import { plural } from '@shared/text'
import { api, useAsync } from '@/lib/api'
import { attempt, useApp } from '@/lib/store'
import { Button, Modal, Spinner } from '@/components/ui'

const BOX = 'mt-0.5 h-4 w-4 shrink-0 accent-crimson'

export function SharePackDialog({ agent, onClose }: { agent: Agent; onClose(): void }) {
  const { data, error } = useAsync(() => api.agents.packChoices(agent.id), [agent.id])
  const [picked, setPicked] = useState<{ skills: string[]; automations: string[] } | null>(null)
  const [busy, setBusy] = useState(false)
  const chosen = picked ?? { skills: data?.skills.filter((s) => s.always).map((s) => s.name) ?? [], automations: data?.automations.map((a) => a.id) ?? [] }
  const flip = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id])
  const save = async () => {
    setBusy(true)
    const done = await attempt(() => api.agents.packSave(agent.id, chosen))
    setBusy(false)
    if (!done) return
    const left = done.leftOut.length ? ` Left out ${plural(done.leftOut.length, 'file')} that can’t go in it: ${done.leftOut.slice(0, 3).join(', ')}${done.leftOut.length > 3 ? '…' : ''}` : ''
    useApp.getState().toast(`Saved ${agent.name} to ${done.file}.${left}`, done.leftOut.length ? 'info' : 'ok')
    onClose()
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={`Share ${agent.name}`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={busy} disabled={!data} onClick={() => void save()}>
            Save file
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        <p className="text-ui text-muted">One file holds the agent, and the skills and automations you pick. Its notes, model, connected apps and collections stay on this computer.</p>
        {error ? (
          <p role="alert" className="text-ui text-danger-hi">{error}</p>
        ) : !data ? (
          <Spinner />
        ) : (
          <>
            {data.automations.length > 0 && (
              <fieldset className="grid gap-1.5">
                <legend className="mb-1.5 text-ui font-semibold">Automations</legend>
                {data.automations.map((a) => (
                  <label key={a.id} className="flex items-start gap-2 text-ui">
                    <input type="checkbox" className={BOX} checked={chosen.automations.includes(a.id)} onChange={() => setPicked({ ...chosen, automations: flip(chosen.automations, a.id) })} />
                    {a.name}
                  </label>
                ))}
              </fieldset>
            )}
            <fieldset className="grid gap-1.5">
              <legend className="mb-1.5 text-ui font-semibold">Skills</legend>
              {data.skills.length === 0 && <p className="text-caption text-dim">No skills to add.</p>}
              <div className="grid max-h-72 gap-2 overflow-y-auto">
                {data.skills.map((s) => (
                  <label key={s.name} className="flex items-start gap-2 text-ui">
                    <input type="checkbox" className={BOX} checked={chosen.skills.includes(s.name)} onChange={() => setPicked({ ...chosen, skills: flip(chosen.skills, s.name) })} />
                    <span className="min-w-0">
                      {s.name}
                      {s.always && <span className="text-caption text-dim"> · it always uses this</span>}
                      <span className="line-clamp-1 text-caption text-dim">{s.description}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          </>
        )}
      </div>
    </Modal>
  )
}

export async function pickAgentPack(): Promise<AgentPackPreview | null> {
  const [file] = (await attempt(() => api.app.pickPaths({ title: 'Choose an agent file', filters: [{ name: 'Cloth agent', extensions: [AGENT_PACK_EXT, 'json'] }] }))) ?? []
  return file ? ((await attempt(() => api.agents.packPreview(file))) ?? null) : null
}

const RISK: Record<string, string> = {
  network: 'has a script that uses the internet',
  shell: 'has a script that starts other programs',
  files: 'has a script that writes or deletes files',
  injection: 'has instructions that try to override yours or hide things from you'
}

const STATE = { new: 'New', same: 'You have this one already', renamed: 'You have a different one with this name, so it is added as' }

export function ImportPackDialog({ preview, onClose, onAdded }: { preview: AgentPackPreview; onClose(): void; onAdded(done: AgentPackAdded): void }) {
  const [busy, setBusy] = useState(false)
  const risks = preview.skills.flatMap((s) => [...new Set(s.findings.map((f) => f.kind))].map((kind) => ({ skill: s.name, kind })))
  const add = async () => {
    setBusy(true)
    const done = await attempt(() => api.agents.packAdd(preview.token))
    setBusy(false)
    if (!done) return
    useApp.getState().toast(`Added ${done.agentName}${done.skills.length ? `, ${plural(done.skills.length, 'skill')}` : ''}${done.automations.length ? `, ${plural(done.automations.length, 'automation')} (off)` : ''}`, 'ok')
    onAdded(done)
  }
  return (
    <Modal
      open
      onClose={onClose}
      width={640}
      title={`Add ${preview.agent.savedAs}?`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={busy} onClick={() => void add()}>
            Add {preview.agent.savedAs}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 text-ui">
        <p className="text-muted">
          From <span className="font-mono text-caption">{preview.file}</span>. Nothing has been added or run yet. Only add files from people you trust.
        </p>
        {risks.length > 0 && (
          <div role="note" className="grid gap-1 rounded-[10px] border border-warn/30 bg-warn/10 p-3">
            <p className="flex items-center gap-2 font-semibold text-warn">
              <Warning size={15} aria-hidden="true" /> Read these before you add it
            </p>
            <ul className="grid gap-0.5 text-caption text-muted">
              {risks.map((r) => (
                <li key={`${r.skill}${r.kind}`}>
                  {r.skill} {RISK[r.kind]}
                </li>
              ))}
            </ul>
          </div>
        )}
        <section className="grid gap-1.5">
          <h3 className="font-semibold">{preview.agent.savedAs} may</h3>
          <ul className="list-disc pl-5 text-muted">
            {preview.agent.can.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
          {preview.agent.purpose && <p className="text-muted">{preview.agent.purpose}</p>}
          <details>
            <summary className="cursor-pointer text-caption text-dim hover:text-fg">Read its instructions</summary>
            <pre className="selectable mt-2 max-h-52 overflow-auto whitespace-pre-wrap rounded-[8px] border border-line bg-elev p-3 text-caption text-muted">{preview.agent.instructions || 'None'}</pre>
          </details>
        </section>
        {preview.skills.length > 0 && (
          <section className="grid gap-2">
            <h3 className="font-semibold">{plural(preview.skills.length, 'skill')}</h3>
            {preview.skills.map((s) => (
              <div key={s.name} className="min-w-0">
                <p>
                  {s.name}{' '}
                  <span className="text-caption text-dim">
                    · {STATE[s.state]}
                    {s.state === 'renamed' ? ` ${s.savedAs}` : ''}
                  </span>
                </p>
                <p className="line-clamp-2 text-caption text-dim">{s.description}</p>
                <details>
                  <summary className="cursor-pointer text-caption text-dim hover:text-fg">{plural(s.files.length, 'file')}</summary>
                  <ul className="mt-1 max-h-36 overflow-auto font-mono text-caption text-muted">
                    {s.files.map((f) => (
                      <li key={f} className="break-all">{f}</li>
                    ))}
                    {s.findings.map((f) => (
                      <li key={`${f.file}:${f.line}:${f.kind}`} className="break-all text-warn">
                        {f.file}:{f.line} {f.text}
                      </li>
                    ))}
                  </ul>
                </details>
              </div>
            ))}
          </section>
        )}
        {preview.automations.length > 0 && (
          <section className="grid gap-2">
            <h3 className="font-semibold">{plural(preview.automations.length, 'automation')}, switched off</h3>
            {preview.automations.map((a, i) => (
              <div key={i}>
                <p>
                  {a.name}
                  {a.cron && <span className="font-mono text-caption text-dim"> · {a.cron}</span>}
                </p>
                <p className="whitespace-pre-wrap text-caption text-dim">{a.prompt}</p>
                {a.watches && <p className="break-all text-caption text-dim">Watches {a.watches}</p>}
              </div>
            ))}
          </section>
        )}
        <ul className="grid gap-1 text-caption text-dim">
          {preview.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      </div>
    </Modal>
  )
}
