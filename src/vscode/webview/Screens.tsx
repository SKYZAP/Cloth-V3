import { useState } from 'react'
import { agentAbilities } from '@shared/abilities'
import type { Agent, ChatSession } from '@shared/types'
import { timeShort } from '@/lib/format'
import { approvalText } from '@/lib/strip'
import { sameFolder } from '../shared/refs'
import { act } from './lib/host'
import { attempt, newChat, openChat, setAgent, show, useCloth } from './lib/store'
import { Face, Icon } from './ui'

export const CLOTH_ABOUT = 'The everyday agent, set up the way your chats are'

const abilities = (a: Agent) =>
  agentAbilities(a)
    .map((x) => x.label)
    .join(', ')

const listed = (chats: ChatSession[]) => chats.filter((c) => !c.archivedAt && !c.origin && (!!c.preview || c.title !== 'New chat')).sort((a, b) => b.updatedAt - a.updatedAt)

const inFolder = (c: ChatSession, folder: string | undefined) => sameFolder(c.workspace, folder) || sameFolder(c.worktree?.origin, folder)

function ChatRow({ chat }: { chat: ChatSession }) {
  const agent = useCloth((s) => s.agents.find((a) => a.id === chat.agentId))
  const running = useCloth((s) => s.running.has(chat.id))
  const approval = useCloth((s) => s.approvals.find((a) => a.sessionId === chat.id))
  const question = useCloth((s) => s.questions.find((q) => q.sessionId === chat.id))
  const needs = approval ? approvalText(approval) : question?.question
  return (
    <button type="button" className="row chat" onClick={() => openChat(chat.id)}>
      <Face agent={agent} size={26} busy={running} />
      <span className="grow">
        <span className="top">
          <b>{chat.title}</b>
          <small>{timeShort(chat.updatedAt)}</small>
        </span>
        {(needs || running || chat.preview) && <small className={needs ? 'warn' : ''}>{needs ?? (running ? 'Working' : chat.preview)}</small>}
      </span>
    </button>
  )
}

const Group = ({ title, chats }: { title: string; chats: ChatSession[] }) =>
  chats.length ? (
    <section className="group">
      <h2>{title}</h2>
      {chats.map((c) => (
        <ChatRow key={c.id} chat={c} />
      ))}
    </section>
  ) : null

export function Chats() {
  const s = useCloth()
  const [query, setQuery] = useState('')
  const [shown, setShown] = useState(40)
  const q = query.trim().toLowerCase()
  const all = listed(s.chats).filter((c) => !q || `${c.title} ${c.preview ?? ''}`.toLowerCase().includes(q))
  const waiting = new Set([...s.approvals, ...s.questions].map((w) => w.sessionId))
  const folder = s.editor.folder
  const rest = all.filter((c) => !waiting.has(c.id))
  const here = rest.filter((c) => inFolder(c, folder?.path))
  const others = rest.filter((c) => !inFolder(c, folder?.path))
  return (
    <div className="scroll list">
      <input type="search" className="input" aria-label="Find a chat" placeholder="Find a chat" value={query} onChange={(e) => setQuery(e.target.value)} />
      <Group title="Needs you" chats={all.filter((c) => waiting.has(c.id))} />
      <Group title={`In ${folder?.name}`} chats={here} />
      <Group title={here.length ? 'Other chats' : 'Chats'} chats={others.slice(0, shown)} />
      {others.length > shown && (
        <button type="button" className="quiet link" onClick={() => setShown(shown + 40)}>
          Show more chats
        </button>
      )}
      {!all.length && <p className="empty">{q ? `No chat matches “${query}”` : 'No chats yet. Start one with the + button.'}</p>}
    </div>
  )
}

