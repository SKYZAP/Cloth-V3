import { useState } from 'react'
import clsx from 'clsx'
import { CaretDown, CheckCircle, DownloadSimple, Play, Warning } from '@phosphor-icons/react'
import { AGENT_CHECKS, checkKey } from '@shared/agent-check'
import { roomGB, type LocalChoice } from '@shared/local-plan'
import { plural } from '@shared/text'
import type { ModelRef, NetworkCheck, Provider } from '@shared/types'
import { api, useAsync } from '@/lib/api'
import { useSyncEffect } from '@/lib/hooks'
import { attempt, useApp } from '@/lib/store'
import { AgentCheckList, AgentCheckPanel, Verdict } from '@/pages/models/CheckPanel'
import { ensureAgentCheck, runAgentCheck, useAgentCheck } from '@/pages/models/agentCheck'
import { isUp, useLemonade } from '@/pages/models/lemonade'
import { useLocal } from '@/pages/models/local'
import { downloadChoice, installLemonade, loadLemonade, switchLemonade } from '@/pages/models/localActions'
import { runtimeNote, useLocalPlan } from '@/pages/models/plan'
import { HERE, gb } from '@/pages/models/words'
import { ProgressBar, active, progressKey } from '@/pages/run/shared'
import { NetworkNotice } from './NetworkTrust'
import { SetupPage } from './SetupPage'
import { Button, Field, Input, Modal, SecretInput, Select, Spinner } from './ui'

const FEATURED = ['anthropic', 'openai', 'openrouter', 'ollama', 'lmstudio']

interface StepProps {
  onBack(): void
  onClose(): void
  onStart(model: ModelRef): Promise<void>
}

function useNetwork() {
  const [check, setCheck] = useState<NetworkCheck | null>(null)
  const [fixed, setFixed] = useState(false)
  const [later, setLater] = useState(false)
  const recheck = () => void api.network.check().then(setCheck, () => undefined)
  useSyncEffect(recheck, [])
  const checked = (c: NetworkCheck) => {
    setCheck(c)
    if (c.state !== 'untrusted') setFixed(true)
  }
  return { recheck: () => (setLater(false), recheck()), notice: later ? null : <NetworkNotice check={check} fixed={fixed} onChecked={checked} onLater={() => setLater(true)} /> }
}

const abilities = (c: LocalChoice) => {
  const parts = [c.tools && 'uses tools', c.vision && 'reads images', c.place === 'ram' && 'runs outside the graphics card, so it is slow'].filter(Boolean).join(', ')
  return parts ? `${parts.charAt(0).toUpperCase()}${parts.slice(1)}.` : 'A chat model.'
}

