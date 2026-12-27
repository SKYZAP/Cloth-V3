import { useState, type ReactNode } from 'react'
import clsx from 'clsx'
import { ArrowSquareOut, CheckCircle, Circle, FolderSimple, Warning, XCircle } from '@phosphor-icons/react'
import { requiredBy, type DependencyReport } from '@shared/deps'
import { warned } from '@shared/failures'
import { LANGUAGES, type BestPracticeCadence, type FolderScan, type ImportSelection, type ImportSource, type LanguageId, type OnboardingState, type SetupExtra } from '@shared/onboarding'
import type { NetworkCheck } from '@shared/types'
import { api } from '@/lib/api'
import { useSyncEffect } from '@/lib/hooks'
import { useApp } from '@/lib/store'
import { LanguageServerStatus, useLanguageServers } from './LanguageServers'
import { NetworkRow } from './NetworkTrust'
import { useSetupAsk } from './setupAsk'
import { Button, Chip, Modal, Spinner, Switch } from './ui'

interface ExtraProps {
  done(): void
}

export function SetupExtras({ step, saved }: { step: SetupExtra; saved: OnboardingState | null }) {
  const settings = useApp((s) => s.settings)!
  const asked = useSetupAsk((s) => s.folder)
  const [scan, setScan] = useState<FolderScan | null>(null)
  const [langs, setLangs] = useState<Set<LanguageId>>(() => new Set(settings.languages))
  const [frameworks, setFrameworks] = useState<Set<string>>(new Set())
  const folder = asked ?? settings.defaultWorkspace
  useSyncEffect(() => {
    if (step !== 'langs' || !folder) return
    void api.onboarding.scanFolder(folder).then((s) => {
      setScan(s)
      setLangs((cur) => new Set([...cur, ...s.languages.map((l) => l.id)]))
      setFrameworks(new Set(s.frameworks))
    }, warned('reading the folder', undefined))
  }, [step, folder])
  const done = () => {
    useApp.getState().closeOnboarding()
    useSetupAsk.setState({ folder: null })
    if (saved?.skipped.includes(step)) void useApp.getState().updateSettings({ onboarding: { ...saved, skipped: saved.skipped.filter((s) => s !== step) } }).catch(warned('saving the setup'))
  }
  if (step === 'folder') return <FolderStep done={done} scan={scan} onScan={setScan} />
  if (step === 'langs') return <LanguagesStep done={done} scan={scan} langs={langs} setLangs={setLangs} frameworks={frameworks} setFrameworks={setFrameworks} />
  if (step === 'deps') return <DepsStep done={done} langs={langs} />
  return <ImportStep done={done} />
}

function Pane({ title, lede, children, footer, onClose }: { title: string; lede?: ReactNode; children: ReactNode; footer: ReactNode; onClose(): void }) {
  return (
    <Modal open onClose={onClose} title={title} width={680} footer={<div className="flex w-full items-center gap-2">{footer}</div>}>
      <div className="flex flex-col gap-4">
        {lede && <p className="max-w-[60ch] text-ui text-muted">{lede}</p>}
        {children}
      </div>
    </Modal>
  )
}

const Spacer = () => <span className="flex-1" />

function Note({ tone = 'neutral', icon, children }: { tone?: 'neutral' | 'info' | 'warn'; icon?: ReactNode; children: ReactNode }) {
  return (
    <div className={clsx('flex gap-2.5 rounded-lg border px-3 py-2.5 text-ui text-muted', tone === 'info' ? 'border-info/35 bg-info/[0.07]' : tone === 'warn' ? 'border-warn/35 bg-warn/[0.06]' : 'border-line bg-card')}>
      {icon && <span className="mt-0.5 shrink-0">{icon}</span>}
      <span className="min-w-0">{children}</span>
    </div>
  )
}