export function Home() {
  const s = useCloth()
  const folder = s.editor.folder
  const recent = listed(s.chats)
    .filter((c) => inFolder(c, folder?.path))
    .slice(0, 5)
  const people: (Agent | null)[] = [null, ...s.agents.filter((a) => !a.builtin), ...s.agents.filter((a) => a.builtin)].slice(0, 4)
  return (
    <div className="scroll home">
      <div>
        <h1>Who should work on this?</h1>
        <p className="muted">{s.editor.outOfReach ? 'This folder is on another computer, so Cloth can’t open it. Chat works without its files.' : folder ? <>Working in <code>{folder.name}</code></> : 'Open a folder to let Cloth work on its files.'}</p>
      </div>
      <div className="people">
        {people.map((a) => (
          <button key={a?.id ?? 'cloth'} type="button" className={`person${(s.next.agentId ?? undefined) === a?.id ? ' on' : ''}`} aria-pressed={(s.next.agentId ?? undefined) === a?.id} onClick={() => void setAgent(a?.id ?? null)}>
            <Face agent={a} size={34} />
            <b>{a?.name ?? 'Cloth'}</b>
            <small>{a?.purpose || CLOTH_ABOUT}</small>
          </button>
        ))}
      </div>
      <button type="button" className="quiet link" onClick={() => show('agents')}>
        All agents <Icon name="right" size={14} />
      </button>
      <Group title="Chats in this folder" chats={recent} />
    </div>
  )
}

export function Agents() {
  const agents = useCloth((s) => s.agents)
  return (
    <div className="scroll list">
      <button type="button" className="primary start" onClick={() => show('new-agent')}>
        <Icon name="plus" size={14} />
        New agent
      </button>
      {[null, ...agents].map((a) => (
        <section key={a?.id ?? 'cloth'} className="card agent">
          <Face agent={a} size={40} />
          <div className="grow">
            <b>{a?.name ?? 'Cloth'}</b>
            <p>{a?.purpose || (a ? 'No description yet' : CLOTH_ABOUT)}</p>
            <footer>
              <small>{a ? abilities(a) : 'Follows the settings in Cloth'}</small>
              {a && (
                <button type="button" className="quiet" aria-label={`Edit ${a.name}`} onClick={() => show('agent', a)}>
                  Edit
                </button>
              )}
              <button type="button" className="secondary small" aria-label={`Start a chat with ${a?.name ?? 'Cloth'}`} onClick={() => newChat(a?.id ?? null)}>
                Start chat
              </button>
            </footer>
          </div>
        </section>
      ))}
    </div>
  )
}

export function Connect() {
  const link = useCloth((s) => s.link)
  const notice = useCloth((s) => s.notice)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const connect = async () => {
    setBusy(true)
    await attempt(() => act({ do: 'pair', code }))
    setBusy(false)
  }
  if (!link) return <div className="connect" />
  if (link.state !== 'none' && link.state !== 'unpaired')
    return (
      <div className="connect" role="status">
        <Face size={52} />
        <div>
          <h1>{link.own ? (link.state === 'offline' ? 'Cloth didn’t start' : 'Starting Cloth') : link.state === 'offline' ? 'Open Cloth to carry on' : 'Connecting to Cloth'}</h1>
          <p className="muted">{link.state !== 'offline' ? 'This takes a moment.' : link.own ? link.error : 'The Cloth app isn’t running on this computer. This panel connects as soon as it opens.'}</p>
        </div>
        {link.state === 'offline' && (
          <button type="button" className="secondary start" onClick={() => void act({ do: 'retry' })}>
            Try again
          </button>
        )}
      </div>
    )
  return (
    <div className="connect">
      <Face size={52} />
      <div>
        <h1>{link.state === 'unpaired' ? 'Connect to Cloth again' : 'Connect to Cloth'}</h1>
        <p className="muted">{link.state === 'unpaired' ? 'This VS Code was disconnected in Cloth, or the code ran out.' : 'Your agents, models and chats stay in the Cloth app. This panel works with the one on this computer.'}</p>
      </div>
      <ol>
        <li>Open Cloth.</li>
        <li>Go to Settings › Code.</li>
        <li>
          Click <b>Connect VS Code</b>.
        </li>
      </ol>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (code.trim()) void connect()
        }}
      >
        <label htmlFor="code">Or paste a code from Cloth</label>
        <div className="inline">
          <input id="code" className="input" autoComplete="off" spellCheck={false} placeholder="cloth://pair?d=…" value={code} onChange={(e) => setCode(e.target.value)} />
          <button type="submit" className="primary" disabled={busy || !code.trim()}>
            Connect
          </button>
        </div>
        {notice && (
          <p role="alert" className="error">
            {notice}
          </p>
        )}
      </form>
    </div>
  )
}
