import { useRef, useState, type FormEvent, type ReactNode } from 'react'
import clsx from 'clsx'
import { CheckCircle, WarningCircle } from '@phosphor-icons/react'
import type { DetectedProvider, Provider, ProviderPreset, ProviderTestResult } from '@shared/types'
import { plural } from '@shared/text'
import { api, useAsync } from '@/lib/api'
import { useFocusOnOpen, useWindowKey } from '@/lib/hooks'
import { attempt, useApp } from '@/lib/store'
import { Button, Field, Input, Modal, SecretInput } from '@/components/ui'
import { ProviderSignIn, useProviderSignIn } from './ProviderSignIn'
import { providerChoices, testProblem, type ProviderChoice } from '@shared/provider-choices'
import { HERE } from './words'

const STEPS = ['Choose a provider', 'Details and test']
const FORM = 'add-provider-details'

interface AddProviderProps {
  onClose(): void
  onAdded(p: Provider): void
  preset?: string
}

export function AddProvider({ open, ...props }: AddProviderProps & { open: boolean }) {
  return open ? <AddProviderSteps {...props} /> : null
}

function AddProviderSteps({ onClose, onAdded, preset }: AddProviderProps) {
  const presets = useAsync<ProviderPreset[]>(() => api.providers.presets(), [])
  const detected = useAsync<DetectedProvider[]>(() => api.providers.detect(), [])
  const [picked, setPicked] = useState<string | null>(preset ?? null)
  const [step, setStep] = useState(preset ? 1 : 0)
  const choices = providerChoices(presets.data ?? [], detected.data ?? [])
  const choice = choices.find((c) => c.id === picked || c.label.toLowerCase() === picked?.toLowerCase()) ?? null
  const done = (p: Provider) => {
    onAdded(p)
    onClose()
  }

  if (step === 1 && choice) {
    return <DetailsStep key={choice.id} choice={choice} onBack={() => setStep(0)} onClose={onClose} onAdded={done} />
  }
  return (
    <Modal open onClose={onClose} title="Add a provider" width={620}>
      <StepBody step={0}>
        {presets.error ? (
          <p role="alert" className="text-ui text-danger-hi">{presets.error}</p>
        ) : (
          <ChoiceGrid
            choices={choices}
            picked={choice?.id ?? null}
            onPick={(id) => {
              setPicked(id)
              setStep(1)
            }}
          />
        )}
      </StepBody>
    </Modal>
  )
}

function StepBody({ step, onStep, children }: { step: number; onStep?(n: number): void; children: ReactNode }) {
  return (
    <div className="grid min-h-[420px] content-start gap-5 mobile:min-h-0">
      <ol aria-label="Steps" className="flex gap-2">
        {STEPS.map((label, i) => (
          <li key={label} className="flex-1">
            <button
              type="button"
              disabled={i >= step}
              aria-current={i === step ? 'step' : undefined}
              onClick={() => onStep?.(i)}
              className={clsx('grid w-full gap-2 rounded-md py-1 text-left text-ui font-medium outline-none focus-visible:ring-2 focus-visible:ring-crimson-line', i < step ? 'cursor-pointer text-fg hover:underline' : i === step ? 'text-fg' : 'text-dim')}
            >
              <span>
                <span className="tabular-nums">{i + 1}.</span> {label}
              </span>
              <span className={clsx('h-1 rounded-full', i < step ? 'bg-ok' : i === step ? 'bg-crimson' : 'bg-line-strong')} />
            </button>
          </li>
        ))}
      </ol>
      {children}
    </div>
  )
}

function ChoiceGrid({ choices, picked, onPick }: { choices: ProviderChoice[]; picked: string | null; onPick(id: string): void }) {
  const first = useRef<HTMLButtonElement>(null)
  const start = picked ?? choices[0]?.id
  useFocusOnOpen(choices.length > 0, first)
  return (
    <div role="group" aria-label="Providers" className="grid grid-cols-3 gap-2 mobile:grid-cols-2">
      {choices.map((c) => (
        <button
          key={c.id}
          ref={c.id === start ? first : undefined}
          type="button"
          aria-label={c.found ? `${c.label}, found on ${HERE}` : c.label}
          onClick={() => onPick(c.id)}
          className={clsx(
            'flex min-h-11 items-center gap-2 rounded-lg border px-3 py-1.5 text-left text-ui font-medium leading-tight transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line',
            c.id === picked ? 'border-crimson-line bg-crimson-soft' : 'border-line bg-card hover:border-line-strong hover:bg-elev'
          )}
        >
          <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{c.label}</span>
          {c.found && <span className="shrink-0 text-caption font-normal text-ok">Found</span>}
        </button>
      ))}
    </div>
  )
}

