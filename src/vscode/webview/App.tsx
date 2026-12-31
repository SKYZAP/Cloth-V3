import { AgentForm, NewAgent } from './AgentForms'
import { Chat } from './Chat'
import { Composer } from './Composer'
import { act } from './lib/host'
import { agentOf, chatOf, newChat, setAgent, show, useCloth } from './lib/store'
import { Connect } from './Connect'
import { Models } from './Models'
import { Agents, Chats, CLOTH_ABOUT, Home } from './Screens'
import { Dropdown, Face, IconButton } from './ui'

const TITLES = { chats: 'Chats', agents: 'Agents', 'new-agent': 'New agent', agent: 'Edit agent', models: 'Models' } as const

function Header() {
  const s = useCloth()
  const agent = agentOf(s)
  const chat = chatOf(s)
  const waiting = new Set([...s.approvals, ...s.questions].map((w) => w.sessionId).filter((id) => id !== s.chatId)).size
  const back = s.screen === 'agent' || s.screen === 'new-agent' ? 'agents' : 'talk'
  return (
    <header className="head">
      {s.screen === 'talk' ? (
        <>
          <Dropdown
            label="Change agent"
            className="who-menu"
            button={
              <>
                <Face agent={agent} size={24} />
                <b>{agent?.name ?? 'Cloth'}</b>
              </>
            }
            items={[null, ...s.agents].map((a) => ({ key: a?.id ?? 'cloth', name: a?.name ?? 'Cloth', hint: a?.purpose || (a ? undefined : CLOTH_ABOUT), face: a, on: a?.id === agent?.id, pick: () => void setAgent(a?.id ?? null) }))}
            footer={{ name: 'See all agents', pick: () => show('agents') }}
          />
          <h1 className="chat-title" title={chat?.title}>
            {chat?.title ?? 'New chat'}
          </h1>
        </>
      ) : (
        <>
          <IconButton icon="back" label={back === 'agents' ? 'Back to agents' : 'Back to chat'} onClick={() => show(back)} />
          <h1>{TITLES[s.screen]}</h1>
        </>
      )}
      <IconButton icon="chats" label={waiting ? `Chats, ${waiting} waiting for you` : 'Chats'} className={waiting ? 'dotted' : ''} onClick={() => show(s.screen === 'chats' ? 'talk' : 'chats')} />
      <IconButton icon="plus" label="New chat" onClick={() => newChat()} />
    </header>
  )
}

export function App() {
  const s = useCloth()
  const state = s.link?.state
  if (!s.loaded || state === 'none' || state === 'unpaired') return <Connect />
  return (
    <>
      <Header />
      {state !== 'online' && (
        <p className="offline" role="status">
          {state !== 'offline' ? (s.link?.own ? 'Starting Cloth again' : 'Connecting to Cloth again') : s.link?.own ? s.link.error : 'Cloth isn’t running. Open it to carry on.'}
          {state === 'offline' && s.link?.own && (
            <button type="button" className="quiet link" onClick={() => void act({ do: 'retry' })}>
              Try again
            </button>
          )}
        </p>
      )}
      {s.screen === 'talk' && (
        <>
          {s.chatId ? <Chat /> : <Home />}
          <Composer />
        </>
      )}
      {s.screen === 'chats' && <Chats />}
      {s.screen === 'agents' && <Agents />}
      {s.screen === 'models' && <Models />}
      {s.screen === 'new-agent' && <NewAgent />}
      {s.screen === 'agent' && s.editing && <AgentForm key={s.editing.id} agent={s.editing} />}
    </>
  )
}