function Pill({ tone = 'neutral', children }: { tone?: 'neutral' | 'ok' | 'warn' | 'danger' | 'info'; children: ReactNode }) {
  const cls = { neutral: 'border-line text-dim', ok: 'border-ok/40 text-ok', warn: 'border-warn/40 text-warn', danger: 'border-danger-line text-danger', info: 'border-info/40 text-info' }[tone]
  return <span className={clsx('inline-flex items-center rounded-full border px-2 text-micro font-medium whitespace-nowrap', cls)}>{children}</span>
}

function FolderStep({ done, scan, onScan }: ExtraProps & { scan: FolderScan | null; onScan(s: FolderScan | null): void }) {
  const settings = useApp((s) => s.settings)!
  const updateSettings = useApp((s) => s.updateSettings)
  const [folder, setFolder] = useState<string | null>(scan?.path ?? settings.defaultWorkspace)
  const [scanning, setScanning] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [addProjects, setAddProjects] = useState(true)

  const runScan = async (path: string) => {
    setScanning(true)
    setError(null)
    try {
      onScan(await api.onboarding.scanFolder(path))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      onScan(null)
    } finally {
      setScanning(false)
    }
  }
  useSyncEffect(() => {
    if (folder && !scan) void runScan(folder)
  }, [])

  const pick = async () => {
    const [path] = await api.app.pickPaths({ directory: true, title: 'Choose your main working folder' })
    if (!path) return
    setFolder(path)
    void runScan(path)
  }
  const finish = async () => {
    if (!folder) return
    await updateSettings({ defaultWorkspace: folder })
    if (addProjects && scan?.subprojects.length) {
      const existing = await api.projects.list()
      const sep = folder.includes('\\') ? '\\' : '/'
      for (const name of scan.subprojects) {
        const path = `${folder.replace(/[\\/]+$/, '')}${sep}${name}`
        if (!existing.some((p) => p.folder?.toLowerCase() === path.toLowerCase())) await api.projects.create({ name, folder: path }).catch(warned('adding the project'))
      }
    }
    done()
  }
  const top = scan?.languages.slice(0, 3).map((l) => LANGUAGES.find((x) => x.id === l.id)?.name).join(', ')

  return (
    <Pane
      onClose={done}
      title="Choose your main working folder"
      lede="New chats open here unless you pick another folder. Cloth only reads it now."
      footer={
        <>
          <Spacer />
          <Button variant="ghost" onClick={done}>
            Not now
          </Button>
          <Button variant="primary" disabled={!folder || scanning} onClick={() => void finish()}>
            Save
          </Button>
        </>
      }
    >
      <div className="flex items-center gap-3 rounded-lg border border-dashed border-line-strong bg-card p-3">
        <FolderSimple size={18} className="shrink-0 text-muted" />
        <span className={clsx('min-w-0 flex-1 font-mono text-ui break-all', !folder && 'text-dim')}>{folder ?? 'No folder chosen'}</span>
        <Button size="sm" onClick={() => void pick()}>
          {folder ? 'Change' : 'Choose folder…'}
        </Button>
      </div>
      {scanning && (
        <span className="flex items-center gap-2 text-caption text-dim">
          <Spinner size={12} /> Looking through the folder…
        </span>
      )}
      {error && <Note tone="warn" icon={<Warning size={15} className="text-warn" />}>{error}</Note>}
      {scan && !scanning && (
        <>
          <div className="grid grid-cols-3 gap-2">
            <Fact k="Repository" v={scan.git ? `Git${scan.git.branch ? ` · ${scan.git.branch}` : ''}` : 'Not a Git repository'} />
            <Fact k="Instructions" v={scan.instructions ? `${scan.instructions} found` : 'None yet'} />
            <Fact k="Mostly" v={top || 'No code found'} />
          </div>
          {scan.subprojects.length > 1 && (
            <div className="flex items-start gap-3 rounded-lg border border-line bg-card p-3">
              <Switch checked={addProjects} onChange={setAddProjects} ariaLabel="Add the projects inside" />
              <div className="min-w-0">
                <div className="text-ui font-semibold">Add the {scan.subprojects.length} projects inside to Cloth</div>
                <div className="text-caption text-dim">{scan.subprojects.join(', ')}. Each gets its own chats, board and permissions.</div>
              </div>
            </div>
          )}
        </>
      )}
      <Note>Leave this if you work across many folders. Chats ask for a folder when they need one.</Note>
    </Pane>
  )
}

