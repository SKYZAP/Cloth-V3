import { useState } from 'react'
import { agentLook, randomLook, type AgentLook } from '@shared/agent-look'
import type { Agent } from '@shared/types'
import { api } from '@/lib/api'
import { attempt, newChat, show, useCloth } from './lib/store'
import { Face } from './ui'

function Notice() {
  const notice = useCloth((s) => s.notice)
  return notice ? (
    <p role="alert" className="error">
      {notice}
    </p>
  ) : null
}

const reload = async () => useCloth.setState({ agents: await api.agents.list() })

export function NewAgent() {
  const model = useCloth((s) => s.defaults.defaultModel)
  const [text, setText] = useState('')
  const [look, setLook] = useState<AgentLook>(randomLook)
  const [step, setStep] = useState<string | null>(null)
  const make = async (run: () => Promise<Agent>) => {
    const made = await attempt(run)
    setStep(null)
    if (!made) return
    await reload()
    show('agent', made)
  }
  const write = () =>
    make(async () => {
      setStep('Choosing a name')
      const draft = await api.agents.draft(text, model)
      setStep('Writing the instructions')
      return api.agents.generate({ description: text, ...draft, model, look })
    })
  const alone = () =>
    make(() => {
      setStep('Making the agent')
      return api.agents.create({ name: 'New agent', purpose: text.trim(), look })
    })
  return (
    <form
      className="scroll form"
      onSubmit={(e) => {
        e.preventDefault()
        void write()
      }}
    >
      <div className="inline">
        <Face look={look} size={56} busy={!!step} />
        <button type="button" className="quiet link" disabled={!!step} onClick={() => setLook(randomLook())}>
          Try another face
        </button>
      </div>
      <div>
        <label htmlFor="describe">What should this agent do?</label>
        <textarea id="describe" className="input" rows={6} autoFocus disabled={!!step} placeholder="Write tests for the code I select, in the style this project already uses." value={text} onChange={(e) => setText(e.target.value)} />
        <small>{model ? `Written with ${model.modelId}. You can change everything after.` : 'Pick a default model in Cloth first, or write it yourself.'}</small>
      </div>
      <Notice />
      <footer>
        <button type="submit" className="primary" disabled={!!step || !text.trim() || !model}>
          Write the agent
        </button>
        <button type="button" className="secondary" disabled={!!step} onClick={() => void alone()}>
          Write it myself
        </button>
        {step && (
          <small role="status" className="working">
            <i className="dot pulse" />
            {step}
          </small>
        )}
      </footer>
    </form>
  )
}

const Toggle = ({ label, hint, on, disabled, set }: { label: string; hint: string; on: boolean; disabled?: boolean; set(on: boolean): void }) => (
  <label className="toggle">
    <input type="checkbox" checked={on} disabled={disabled} onChange={(e) => set(e.target.checked)} />
    <span>
      {label}
      <small>{hint}</small>
    </span>
  </label>
)

export function AgentForm({ agent }: { agent: Agent }) {
  const [a, setA] = useState(agent)
  const [busy, setBusy] = useState(false)
  const put = (patch: Partial<Agent>) => setA({ ...a, ...patch })
  const edits = a.fileAccess === 'write'
  const save = async (then: (saved: Agent) => void) => {
    setBusy(true)
    const own = a.builtin ? {} : { name: a.name, fileAccess: a.fileAccess, shell: edits && a.shell }
    const saved = await attempt(() => api.agents.update(a.id, { purpose: a.purpose, instructions: a.instructions, webEnabled: a.webEnabled, look: a.look, ...own }))
    setBusy(false)
    if (!saved) return
    await reload()
    then(saved)
  }
  return (
    <form
      className="scroll form"
      onSubmit={(e) => {
        e.preventDefault()
        void save(() => show('agents'))
      }}
    >
      <div className="inline">
        <Face look={agentLook(a)} size={56} />
        <button type="button" className="quiet link" onClick={() => put({ look: randomLook() })}>
          Try another face
        </button>
      </div>
      {!a.builtin && (
        <div>
          <label htmlFor="name">Name</label>
          <input id="name" className="input" value={a.name} onChange={(e) => put({ name: e.target.value })} />
        </div>
      )}
      <div>
        <label htmlFor="purpose">What it is for</label>
        <textarea id="purpose" className="input" rows={3} value={a.purpose} onChange={(e) => put({ purpose: e.target.value })} />
      </div>
      <div>
        <label htmlFor="instructions">Instructions</label>
        <textarea id="instructions" className="input" rows={12} value={a.instructions} onChange={(e) => put({ instructions: e.target.value })} />
      </div>
      <fieldset>
        <legend>What it may do</legend>
        {!a.builtin && (
          <>
            <Toggle label="Change files" hint="You can undo what it changes" on={edits} set={(on) => put({ fileAccess: on ? 'write' : 'read' })} />
            <Toggle label="Run commands" hint={edits ? 'Such as the test runner. It asks before risky ones' : 'Needs Change files'} on={edits && a.shell} disabled={!edits} set={(shell) => put({ shell })} />
          </>
        )}
        <Toggle label="Use the web" hint="Search and read pages" on={a.webEnabled} set={(webEnabled) => put({ webEnabled })} />
      </fieldset>
      <Notice />
      <footer>
        <button type="submit" className="primary" disabled={busy || !a.name.trim()}>
          Save
        </button>
        <button type="button" className="secondary" disabled={busy || !a.name.trim()} onClick={() => void save((saved) => newChat(saved.id))}>
          Save and start a chat
        </button>
      </footer>
    </form>
  )
}
