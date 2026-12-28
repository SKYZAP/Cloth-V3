import { useState } from 'react'
import type { Provider, ProviderEvent } from '@shared/types'
import { api, useEvent } from '@/lib/api'
import { attempt } from '@/lib/store'
import { Button, Input, SecretInput } from '@/components/ui'

interface Prompt {
  id: string
  message: string
  placeholder?: string
  secret?: boolean
  options?: { id: string; label: string }[]
}

export function useProviderSignIn(providerId: string | null, onDone: (p: Provider) => void) {
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [url, setUrl] = useState<string | null>(null)
  const [prompt, setPrompt] = useState<Prompt | null>(null)

  useEvent('providers', (e: ProviderEvent) => {
    if (!busy || e.type !== 'oauth') return
    if (e.status === 'device_code' && e.userCode) {
      if (e.verificationUri) setUrl(e.verificationUri)
      setNote(`Enter the code ${e.userCode} in your browser.`)
    } else if (e.status === 'auth_url') {
      if (e.url) setUrl(e.url)
      setNote(e.message || 'Finish signing in in your browser.')
    } else if (e.status === 'progress' || e.status === 'info') {
      if (e.message) setNote(e.message)
    } else if (e.status === 'prompt' && e.promptId) {
      setPrompt({ id: e.promptId, message: e.message || 'Paste the sign-in code', placeholder: e.placeholder, secret: e.secret, options: e.options })
    } else if (e.status === 'done' || e.status === 'error') {
      setPrompt(null)
      setUrl(null)
      if (e.status === 'error' && e.message) setNote(e.message)
    }
  })

  const start = async () => {
    if (!providerId) return
    setBusy(true)
    setUrl(null)
    setNote('Opening your browser…')
    const p = await attempt(() => api.providers.loginOAuth(providerId))
    setBusy(false)
    if (p) onDone(p)
  }
  const answer = async (value: string) => {
    if (!prompt || !value) return
    await attempt(() => api.providers.submitOAuthInput(prompt.id, value))
    setPrompt(null)
  }
  const cancel = () => {
    if (busy && providerId) void attempt(() => api.providers.cancelOAuth(providerId))
  }
  return { busy, note, url, prompt, start, answer, cancel }
}

export function ProviderSignIn({ label, state, disabled }: { label: string; state: ReturnType<typeof useProviderSignIn>; disabled: boolean }) {
  const { busy, note, url, prompt, start, answer } = state
  return (
    <div className="grid gap-3">
      <Button className="h-10" loading={busy} disabled={disabled} onClick={() => void start()}>
        Sign in with {label}
      </Button>
      {(note || url) && (
        <div className="flex flex-wrap items-center gap-3">
          <p role="status" className="min-w-0 flex-1 text-ui text-muted">{note}</p>
          {url && (
            <Button size="sm" onClick={() => void api.app.openExternal(url)}>
              Open in browser
            </Button>
          )}
        </div>
      )}
      {prompt && <SignInPrompt key={prompt.id} prompt={prompt} onAnswer={answer} />}
    </div>
  )
}

function SignInPrompt({ prompt, onAnswer }: { prompt: Prompt; onAnswer(value: string): Promise<void> }) {
  const [value, setValue] = useState('')
  if (prompt.options?.length) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        {prompt.options.map((o) => (
          <Button key={o.id} size="sm" onClick={() => void onAnswer(o.id)}>
            {o.label}
          </Button>
        ))}
      </div>
    )
  }
  return (
    <form
      className="flex items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault()
        void onAnswer(value.trim())
      }}
    >
      {prompt.secret ? (
        <SecretInput aria-label={prompt.message} value={value} onChange={(e) => setValue(e.target.value)} placeholder={prompt.placeholder || prompt.message} />
      ) : (
        <Input aria-label={prompt.message} type="text" value={value} onChange={(e) => setValue(e.target.value)} placeholder={prompt.placeholder || prompt.message} />
      )}
      <Button type="submit" variant="primary" disabled={!value.trim()}>
        Continue
      </Button>
    </form>
  )
}
