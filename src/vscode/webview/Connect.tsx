import { useState } from 'react'
import { act } from './lib/host'
import { attempt, useCloth } from './lib/store'
import { Face, Icon } from './ui'

const Notice = () => {
  const notice = useCloth((s) => s.notice)
  return notice ? (
    <p role="alert" className="error">
      {notice}
    </p>
  ) : null
}

export function Connect() {
  const link = useCloth((s) => s.link)
  const [app, setApp] = useState(false)
  if (!link) return <div className="connect" />
  if (link.state === 'unpaired') return <ConnectApp again />
  if (link.state === 'none') return app ? <ConnectApp onBack={() => setApp(false)} /> : <Choose onApp={() => setApp(true)} />
  return (
    <div className="connect" role="status">
      <Face size={52} />
      <div>
        <h1>{link.own ? (link.state === 'offline' ? 'Cloth didn’t start' : 'Starting Cloth') : link.state === 'offline' ? 'Open Cloth to carry on' : 'Connecting to Cloth'}</h1>
        <p className="muted">{link.state !== 'offline' ? 'This takes a moment.' : link.own ? link.error : 'The Cloth app isn’t running on this computer. This panel connects as soon as it opens.'}</p>
      </div>
      {link.state === 'offline' && (
        <div className="inline">
          <button type="button" className="secondary" onClick={() => void act({ do: 'retry' })}>
            Try again
          </button>
          <button type="button" className="quiet link" onClick={() => void act({ do: 'disconnect' })}>
            Set up again
          </button>
        </div>
      )}
    </div>
  )
}

const useOwn = () => void attempt(() => act({ do: 'useOwn' }))

function Choose({ onApp }: { onApp(): void }) {
  return (
    <div className="connect">
      <Face size={52} />
      <div>
        <h1>Set up Cloth</h1>
        <p className="muted">You can change this later.</p>
      </div>
      <div className="choices">
        <button type="button" className="choice" onClick={useOwn}>
          <span className="grow">
            <b>Use it in VS Code only</b>
            <small>Add your own models here. You don’t need the Cloth app.</small>
          </span>
          <Icon name="right" />
        </button>
        <button type="button" className="choice" onClick={onApp}>
          <span className="grow">
            <b>Connect to the Cloth app</b>
            <small>Work with the chats, agents and models of the app on this computer.</small>
          </span>
          <Icon name="right" />
        </button>
      </div>
      <Notice />
    </div>
  )
}

function ConnectApp({ again, onBack }: { again?: boolean; onBack?(): void }) {
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const connect = async () => {
    setBusy(true)
    await attempt(() => act({ do: 'pair', code }))
    setBusy(false)
  }
  return (
    <div className="connect">
      {onBack ? (
        <button type="button" className="quiet start" onClick={onBack}>
          <Icon name="back" size={14} />
          Back
        </button>
      ) : (
        <Face size={52} />
      )}
      <div>
        <h1>{again ? 'Connect to Cloth again' : 'Connect to the Cloth app'}</h1>
        <p className="muted">{again ? 'This VS Code was disconnected in Cloth, or the code ran out.' : 'Your agents, models and chats stay in the app. This panel works with the one on this computer.'}</p>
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
        <Notice />
      </form>
      {again && (
        <button type="button" className="quiet link" onClick={useOwn}>
          Use it in VS Code only
        </button>
      )}
    </div>
  )
}
