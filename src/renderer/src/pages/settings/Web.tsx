import { useState, type ReactNode } from 'react'
import type { NetworkCheck, WebEngine, WebSearchResult } from '@shared/types'
import { api, useAsync, useEvent } from '@/lib/api'
import { useSyncEffect } from '@/lib/hooks'
import { isMobile } from '@/lib/platform'
import { openSettingsView } from '@/lib/settings-place'
import { attempt } from '@/lib/store'
import { NetworkFix, NetworkPill, networkSummary } from '@/components/NetworkTrust'
import { Button, Input, Segmented, Switch } from '@/components/ui'
import { NumberInput, Problem, Row, TextInput, useSettings } from './parts'

const ENGINES: { value: WebEngine; label: string }[] = [
  { value: 'obscura', label: 'Obscura' },
  { value: 'searxng', label: 'SearXNG' }
]

const PORT_ELSEWHERE = / Pick another in Settings › Web and network\.$/

const bad = (text: string): ReactNode => <span className="text-danger-hi">{text}</span>

function useWebStatus() {
  const [s] = useSettings()
  const { data, reload } = useAsync(() => api.web.status(), [s.webEngine, s.searxngUrl, s.obscuraPath, s.webCaCertPath])
  useEvent('web', () => void reload())
  return { status: data, reload }
}

export function WebEngineRow() {
  const [s, update] = useSettings()
  const { status } = useWebStatus()
  const { obscura, searxng } = status ?? {}
  const problem = s.webEngine === 'obscura' ? obscura && (obscura.error ?? (obscura.available ? null : 'Not in this copy of Cloth')) : searxng && (searxng.error ?? (searxng.external || searxng.bundled ? null : 'Not in this copy of Cloth'))
  return (
    <Row id="webEngine" hint={problem && bad(problem)}>
      <Segmented label="Web search" value={s.webEngine} onChange={(webEngine) => update({ webEngine })} items={ENGINES} />
    </Row>
  )
}

export function WebResultsRow() {
  const [s, update] = useSettings()
  return (
    <Row id="webResults">
      <NumberInput value={s.webResults} min={1} max={20} onCommit={(webResults) => update({ webResults })} />
    </Row>
  )
}

export function TrySearchRow() {
  return (
    <Row id="trySearch">
      <Button size="sm" onClick={() => openSettingsView('trySearch')}>
        Try it
      </Button>
    </Row>
  )
}

export function TrySearchView() {
  const [query, setQuery] = useState('')
  const [found, setFound] = useState<WebSearchResult | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const search = async () => {
    if (!query.trim() || busy) return
    setBusy(true)
    setProblem(null)
    setFound(null)
    try {
      setFound(await api.web.search(query))
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err))
    }
    setBusy(false)
  }
  return (
    <>
      <form
        className="flex gap-2 pb-2"
        onSubmit={(e) => {
          e.preventDefault()
          void search()
        }}
      >
        <Input type="search" autoFocus aria-label="Search the web" placeholder="Search the web" value={query} onChange={(e) => setQuery(e.target.value)} />
        <Button type="submit" variant="primary" loading={busy} disabled={!query.trim()}>
          Search
        </Button>
      </form>
      {problem && <Problem>{problem}</Problem>}
      {found && !found.results.length && <p className="py-6 text-ui text-muted">No results.</p>}
      {found?.results.map((r) => (
        <button key={r.url} type="button" onClick={() => void api.app.openExternal(r.url)} className="block w-full border-t border-line py-2.5 text-left outline-none first:border-t-0 hover:underline focus-visible:ring-2 focus-visible:ring-crimson-line">
          <span className="block text-ui font-medium">{r.title}</span>
          <span className="block truncate text-caption text-dim">{r.url}</span>
        </button>
      ))}
    </>
  )
}

export function WebAllowPrivateRow() {
  const [s, update] = useSettings()
  return (
    <Row id="webAllowPrivate">
      <Switch checked={s.webAllowPrivate} onChange={(webAllowPrivate) => update({ webAllowPrivate })} />
    </Row>
  )
}

function useSwatchServer() {
  const { data, setData } = useAsync(() => api.swatches.status(), [])
  useEvent('swatches', (e) => e.type === 'status' && setData(e.status))
  return data
}