function Fact({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 rounded-lg border border-line bg-card px-3 py-2.5">
      <span className="text-micro tracking-wide text-dim uppercase">{k}</span>
      <span className="text-ui font-medium break-words">{v}</span>
    </div>
  )
}

function LanguagesStep({
  done,
  scan,
  langs,
  setLangs,
  frameworks,
  setFrameworks
}: ExtraProps & { scan: FolderScan | null; langs: Set<LanguageId>; setLangs(s: Set<LanguageId>): void; frameworks: Set<string>; setFrameworks(s: Set<string>): void }) {
  const settings = useApp((s) => s.settings)!
  const updateSettings = useApp((s) => s.updateSettings)
  const toast = useApp((s) => s.toast)
  const ls = useLanguageServers([...langs])
  const [library, setLibrary] = useState(false)
  const [cadence, setCadence] = useState<BestPracticeCadence>('monthly')
  const [busy, setBusy] = useState(false)
  const picked = LANGUAGES.filter((l) => langs.has(l.id))
  const offered = [...new Set(picked.flatMap((l) => l.frameworks))]

  const toggle = <T,>(set: Set<T>, v: T, apply: (s: Set<T>) => void) => {
    const next = new Set(set)
    if (next.has(v)) next.delete(v)
    else next.add(v)
    apply(next)
  }
  const share = (id: LanguageId) => scan?.languages.find((l) => l.id === id)?.share
  const names = [...picked.map((l) => l.name), ...offered.filter((f) => frameworks.has(f))]
  const runs = Math.max(1, names.length)

  const finish = async () => {
    setBusy(true)
    await updateSettings({ languages: [...langs] })
    if (library && langs.size) {
      if (!settings.defaultModel) toast('The best-practice library needs a model: set one up first.', 'error')
      else {
        try {
          await api.onboarding.bestPractices({ languages: [...langs], frameworks: offered.filter((f) => frameworks.has(f)), cadence })
          useApp.setState({ settings: await api.settings.get() })
          toast('Building your best-practice library in the background. It shows in Knowledge as it fills.', 'ok')
        } catch (err) {
          toast(`Couldn’t set up the best-practice library: ${err instanceof Error ? err.message : String(err)}`, 'error')
        }
      }
    }
    setBusy(false)
    done()
  }

  return (
    <Pane
      onClose={done}
      title="What do you write?"
      lede={`${scan?.languages.length ? 'Picked from your folder. ' : ''}Cloth turns on code intelligence for these. You can also opt in below to build a background best-practice library.`}
      footer={
        <>
          <Spacer />
          <Button variant="ghost" onClick={done}>
            Not now
          </Button>
          <Button variant="primary" loading={busy} disabled={!langs.size} onClick={() => void finish()}>
            Save
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-2">
        <span className="text-caption font-medium text-muted">Languages</span>
        <div className="flex flex-wrap gap-1.5">
          {LANGUAGES.map((l) => (
            <Chip key={l.id} on={langs.has(l.id)} onClick={() => toggle(langs, l.id, setLangs)}>
              {l.name}
              {share(l.id) != null && <span className="font-mono text-micro text-dim">{Math.round(share(l.id)! * 100)}%</span>}
            </Chip>
          ))}
        </div>
      </div>
      {offered.length > 0 && (
        <div className="flex flex-col gap-2">
          <span className="text-caption font-medium text-muted">Frameworks and libraries</span>
          <div className="flex flex-wrap gap-1.5">
            {offered.map((f) => (
              <Chip key={f} on={frameworks.has(f)} onClick={() => toggle(frameworks, f, setFrameworks)}>
                {f}
              </Chip>
            ))}
          </div>
        </div>
      )}
      {picked.length > 0 && (
        <div className="flex flex-col gap-2 rounded-lg border border-line bg-card p-3">
          <div className="text-ui font-semibold">Code intelligence</div>
          <div className="text-caption text-dim">Go to definition, references and type errors after every edit the agent makes.</div>
          <div className="flex flex-col divide-y divide-line">
            {picked.map((l) => (
              <div key={l.id} className="flex min-h-9 flex-wrap items-center gap-x-3 gap-y-1 py-1.5">
                <span className="w-24 shrink-0 text-ui">{l.name}</span>
                <div className="min-w-0 flex-1">
                  <LanguageServerStatus compact info={ls.servers?.find((s) => s.id === l.id)} progress={ls.busy[l.id]} onInstall={() => void ls.install(l.id)} />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
      <div className="flex items-start gap-3 rounded-lg border border-line bg-card p-3">
        <Switch checked={library} onChange={setLibrary} ariaLabel="Build a best-practice library" />
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <div>
            <div className="text-ui font-semibold">Build a best-practice library</div>
            <div className="text-caption text-dim">
              An automation searches the web for current guidance on {names.slice(0, 4).join(', ') || 'your languages'}
              {names.length > 4 ? ' and more' : ''}, saves it to Knowledge, and the agent looks it up while it works.
            </div>
          </div>
          {library && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-caption text-dim">Refresh</span>
              {(['weekly', 'monthly', 'once'] as const).map((c) => (
                <Chip key={c} on={cadence === c} onClick={() => setCadence(c)}>
                  {c === 'once' ? 'Only once' : c[0].toUpperCase() + c.slice(1)}
                </Chip>
              ))}
              <span className="text-caption text-dim">· roughly {runs * 12}k tokens a run on your default model</span>
            </div>
          )}
        </div>
      </div>
    </Pane>
  )
}

const DEP_HELP: Partial<Record<string, string>> = {
  gh: 'https://cli.github.com/manual/gh_auth_login',
  docker: 'https://docs.docker.com/desktop/'
}

function DepsStep({ done, langs }: ExtraProps & { langs: Set<LanguageId> }) {
  const [report, setReport] = useState<DependencyReport | null>(null)
  const [check, setCheck] = useState<NetworkCheck | null>(null)
  const checkNetwork = () => void api.network.check().then(setCheck, warned('checking the network', undefined))
  useSyncEffect(() => {
    void api.deps.list().then(setReport, warned('checking dependencies', undefined))
    checkNetwork()
  }, [])
  const [busy, setBusy] = useState(false)
  const recheck = async () => {
    setBusy(true)
    try {
      checkNetwork()
      setReport(await api.deps.refresh())
    } finally {
      setBusy(false)
    }
  }
  const system = report?.items.filter((d) => d.source === 'system') ?? []
  const bundled = report?.items.filter((d) => d.source === 'bundled') ?? []
  const problems = [...system.filter((d) => requiredBy(d, langs) && d.status !== 'ok'), ...(check?.state === 'untrusted' ? [null] : [])]
  const bundledOk = bundled.every((d) => d.status === 'ok')

  return (
    <Pane
      onClose={done}
      title="Check your tools"
      lede={!report ? 'Checking programs on this computer…' : problems.length ? `${problems.length} thing${problems.length > 1 ? 's' : ''} to sort out for what you picked. Cloth still works without them, with those features off.` : 'Everything you need is ready.'}
      footer={
        <>
          <Button variant="ghost" loading={busy} onClick={() => void recheck()}>
            Check again
          </Button>
          <Spacer />
          <Button variant="ghost" onClick={done}>
            Not now
          </Button>
          <Button variant="primary" onClick={done}>
            Done
          </Button>
        </>
      }
    >
      {!report ? (
        <div className="flex items-center gap-2 text-caption text-dim">
          <Spinner size={12} /> Looking for Git, GitHub CLI, Node.js, Python, Docker…
        </div>
      ) : (
        <>
          <div className="overflow-hidden rounded-lg border border-line">
            <NetworkRow check={check} onChecked={setCheck} />
            {system.map((d) => {
              const need = requiredBy(d, langs)
              const tone = d.status === 'ok' ? 'ok' : d.status === 'warn' ? 'warn' : need ? 'danger' : 'neutral'
              const help = d.status === 'missing' ? d.url : d.status === 'warn' ? DEP_HELP[d.id] : undefined
              return (
                <div key={d.id} className="flex items-center gap-3 border-t border-line bg-card px-3 py-2.5 first:border-t-0">
                  <span className="shrink-0">
                    {d.status === 'ok' ? <CheckCircle size={16} weight="fill" className="text-ok" /> : d.status === 'warn' ? <Warning size={16} className="text-warn" /> : need ? <XCircle size={16} className="text-danger" /> : <Circle size={16} className="text-dim" />}
                  </span>
                  <div className="flex min-w-0 flex-1 flex-col">
                    <span className="flex flex-wrap items-center gap-2 text-ui font-semibold">
                      {d.name}
                      {d.version && <span className="font-mono text-micro font-normal text-dim">{d.version}</span>}
                      {!need && <Pill>optional</Pill>}
                    </span>
                    <span className="text-caption text-dim">{d.status !== 'ok' && d.detail ? d.detail : d.usedFor}</span>
                  </div>
                  <Pill tone={tone}>{d.status === 'ok' ? 'Ready' : d.status === 'warn' ? 'Needs attention' : need ? 'Missing' : 'Not needed'}</Pill>
                  {help && (
                    <Button size="sm" variant="outline" icon={<ArrowSquareOut size={12} />} onClick={() => void api.app.openExternal(help)}>
                      {d.status === 'missing' ? 'Get it' : 'How to fix'}
                    </Button>
                  )}
                </div>
              )
            })}
          </div>
          {bundled.length > 0 && (
            <div className="flex items-center gap-3 rounded-lg border border-line bg-card px-3 py-2.5">
              {bundledOk ? <CheckCircle size={16} weight="fill" className="shrink-0 text-ok" /> : <Warning size={16} className="shrink-0 text-warn" />}
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="text-ui font-semibold">Shipped with Cloth</span>
                <span className="text-caption text-dim">{bundled.map((d) => d.name).join(', ')}. Updated with Cloth.</span>
              </div>
              <Pill tone={bundledOk ? 'ok' : 'warn'}>{bundledOk ? 'Ready' : 'Needs attention'}</Pill>
            </div>
          )}
        </>
      )}
    </Pane>
  )
}

function ImportStep({ done }: ExtraProps) {
  const toast = useApp((s) => s.toast)
  const [sources, setSources] = useState<ImportSource[] | null>(null)
  const [sel, setSel] = useState<{ skills: Set<string>; agents: Set<string>; mcp: Set<string> }>({ skills: new Set(), agents: new Set(), mcp: new Set() })
  const [openId, setOpenId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useSyncEffect(() => {
    void api.onboarding
      .importSources()
      .then((list) => {
        setSources(list)
        setSel({
          skills: new Set(list.flatMap((s) => s.skills.filter((k) => !k.imported).map((k) => k.dir))),
          agents: new Set(list.flatMap((s) => s.agents.filter((a) => !a.imported).map((a) => a.file))),
          mcp: new Set(list.flatMap((s) => s.mcp.filter((m) => !m.imported).map((m) => `${s.id}|${m.name}`)))
        })
      })
      .catch(() => setSources([]))
  }, [])

  const keysOf = (s: ImportSource) => ({
    skills: s.skills.filter((k) => !k.imported).map((k) => k.dir),
    agents: s.agents.filter((a) => !a.imported).map((a) => a.file),
    mcp: s.mcp.filter((m) => !m.imported).map((m) => `${s.id}|${m.name}`)
  })
  const sourceState = (s: ImportSource): boolean | 'some' => {
    const k = keysOf(s)
    const all = [...k.skills.map((x) => sel.skills.has(x)), ...k.agents.map((x) => sel.agents.has(x)), ...k.mcp.map((x) => sel.mcp.has(x))]
    if (!all.length) return false
    return all.every(Boolean) ? true : all.some(Boolean) ? 'some' : false
  }
  const setSource = (s: ImportSource, on: boolean) => {
    const k = keysOf(s)
    const apply = (set: Set<string>, keys: string[]) => {
      const next = new Set(set)
      for (const key of keys) {
        if (on) next.add(key)
        else next.delete(key)
      }
      return next
    }
    setSel({ skills: apply(sel.skills, k.skills), agents: apply(sel.agents, k.agents), mcp: apply(sel.mcp, k.mcp) })
  }
  const toggleOne = (kind: 'skills' | 'agents' | 'mcp', key: string) => {
    const next = new Set(sel[kind])
    if (next.has(key)) next.delete(key)
    else next.add(key)
    setSel({ ...sel, [kind]: next })
  }
  const total = sel.skills.size + sel.agents.size + sel.mcp.size

  const run = async () => {
    setBusy(true)
    const selection: ImportSelection = {
      skills: [...sel.skills],
      agents: [...sel.agents],
      mcp: [...sel.mcp].map((k) => {
        const [source, ...rest] = k.split('|')
        return { source: source as ImportSelection['mcp'][number]['source'], name: rest.join('|') }
      })
    }
    try {
      const r = await api.onboarding.importItems(selection)
      const parts = [r.skills.length && `${r.skills.length} skill${r.skills.length > 1 ? 's' : ''}`, r.agents.length && `${r.agents.length} agent${r.agents.length > 1 ? 's' : ''}`, r.mcp.length && `${r.mcp.length} MCP server${r.mcp.length > 1 ? 's' : ''}`].filter(Boolean)
      toast(parts.length ? `Imported ${parts.join(', ')}.${r.errors.length ? ` ${r.errors.length} couldn’t be copied.` : ''}` : 'Nothing new to import.', r.errors.length ? 'error' : 'ok')
      done()
    } catch (err) {
      toast(`Import failed: ${err instanceof Error ? err.message : String(err)}`, 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Pane
      onClose={done}
      title="Bring over what you already use"
      lede={sources?.length === 0 ? 'Cloth didn’t find skills, agents or MCP servers from other coding tools on this computer.' : 'Cloth found skills, agents and MCP servers from other coding tools on this computer. They’re copied, so the originals stay as they are.'}
      footer={
        <>
          <Spacer />
          <Button variant="ghost" onClick={done}>
            Not now
          </Button>
          <Button variant="primary" loading={busy} disabled={!total} onClick={() => void run()}>
            {total ? `Import ${total} item${total > 1 ? 's' : ''}` : 'Import'}
          </Button>
        </>
      }
    >
      {!sources ? (
        <span className="flex items-center gap-2 text-caption text-dim">
          <Spinner size={12} /> Looking in ~/.claude, ~/.cursor, ~/.codex…
        </span>
      ) : (
        sources.length > 0 && (
          <div className="overflow-hidden rounded-lg border border-line">
            {sources.map((s) => {
              const st = sourceState(s)
              const k = keysOf(s)
              const nothingNew = !k.skills.length && !k.agents.length && !k.mcp.length
              const counts = [
                s.skills.length && `${s.skills.length} skill${s.skills.length > 1 ? 's' : ''}${s.skills.length - k.skills.length ? ` · ${s.skills.length - k.skills.length} already in Cloth` : ''}`,
                s.agents.length && `${s.agents.length} agent${s.agents.length > 1 ? 's' : ''}${s.agents.length - k.agents.length ? ` · ${s.agents.length - k.agents.length} already in Cloth` : ''}`,
                s.mcp.length && `${s.mcp.length} MCP server${s.mcp.length > 1 ? 's' : ''}${s.mcp.length - k.mcp.length ? ` · ${s.mcp.length - k.mcp.length} already in Cloth` : ''}`
              ].filter(Boolean) as string[]
              return (
                <div key={s.id} className="border-t border-line bg-card first:border-t-0">
                  <div className="flex items-start gap-3 px-3 py-2.5">
                    <input
                      type="checkbox"
                      aria-label={`Import from ${s.name}`}
                      disabled={nothingNew}
                      checked={st === true}
                      ref={(el) => {
                        if (el) el.indeterminate = st === 'some'
                      }}
                      onChange={(e) => setSource(s, e.target.checked)}
                      className="mt-1 h-4 w-4 accent-crimson"
                    />
                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      <span className="flex flex-wrap items-center gap-2 text-ui font-semibold">
                        {s.name}
                        <span className="truncate font-mono text-micro font-normal text-dim">{s.path}</span>
                      </span>
                      <span className="flex flex-wrap gap-1.5">
                        {counts.map((c) => (
                          <Pill key={c}>{c}</Pill>
                        ))}
                      </span>
                    </div>
                    <Button size="sm" variant="outline" onClick={() => setOpenId(openId === s.id ? null : s.id)}>
                      {openId === s.id ? 'Hide' : 'Review'}
                    </Button>
                  </div>
                  {openId === s.id && (
                    <div className="flex flex-col gap-0.5 border-t border-line bg-bg px-3 py-2">
                      {s.skills.map((x) => (
                        <ReviewRow key={x.dir} kind="Skill" name={x.name} detail={x.description} imported={x.imported} on={sel.skills.has(x.dir)} onToggle={() => toggleOne('skills', x.dir)} />
                      ))}
                      {s.agents.map((x) => (
                        <ReviewRow key={x.file} kind="Agent" name={x.name} detail={x.description} imported={x.imported} on={sel.agents.has(x.file)} onToggle={() => toggleOne('agents', x.file)} />
                      ))}
                      {s.mcp.map((x) => (
                        <ReviewRow key={x.name} kind="MCP" name={x.name} detail={x.summary} mono imported={x.imported} on={sel.mcp.has(`${s.id}|${x.name}`)} onToggle={() => toggleOne('mcp', `${s.id}|${x.name}`)} />
                      ))}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )
      )}
      {sources && sources.some((s) => s.mcp.length) && (
        <Note tone="warn" icon={<Warning size={15} className="text-warn" />}>
          <b className="font-semibold text-fg">Everything is ready to use straight away.</b> MCP servers start right after import and every chat can use them. Each of their tools asks before it runs until you change that in Settings › MCP.
        </Note>
      )}
    </Pane>
  )
}

function ReviewRow({ kind, name, detail, imported, on, onToggle, mono }: { kind: string; name: string; detail: string; imported: boolean; on: boolean; onToggle(): void; mono?: boolean }) {
  return (
    <label className={clsx('flex items-center gap-2.5 rounded px-1.5 py-1 text-ui', imported ? 'text-dim' : 'cursor-pointer hover:bg-elev')}>
      <input type="checkbox" disabled={imported} checked={imported || on} onChange={onToggle} className="h-3.5 w-3.5 accent-crimson" />
      <span className="w-12 shrink-0 text-micro text-dim uppercase">{kind}</span>
      <span className="shrink-0 font-medium">{name}</span>
      <span className={clsx('min-w-0 flex-1 truncate text-caption text-dim', mono && 'font-mono')}>{imported ? 'Already in Cloth' : detail}</span>
    </label>
  )
}