function DetailsStep({ choice, onBack, onClose, onAdded }: { choice: ProviderChoice; onBack(): void; onClose(): void; onAdded(p: Provider): void }) {
  const [name, setName] = useState(choice.label)
  const [baseUrl, setBaseUrl] = useState(choice.baseUrl)
  const [apiKey, setApiKey] = useState('')
  const [busy, setBusy] = useState<'test' | 'add' | null>(null)
  const [result, setResult] = useState<ProviderTestResult | null>(null)
  const signIn = useProviderSignIn(choice.signIn, onAdded)
  const first = useRef<HTMLInputElement>(null)
  const askKeyFirst = choice.needsKey && !choice.found
  useFocusOnOpen(!choice.signInOnly, first)

  const change = (set: (v: string) => void) => (e: { target: { value: string } }) => {
    set(e.target.value)
    setResult(null)
  }
  const input = () => ({ name: name.trim(), kind: choice.kind, baseUrl: baseUrl.trim(), apiKey: apiKey.trim() || undefined })
  const ready = !!name.trim() && !!baseUrl.trim() && (!askKeyFirst || !!apiKey.trim())

  const test = async () => {
    setBusy('test')
    setResult((await attempt(() => api.providers.check(input()))) ?? null)
    setBusy(null)
  }
  const add = async () => {
    setBusy('add')
    const made = await attempt(() => api.providers.create(input()))
    if (made) {
      const listed = await api.providers.refreshModels(made.id).catch((err: unknown) => {
        useApp.getState().toast(`Added, but its models could not be listed: ${err instanceof Error ? err.message : err}`, 'error')
        return made
      })
      onAdded(listed)
    }
    setBusy(null)
  }
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!ready || busy || signIn.busy) return
    void (result?.ok ? add() : test())
  }
  const leave = (go: () => void) => () => {
    signIn.cancel()
    go()
  }
  useWindowKey(
    (e) => {
      if (e.key !== 'Escape' || busy || e.defaultPrevented || document.querySelector('[role="alertdialog"]')) return
      e.preventDefault()
      e.stopPropagation()
      leave(onBack)()
    },
    [busy, onBack],
    true
  )
  const keyField = (
    <Field label={askKeyFirst ? 'API key' : 'API key (optional)'}>
      <SecretInput ref={askKeyFirst ? first : undefined} autoComplete="off" value={apiKey} disabled={!!busy} onChange={change(setApiKey)} placeholder={askKeyFirst ? 'Paste your key' : ''} />
    </Field>
  )

  return (
    <Modal
      open
      onClose={leave(onClose)}
      title={choice.id === 'custom' ? 'Add your own server' : `Add ${choice.label}`}
      width={620}
      footer={
        <>
          <Button variant="ghost" className="mr-auto" disabled={!!busy} onClick={leave(onBack)}>
            Back
          </Button>
          {!choice.signInOnly && result && !result.ok && (
            <Button disabled={!ready || !!busy || signIn.busy} loading={busy === 'add'} onClick={() => void add()}>
              Add anyway
            </Button>
          )}
          {!choice.signInOnly && (
            <Button type="submit" form={FORM} variant="primary" loading={busy === 'test' || (busy === 'add' && !!result?.ok)} disabled={!ready || !!busy || signIn.busy}>
              {result?.ok ? 'Add provider' : result ? 'Test again' : 'Test'}
            </Button>
          )}
        </>
      }
    >
      <StepBody step={1} onStep={busy ? undefined : leave(onBack)}>
        {choice.found && (
          <p className="flex items-center gap-2 text-ui">
            <CheckCircle size={17} weight="fill" className="shrink-0 text-ok" aria-hidden="true" />
            Found on {HERE}
          </p>
        )}
        {choice.signIn && <ProviderSignIn label={choice.label} state={signIn} disabled={!!busy} />}
        {choice.signIn && !choice.signInOnly && (
          <div className="flex items-center gap-3 text-caption text-muted before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line">or</div>
        )}
        {!choice.signInOnly && (
          <form id={FORM} onSubmit={submit} className="grid gap-4">
            {askKeyFirst && keyField}
            <Field label="Address">
              <Input ref={askKeyFirst ? undefined : first} className="font-mono" spellCheck={false} value={baseUrl} disabled={!!busy} onChange={change(setBaseUrl)} />
            </Field>
            <Field label="Name">
              <Input value={name} disabled={!!busy} onChange={(e) => setName(e.target.value)} />
            </Field>
            {!askKeyFirst && keyField}
          </form>
        )}
        <div role="status">{result && <TestResult result={result} />}</div>
      </StepBody>
    </Modal>
  )
}

function TestResult({ result }: { result: ProviderTestResult }) {
  const Icon = result.ok ? CheckCircle : WarningCircle
  return (
    <div className={clsx('flex items-start gap-2.5 rounded-lg border px-3 py-2.5 text-ui', result.ok ? 'border-line bg-card' : 'border-danger-line bg-danger-soft text-danger-hi')}>
      <Icon size={17} weight="fill" className={clsx('mt-px shrink-0', result.ok && 'text-ok')} aria-hidden="true" />
      <span className="min-w-0 [overflow-wrap:anywhere]">{result.ok ? `Connected, ${plural(result.models?.length ?? 0, 'model')}` : testProblem(result.message)}</span>
    </div>
  )
}