export function LocalModelStep({ onBack, onClose, onStart, onAccount }: StepProps & { onAccount(): void }) {
  const plan = useLocalPlan()
  const network = useNetwork()
  const status = useLemonade((s) => s.status)
  const pulls = useLemonade((s) => s.pulls)
  const installing = useLemonade((s) => s.installProgress)
  const progress = useLocal((s) => s.progress)
  const engines = useLocal((s) => s.engines)
  const [picked, setPicked] = useState<string | null>(null)
  const [picking, setPicking] = useState(false)
  const [details, setDetails] = useState(false)
  const [busy, setBusy] = useState<'download' | 'start' | 'server' | null>(null)
  const [pulling, setPulling] = useState<{ key: string; ref: ModelRef } | null>(null)
  useSyncEffect(ensureAgentCheck, [])

  const choice = plan?.choices.find((c) => c.key === picked) ?? plan?.best ?? null
  const ref = choice?.ref ?? null
  const key = ref ? checkKey(ref) : ''
  const report = useAgentCheck((s) => s.reports[key])
  const running = useAgentCheck((s) => s.running[key])
  const checkError = useAgentCheck((s) => s.errors[key])
  const pullId = choice && pulling?.key === choice.key ? pulling.ref.modelId : choice?.id
  const dl = choice ? active(choice.source === 'runner' ? progress[progressKey('model', choice.id)] : pulls[pullId ?? '']) : null
  const lemonadeOff = !!status?.installed && !isUp(status) && status.state !== 'starting'

  const download = async (c: LocalChoice) => {
    setBusy('download')
    setPicked(c.key)
    const ready = c.source !== 'hub' || isUp(status) || (status?.installed ? (await switchLemonade(true), true) : await installLemonade())
    const started = ready ? await downloadChoice(c) : null
    if (started) {
      setPulling({ key: c.key, ref: started.ref })
      const ok = await started.done
      setPulling(null)
      if (ok) {
        if (c.source === 'hub') setPicked(`lemonade:${started.ref.modelId}`)
        void runAgentCheck(started.ref)
      }
    }
    setBusy(null)
  }
  const start = async (c: LocalChoice, model: ModelRef) => {
    setBusy('start')
    if (c.source === 'runner') await attempt(() => api.runs.start(c.id))
    else {
      const m = useLemonade.getState().models.find((x) => x.id === c.id)
      if (m && !m.loaded) await loadLemonade(m)
    }
    await onStart(model)
    setBusy(null)
  }

  const room = plan?.room
  const back = (
    <Button variant="ghost" onClick={onBack}>
      Back
    </Button>
  )
  if (!plan || !room) {
    return (
      <SetupPage onClose={onClose} step={2} title={`Checking ${HERE}`} lede="Cloth is reading the memory and the models already here." footer={back}>
        <p role="status" className="flex items-center gap-2 text-ui text-dim">
          <Spinner size={14} /> One moment…
        </p>
      </SetupPage>
    )
  }
  const machine = `${room.machine ? `${room.machine}, ` : ''}${gb(Math.round(room.totalGB))} of memory.`
  const serverNote = lemonadeOff && (
    <div className="flex flex-wrap items-center gap-3 rounded-[12px] border border-line bg-panel px-4 py-3 text-ui text-muted">
      <span className="min-w-0 flex-1">Lemonade Server is installed but off. Turn it on to see the models it already has.</span>
      <Button
        size="sm"
        loading={busy === 'server'}
        onClick={() => {
          setBusy('server')
          void switchLemonade(true).then(() => setBusy(null))
        }}
      >
        Turn on
      </Button>
    </div>
  )
  if (!choice) {
    return (
      <SetupPage
      onClose={onClose}
        step={2}
        title="No model fits well"
        lede={`${machine} The models Cloth knows need more than that.`}
        footer={
          <>
            {back}
            <span className="flex-1" />
            <Button variant="primary" onClick={onAccount}>
              Use an account
            </Button>
          </>
        }
      >
        {serverNote}
        <p className="text-ui text-muted">You can use a cloud model instead, and add a small model of your own later in Models.</p>
      </SetupPage>
    )
  }

  const limit = roomGB(room)
  const share = Math.min(100, Math.round((choice.needGB / limit) * 100))
  const working = !!running || !!dl || busy === 'download'
  const note = runtimeNote(engines, choice)
  return (
    <SetupPage
      onClose={onClose}
      step={2}
      title={choice.place === 'ram' ? `This model runs on ${HERE}, slowly` : `This model fits ${HERE}`}
      lede={`${machine} ${report ? 'Cloth tested it on real file tasks.' : choice.installed ? 'It is already here.' : 'It is not downloaded yet.'}`}
      footer={
        <>
          {back}
          <span className="flex-1" />
          {choice.installed && ref && !running && !report && (
            <Button variant="ghost" loading={busy === 'start'} onClick={() => void start(choice, ref)}>
              Skip the test
            </Button>
          )}
          {report && !running && <span className="text-ui text-muted mobile:hidden">Used for every new chat</span>}
          {!choice.installed ? (
            <Button variant="primary" icon={<DownloadSimple size={14} />} loading={working} disabled={working} onClick={() => void download(choice)}>
              Download {gb(choice.downloadGB ?? 0)}
            </Button>
          ) : report && ref && !running ? (
            <Button variant="primary" loading={busy === 'start'} onClick={() => void start(choice, ref)}>
              Start first chat
            </Button>
          ) : (
            ref && (
              <Button variant="primary" icon={<Play size={14} weight="fill" />} loading={!!running} disabled={!!running} onClick={() => void runAgentCheck(ref)}>
                {running ? 'Testing…' : 'Test this model'}
              </Button>
            )
          )}
        </>
      }
    >
      {network.notice}
      {serverNote}
      <div className="grid gap-4 min-[900px]:grid-cols-2">
        <section aria-label="Your model" className="flex flex-col gap-4 rounded-[12px] border border-line bg-panel p-6 mobile:p-4">
          <div className="grid gap-1.5">
            <h2 className="break-words text-title font-semibold text-fg" translate="no">
              {choice.name}
            </h2>
            <p className="text-ui text-muted">{abilities(choice)}</p>
          </div>
          {report && !running && <Verdict report={report} />}
          {choice.needGB > 0 && (
            <div className="grid gap-2">
              <div className="flex justify-between gap-3 text-ui">
                <span className="text-fg">
                  About {gb(choice.needGB)} of the {gb(limit)} models can use
                </span>
                <span className={choice.place === 'ram' ? 'text-warn' : 'text-ok'}>{choice.place === 'ram' ? 'Slow' : 'Fits'}</span>
              </div>
              <div role="meter" aria-label="Memory needed" aria-valuemin={0} aria-valuemax={100} aria-valuenow={share} className="h-2 overflow-hidden rounded-full bg-elev-2">
                <div className={clsx('h-full rounded-full', choice.place === 'ram' ? 'bg-warn' : 'bg-ok')} style={{ width: `${share}%` }} />
              </div>
            </div>
          )}
          {!choice.installed && note && <p className="text-caption text-dim">{note}</p>}
          {installing && <ProgressBar p={installing} label="Installing Lemonade Server" onCancel={() => void api.lemonade.cancelInstall()} />}
          {dl && <ProgressBar p={dl} label={choice.name} onCancel={() => void attempt(() => (choice.source === 'runner' ? api.runs.cancelDownload(choice.id) : api.lemonade.cancelPull(pullId ?? choice.id)))} />}
          <div className="mt-auto flex flex-wrap gap-2">
            <Button size="sm" disabled={working} onClick={() => setPicking(true)}>
              Pick a different model
            </Button>
            <Button size="sm" variant="ghost" aria-expanded={details} onClick={() => setDetails(!details)}>
              Technical details
            </Button>
          </div>
          {details && (
            <dl className="grid gap-1 text-caption text-muted">
              {[
                ['Id', choice.id],
                ['Runs in', choice.source === 'runner' ? 'llama.cpp, started by Cloth' : 'Lemonade Server'],
                ...(choice.featured ? [['From', choice.featured.repo], ['File', choice.featured.modelFile ?? choice.featured.quant]] : [])
              ].map(([k, v]) => (
                <div key={k} className="flex gap-2">
                  <dt className="w-16 shrink-0 text-dim">{k}</dt>
                  <dd className="selectable min-w-0 break-all font-mono">{v}</dd>
                </div>
              ))}
            </dl>
          )}
        </section>
        <section aria-label="Agent check" className="grid content-start gap-3 rounded-[12px] border border-line bg-panel p-6 mobile:p-4">
          <h2 className="text-section font-semibold text-fg">Agent check</h2>
          {running || report ? (
            ref && <AgentCheckList model={ref} />
          ) : (
            <>
              <p className="text-ui text-muted">A real test in a throwaway folder. Cloth looks at the files afterwards to see what the model did.</p>
              <ul className="grid gap-2 text-ui text-fg">
                {AGENT_CHECKS.map((c) => (
                  <li key={c.id}>{c.label}</li>
                ))}
              </ul>
            </>
          )}
          {running && !running.current && !running.results.length && <p className="text-caption text-dim">Getting the model ready…</p>}
          {checkError && !running && (
            <p role="alert" className="break-words text-ui text-danger-hi">
              The test stopped: {checkError}
            </p>
          )}
          {report && !running && report.results.some((r) => !r.passed) && <p className="text-ui text-muted">You can still use it. For work on files, watch it closely or pick a different model.</p>}
        </section>
      </div>
      <Modal open={picking} onClose={() => setPicking(false)} title={`Models that fit ${HERE}`} width={560}>
        <div className="grid gap-2">
          <ul className="grid max-h-[55vh] gap-1 overflow-y-auto">
            {plan.choices.map((c) => (
              <li key={c.key}>
                <button
                  type="button"
                  aria-pressed={c.key === choice.key}
                  onClick={() => {
                    setPicked(c.key)
                    setPicking(false)
                  }}
                  className={clsx('flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-crimson-line', c.key === choice.key ? 'bg-tint/[0.08]' : 'hover:bg-tint/[0.04]')}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-ui font-medium text-fg" translate="no">
                      {c.name}
                    </span>
                    <span className="block text-caption text-dim">
                      {c.needGB ? `About ${gb(c.needGB)} of memory. ` : ''}
                      {abilities(c)}
                    </span>
                  </span>
                  <span className="shrink-0 text-caption tabular-nums text-muted">{c.installed ? 'Already here' : `${gb(c.downloadGB ?? 0)} download`}</span>
                </button>
              </li>
            ))}
          </ul>
          {plan.tooBig > 0 && <p className="text-caption text-dim">{plural(plan.tooBig, 'model')} left out because {plan.tooBig === 1 ? 'it needs' : 'they need'} more memory.</p>}
        </div>
      </Modal>
    </SetupPage>
  )
}

