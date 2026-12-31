import { useState } from 'react'
import { plural } from '@shared/text'
import type { EditorProvider } from '../shared/calls'
import { act } from './lib/host'
import { attempt, canChat, useCloth } from './lib/store'
import { Icon } from './ui'

const add = () => void attempt(() => act({ do: 'addModels' }))

const copy = () => void attempt(() => act({ do: 'copyFromApp' }))

export const AddModels = () => (
  <section className="card setup">
    <b>Add a model to start</b>
    <p className="muted">Sign in to a subscription, use an API key, or use a model on this computer.</p>
    <button type="button" className="primary start" onClick={add}>
      <Icon name="plus" size={14} />
      Add models
    </button>
    <button type="button" className="quiet link start" onClick={copy}>
      Copy settings from the Cloth app
    </button>
  </section>
)

const RemoveButton = ({ provider: { id, name } }: { provider: EditorProvider }) => (
  <button type="button" className="quiet push" aria-label={`Remove ${name}`} onClick={() => void attempt(() => act({ do: 'removeModels', id }))}>
    Remove
  </button>
)

function ProviderCard({ provider }: { provider: EditorProvider }) {
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null)
  const { id, name, signedOut } = provider
  const check = async () => {
    setBusy(true)
    setResult((await attempt(() => act<{ ok: boolean; message: string }>({ do: 'checkModels', id }))) ?? null)
    setBusy(false)
  }
  if (signedOut)
    return (
      <section className="card provider">
        <b>{name}</b>
        <small>Not signed in here</small>
        <footer>
          <button type="button" className="secondary small" aria-label={`Sign in to ${name}`} onClick={() => void attempt(() => act({ do: 'signIn', id }))}>
            Sign in
          </button>
          <RemoveButton provider={provider} />
        </footer>
      </section>
    )
  const how = provider.authType === 'oauth' ? 'Signed in, ' : provider.hasApiKey ? 'API key, ' : ''
  return (
    <section className="card provider">
      <b>{name}</b>
      <small role="status" className={result && !result.ok ? 'error' : ''}>
        {busy ? 'Checking' : (result?.message ?? `${how}${plural(provider.models.length, 'model')}`)}
      </small>
      <footer>
        <button type="button" className="secondary small" aria-label={`Check ${name}`} disabled={busy} onClick={() => void check()}>
          Check
        </button>
        {provider.authType !== 'oauth' && (
          <button type="button" className="secondary small" aria-label={`${provider.hasApiKey ? 'Change' : 'Add'} the key for ${name}`} onClick={() => void attempt(() => act({ do: 'changeKey', id }))}>
            {provider.hasApiKey ? 'Change key' : 'Add key'}
          </button>
        )}
        <RemoveButton provider={provider} />
      </footer>
    </section>
  )
}

export function Models() {
  const s = useCloth()
  const chosen = s.defaults.defaultModel
  const model = s.providers.find((p) => p.id === chosen?.providerId)?.models.find((m) => m.id === chosen?.modelId)
  if (!s.link?.own) return <p className="empty">VS Code uses the models of the Cloth app. Change them there.</p>
  return (
    <div className="scroll list">
      {s.notice && (
        <p role="alert" className="error">
          {s.notice}
        </p>
      )}
      {s.providers.length ? (
        <button type="button" className="primary start" onClick={add}>
          <Icon name="plus" size={14} />
          Add models
        </button>
      ) : (
        <AddModels />
      )}
      {s.providers.some(canChat) && (
        <section className="group">
          <h2>New chats use</h2>
          <button type="button" className="row" onClick={() => void attempt(() => act({ do: 'pickDefaultModel' }))}>
            <span className="grow">{model ? model.name || model.id : 'No model chosen'}</span>
            <span className="link">Change</span>
          </button>
        </section>
      )}
      {s.providers.map((p) => (
        <ProviderCard key={p.id} provider={p} />
      ))}
      <section className="group">
        <h2>Cloth app</h2>
        <button type="button" className="row wrap" onClick={copy}>
          <span className="grow">
            Copy settings from the app
            <small>Its models, agents, MCP servers, coding rules and settings.</small>
          </span>
        </button>
        <button type="button" className="row wrap" onClick={() => void act({ do: 'disconnect' })}>
          <span className="grow">
            Connect to the app instead
            <small>Your chats and models here stay, and come back when you switch again.</small>
          </span>
        </button>
      </section>
    </div>
  )
}