export function SwatchNetworkRow() {
  const [s, update] = useSettings()
  return (
    <Row id="swatchNetwork">
      <Switch checked={s.swatchNetwork} onChange={(swatchNetwork) => update({ swatchNetwork })} />
    </Row>
  )
}

export function SwatchPortRow() {
  const [s, update] = useSettings()
  const problem = useSwatchServer()?.error
  return (
    <Row id="swatchPort" hint={problem && bad(problem.replace(PORT_ELSEWHERE, ' Pick another.'))}>
      <NumberInput value={s.swatchPort} min={1024} max={65535} onCommit={(swatchPort) => update({ swatchPort })} />
    </Row>
  )
}

export function McpPortRow() {
  const [s, update] = useSettings()
  return (
    <Row id="mcpPort">
      <NumberInput value={s.mcpPort} min={1024} max={65535} onCommit={(mcpPort) => update({ mcpPort })} />
    </Row>
  )
}

export function ConnectionRow() {
  const [check, setCheck] = useState<NetworkCheck | null>(null)
  const [busy, setBusy] = useState(false)
  const run = async () => {
    setBusy(true)
    const next = await attempt(() => api.network.check())
    setBusy(false)
    if (next) setCheck(next)
  }
  return (
    <Row id="connection" hint={check && networkSummary(check)} below={check?.state === 'untrusted' && <NetworkFix check={check} onChecked={setCheck} />}>
      {check && <NetworkPill check={check} />}
      <Button size="sm" loading={busy} onClick={() => void run()}>
        {check ? 'Check again' : 'Check'}
      </Button>
    </Row>
  )
}

export function SearxngUrlRow() {
  const [s, update] = useSettings()
  return (
    <Row id="searxngUrl">
      <TextInput placeholder="http://…" value={s.searxngUrl} onCommit={(searxngUrl) => update({ searxngUrl })} />
    </Row>
  )
}

export function SearxngRunRow() {
  const { status, reload } = useWebStatus()
  const [busy, setBusy] = useState(false)
  if (!status?.searxng.bundled) return null
  const { running, starting } = status.searxng
  const flip = async () => {
    setBusy(true)
    await attempt(() => (running ? api.web.stopSearxng() : api.web.startSearxng()))
    setBusy(false)
    void reload()
  }
  return (
    <Row id="searxngRun" hint={running ? 'Running' : 'Starts with the first search'}>
      <Button size="sm" loading={busy || starting} onClick={() => void flip()}>
        {running ? 'Stop' : 'Start'}
      </Button>
    </Row>
  )
}

function PickFile({ title, extensions, onPick }: { title: string; extensions?: string[]; onPick(path: string): void }) {
  if (isMobile) return null
  const pick = async () => {
    const [file] = await api.app.pickPaths({ title, ...(extensions ? { filters: [{ name: 'Certificates', extensions }, { name: 'All files', extensions: ['*'] }] } : {}) })
    if (file) onPick(file)
  }
  return (
    <Button onClick={() => void pick()} aria-label={title}>
      Choose
    </Button>
  )
}

export function ObscuraPathRow() {
  const [s, update] = useSettings()
  return (
    <Row id="obscuraPath">
      <TextInput value={s.obscuraPath} onCommit={(obscuraPath) => update({ obscuraPath })} />
      <PickFile title="Choose the Obscura program" onPick={(obscuraPath) => update({ obscuraPath })} />
    </Row>
  )
}

export function CertificateRow() {
  const [s, update] = useSettings()
  const path = s.webCaCertPath.trim()
  const { data: info, setData } = useAsync(async () => (path ? api.app.certificateInfo(path) : undefined), [path])
  useSyncEffect(() => {
    if (!path) setData(undefined)
  }, [path])
  const expired = info && !('error' in info) && info.validTo < Date.now()
  const hint = !info ? undefined : 'error' in info ? bad(info.error) : expired ? bad(`${info.subject}, expired ${new Date(info.validTo).toLocaleDateString()}`) : `${info.subject}, valid until ${new Date(info.validTo).toLocaleDateString()}${info.ca ? '' : '. It may not be the one your network uses'}`
  return (
    <Row id="certificate" hint={hint}>
      <TextInput value={s.webCaCertPath} onCommit={(webCaCertPath) => update({ webCaCertPath })} />
      <PickFile title="Choose a certificate" extensions={['pem', 'crt', 'cer']} onPick={(webCaCertPath) => update({ webCaCertPath })} />
    </Row>
  )
}