const chatModels = (p: Provider) => p.models.filter((m) => !m.embedding && !m.image)

export function AccountModelStep({ onBack, onClose, onStart }: StepProps) {
  const providers = useApp((s) => s.providers)
  const loadProviders = useApp((s) => s.loadProviders)
  const defaultModel = useApp((s) => s.settings?.defaultModel)
  const network = useNetwork()
  const { data: presets } = useAsync(() => api.providers.presets(), [], 'providers:presets')
  const [presetId, setPresetId] = useState('anthropic')
  const [more, setMore] = useState(false)
  const [key, setKey] = useState('')
  const [address, setAddress] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [starting, setStarting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [made, setMade] = useState<Provider | null>(null)
  const [chosen, setChosen] = useState<string | null>(defaultModel ? `${defaultModel.providerId}::${defaultModel.modelId}` : null)
  const [adding, setAdding] = useState<boolean | null>(null)
  const usable = providers.filter((p) => p.enabled && !p.runnerId && chatModels(p).length)
  const showForm = adding ?? usable.length === 0
  const options = usable.flatMap((p) => chatModels(p).map((m) => `${p.id}::${m.id}`))
  const model = chosen && options.includes(chosen) ? chosen : (options[0] ?? null)
  const preset = presets?.find((p) => p.id === presetId)
  const baseUrl = address ?? preset?.baseUrl ?? ''
  const ref = ((): ModelRef | null => {
    if (!model) return null
    const at = model.indexOf('::')
    return { providerId: model.slice(0, at), modelId: model.slice(at + 2) }
  })()

  const connect = async () => {
    if (!preset) return
    setBusy(true)
    setError(null)
    try {
      const input = { name: preset.label, kind: preset.kind, baseUrl: baseUrl.trim() || preset.baseUrl, apiKey: key.trim() || undefined }
      const p = made ? await api.providers.update(made.id, input) : await api.providers.create(input)
      setMade(p)
      const refreshed = await api.providers.refreshModels(p.id)
      setMade(refreshed)
      if (!chatModels(refreshed).length) throw new Error('Connected, but the server listed no chat models')
      setChosen(`${refreshed.id}::${chatModels(refreshed)[0].id}`)
      setAdding(false)
      setKey('')
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      setError(msg)
      if (/certificate isn.t trusted/i.test(msg)) network.recheck()
    } finally {
      await loadProviders()
      setBusy(false)
    }
  }
  const allPresets = presets ?? []
  const shown = allPresets.filter((p) => more || FEATURED.includes(p.id))
  const extraCount = Math.max(0, allPresets.length - shown.length)

  return (
    <SetupPage
      onClose={onClose}
      step={2}
      title={showForm ? 'Connect an account' : 'Choose a model'}
      lede={showForm ? 'Pick a provider and paste its API key. The provider may charge you for what you use.' : 'You can change it for any chat, and add more providers in Models.'}
      footer={
        <>
          <Button variant="ghost" onClick={onBack}>
            Back
          </Button>
          <span className="flex-1" />
          {!showForm && <span className="text-ui text-muted mobile:hidden">Used for every new chat</span>}
          <Button
            variant="primary"
            loading={starting}
            disabled={!ref || showForm}
            onClick={() => {
              if (!ref) return
              setStarting(true)
              void onStart(ref).then(() => setStarting(false))
            }}
          >
            Start first chat
          </Button>
        </>
      }
    >
      {network.notice}
      {!showForm && ref ? (
        <div className="grid items-start gap-4 min-[900px]:grid-cols-2">
          <section aria-label="Your model" className="grid gap-4 rounded-[12px] border border-line bg-panel p-6 mobile:p-4">
            <Field label="Model for new chats">
              <Select value={model ?? ''} onChange={(e) => setChosen(e.target.value)}>
                {usable.map((p) => (
                  <optgroup key={p.id} label={p.name}>
                    {chatModels(p).map((m) => (
                      <option key={m.id} value={`${p.id}::${m.id}`}>
                        {m.name || m.id}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </Select>
            </Field>
            <span className="flex items-center gap-1.5 text-ui text-ok">
              <CheckCircle size={15} weight="fill" aria-hidden="true" />
              {usable.length === 1 ? `${usable[0].name} is connected.` : `${usable.length} providers are connected.`}
            </span>
            <Button size="sm" className="justify-self-start" onClick={() => { setMade(null); setAdding(true) }}>
              Connect another
            </Button>
          </section>
          <section className="grid gap-2 rounded-[12px] border border-line bg-panel p-6 mobile:p-4">
            <AgentCheckPanel key={model} model={ref} />
            <p className="text-caption text-dim">Optional. It sends a few short requests to your provider.</p>
          </section>
        </div>
      ) : (
        <section aria-label="Account" className="grid gap-4 rounded-[12px] border border-line bg-panel p-6 mobile:p-4">
          <div role="group" aria-label="Provider" className="grid grid-cols-2 gap-2 min-[900px]:grid-cols-3">
            {shown.map((p) => (
              <button
                key={p.id}
                type="button"
                aria-pressed={p.id === presetId}
                onClick={() => {
                  setPresetId(p.id)
                  setAddress(null)
                  setError(null)
                }}
                className={clsx('flex min-w-0 flex-col gap-0.5 rounded-lg border p-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-crimson-line', p.id === presetId ? 'border-crimson-line bg-crimson-soft' : 'border-line bg-card hover:border-line-strong')}
              >
                <span className="truncate text-ui font-semibold text-fg">{p.label}</span>
                <span className="truncate text-caption text-dim">{p.hint}</span>
              </button>
            ))}
            {!more && extraCount > 0 && (
              <button type="button" onClick={() => setMore(true)} className="flex items-center justify-center gap-1 rounded-lg border border-dashed border-line p-3 text-ui text-dim outline-none hover:border-line-strong hover:text-fg focus-visible:ring-2 focus-visible:ring-crimson-line">
                {extraCount} more {extraCount === 1 ? 'provider' : 'providers'} <CaretDown size={12} aria-hidden="true" />
              </button>
            )}
          </div>
          {preset?.kind === 'openai-compatible' && (
            <Field label="Server address">
              <Input className="font-mono" value={baseUrl} onChange={(e) => setAddress(e.target.value)} />
            </Field>
          )}
          {preset && (
            <div className="grid gap-1.5">
              <Field label={`API key${preset.needsKey ? '' : ' (optional)'}`}>
                <SecretInput className="font-mono" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (!preset.needsKey || key.trim()) && void connect()} />
              </Field>
              <span className="text-caption text-dim">Saved encrypted on {HERE} and never shown again.</span>
              <Button className="mt-1 justify-self-start" loading={busy} disabled={preset.needsKey && !key.trim()} onClick={() => void connect()}>
                Connect
              </Button>
            </div>
          )}
          {error && (
            <p role="alert" className="flex gap-2 break-words text-ui text-danger-hi">
              <Warning size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
              {error}
            </p>
          )}
          {usable.length > 0 && (
            <Button variant="ghost" size="sm" className="justify-self-start" onClick={() => setAdding(false)}>
              Use a provider that’s already connected
            </Button>
          )}
        </section>
      )}
    </SetupPage>
  )
}
