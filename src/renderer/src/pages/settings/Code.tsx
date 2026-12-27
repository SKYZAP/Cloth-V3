import { useState, type ReactNode } from 'react'
import clsx from 'clsx'
import { ArrowSquareOut, ArrowUpRight, CaretRight, CheckCircle, DownloadSimple, FolderOpen, Warning } from '@phosphor-icons/react'
import { warned } from '@shared/failures'
import { FORMAT_TOOLS, type CodeChecks, type FormatToolId, type FormatToolStatus } from '@shared/formatters'
import { LANGUAGES, type LanguageId } from '@shared/onboarding'
import { api, useAsync, useEvent } from '@/lib/api'
import { openSettingsView } from '@/lib/settings-place'
import { attempt, useApp } from '@/lib/store'
import { LanguageServerStatus, useLanguageServers } from '@/components/LanguageServers'
import { Button, Select, Spinner, Switch } from '@/components/ui'
import { GroupName, Line, Row, useSettings, WIDE } from './parts'

const FORMAT_GROUPS: { name: string; langs: LanguageId[] }[] = [
  { name: 'TypeScript and JavaScript', langs: ['typescript', 'javascript'] },
  { name: 'Python', langs: ['python'] },
  { name: 'Go', langs: ['go'] },
  { name: 'Rust', langs: ['rust'] },
  { name: 'C and C++', langs: ['cpp'] },
  { name: 'Java', langs: ['java'] }
]

function useChecks(): [CodeChecks, (p: Partial<CodeChecks>) => void] {
  const [s, update] = useSettings()
  return [s.codeChecks, (p) => update({ codeChecks: { ...s.codeChecks, ...p } })]
}

export function CodeWhenRow() {
  const [checks, set] = useChecks()
  return (
    <Row id="codeWhen">
      <Select className={WIDE} aria-label="When code changes" value={checks.when} onChange={(e) => set({ when: e.target.value as CodeChecks['when'] })}>
        <option value="agent">The agent formats and checks it</option>
        <option value="cloth">Cloth formats and checks it</option>
        <option value="off">Do nothing</option>
      </Select>
    </Row>
  )
}

export function CodeFixRow() {
  const [checks, set] = useChecks()
  return (
    <Row id="codeFix">
      <Switch checked={checks.fix} onChange={(fix) => set({ fix })} />
    </Row>
  )
}

export function CodeNoSetupRow() {
  const [checks, set] = useChecks()
  return (
    <Row id="codeNoSetup">
      <Select className={WIDE} aria-label="Folders with no setup of their own" value={checks.noSetup} onChange={(e) => set({ noSetup: e.target.value as CodeChecks['noSetup'] })}>
        <option value="skip">Leave them alone</option>
        <option value="defaults">Use Cloth’s tools</option>
      </Select>
    </Row>
  )
}

export function FormattersRow() {
  const [checks] = useChecks()
  const enabled = FORMAT_TOOLS.filter((t) => !checks.off.includes(t.id)).length
  return (
    <Row id="formatters" hint={`${enabled} of ${FORMAT_TOOLS.length} enabled`}>
      <Button size="sm" trailingIcon={<CaretRight size={13} aria-hidden="true" />} onClick={() => openSettingsView('formatters')}>
        Choose
      </Button>
    </Row>
  )
}

export function LanguagesRow() {
  const [s] = useSettings()
  const names = LANGUAGES.filter((l) => s.languages?.includes(l.id)).map((l) => l.name)
  return (
    <Row id="languages" hint={names.join(', ')}>
      <Button size="sm" trailingIcon={<CaretRight size={13} aria-hidden="true" />} onClick={() => openSettingsView('languages')}>
        Choose
      </Button>
    </Row>
  )
}

export function CodeRulesRow() {
  const { data: info } = useAsync(() => api.app.info(), [], 'app:info')
  return (
    <Row id="codeRules">
      <Button size="sm" icon={<FolderOpen size={13} aria-hidden="true" />} disabled={!info} onClick={() => info && void api.app.openPath(info.rulesDir)}>
        Open folder
      </Button>
    </Row>
  )
}

export function DesignRow() {
  return (
    <Row id="design">
      <Button size="sm" trailingIcon={<ArrowUpRight size={13} aria-hidden="true" />} onClick={() => useApp.getState().openDesign(null)}>
        Open in Library
      </Button>
    </Row>
  )
}

export function FormattersView() {
  const [s] = useSettings()
  const [checks, set] = useChecks()
  const { data: tools, setData: setTools } = useAsync(() => api.onboarding.formatters().catch(warned('checking the formatters', [])), [])
  const [busy, setBusy] = useState<Partial<Record<FormatToolId, { text: string; fraction: number | null }>>>({})
  useEvent('formatters', (e) => setBusy((b) => (b[e.id] ? { ...b, [e.id]: { text: e.text, fraction: e.fraction } } : b)))
  const run = async (id: FormatToolId, fn: () => Promise<FormatToolStatus[]>, done: string) => {
    setBusy((b) => ({ ...b, [id]: { text: 'Starting', fraction: null } }))
    const next = await attempt(fn, done)
    setBusy(({ [id]: _gone, ...rest }) => rest)
    if (next) setTools(next)
  }
  const chosen = s.languages ?? []
  const shown = FORMAT_GROUPS.filter((g) => !chosen.length || g.langs.some((l) => chosen.includes(l)))
  return (
    <div className="space-y-6">
      {shown.map((g) => (
        <section key={g.name}>
          <GroupName>{g.name}</GroupName>
          <div className="rounded-xl border border-line bg-card px-4">
            {FORMAT_TOOLS.filter((t) => t.languages.some((l) => g.langs.includes(l))).map((t) => (
              <Line key={t.id} name={t.name} hint={t.hint}>
                <FormatToolState
                  info={tools?.find((x) => x.id === t.id)}
                  name={t.name}
                  progress={busy[t.id]}
                  onInstall={() => void run(t.id, () => api.onboarding.installFormatter(t.id), `${t.name} installed`)}
                  onRemove={() => void run(t.id, () => api.onboarding.removeFormatter(t.id), `Removed Cloth’s copy of ${t.name}`)}
                />
                <Switch checked={!checks.off.includes(t.id)} onChange={(v) => set({ off: v ? checks.off.filter((x) => x !== t.id) : [...checks.off, t.id] })} ariaLabel={`Agents use ${t.name}`} />
              </Line>
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}

function FormatToolState({ info, name, progress, onInstall, onRemove }: { info: FormatToolStatus | undefined; name: string; progress?: { text: string; fraction: number | null }; onInstall(): void; onRemove(): void }) {
  if (!info) return <span className="text-caption text-dim">Checking…</span>
  if (progress)
    return (
      <span className="flex min-w-0 items-center justify-end gap-2 text-caption text-muted" role="status">
        <Spinner size={12} />
        <span className="truncate">
          {progress.text}
          {progress.fraction !== null && progress.fraction < 1 ? ` · ${Math.round(progress.fraction * 100)}%` : ''}
        </span>
      </span>
    )
  const link = (to: string, text: string) => (
    <button type="button" onClick={() => void api.app.openExternal(to)} className="inline-flex items-center gap-1 text-caption text-warn hover:underline">
      <Warning size={12} />
      {text}
      <ArrowSquareOut size={10} />
    </button>
  )
  const ok = (text: string) => (
    <span className="inline-flex min-w-0 items-center gap-1 text-caption text-ok">
      <CheckCircle size={13} weight="fill" className="shrink-0" />
      <span className="truncate">{text}</span>
    </span>
  )
  const needs = info.needs ? link(info.needs.url, `Needs ${info.needs.name}`) : null
  const wrap = (children: ReactNode) => <span className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1 mobile:justify-start">{children}</span>
  switch (info.status) {
    case 'bundled':
      return ok('Included with Cloth')
    case 'project':
      return <span className="text-caption text-dim">Uses each folder’s own copy</span>
    case 'toolchain':
      return needs
    case 'installed':
      return wrap(
        <>
          {ok(info.version ? `${name} ${info.version} installed` : `${name} installed`)}
          {needs}
          <Button size="sm" variant="ghost" onClick={onInstall}>
            Update
          </Button>
          <Button size="sm" variant="ghost" className="text-danger-hi hover:bg-danger-soft hover:text-danger-hi" onClick={onRemove}>
            Remove
          </Button>
        </>
      )
    case 'found':
      return wrap(
        <>
          {ok(`${info.program} found on this computer`)}
          {needs}
        </>
      )
    default:
      return wrap(
        <>
          {info.installable ? (
            <Button size="sm" variant="outline" icon={<DownloadSimple size={13} />} onClick={onInstall}>
              Install {name}
            </Button>
          ) : (
            info.url && (
              <button type="button" onClick={() => void api.app.openExternal(info.url!)} className="inline-flex items-center gap-1 text-caption text-warn hover:underline">
                How to install {name} <ArrowSquareOut size={10} />
              </button>
            )
          )}
          {needs}
        </>
      )
  }
}

export function LanguagesView() {
  const [s, update] = useSettings()
  const languages = s.languages ?? []
  const ls = useLanguageServers(LANGUAGES.map((l) => l.id))
  return (
    <>
      {LANGUAGES.map((l) => {
        const on = languages.includes(l.id)
        return (
          <Line key={l.id} name={l.name}>
            <div className={clsx('min-w-0', !on && 'opacity-60')}>
              <LanguageServerStatus info={ls.servers?.find((x) => x.id === l.id)} progress={ls.busy[l.id]} onInstall={() => void ls.install(l.id)} onRemove={() => void ls.remove(l.id)} />
            </div>
            <Switch checked={on} onChange={(v) => update({ languages: v ? [...languages, l.id] : languages.filter((x) => x !== l.id) })} ariaLabel={`I work in ${l.name}`} />
          </Line>
        )
      })}
    </>
  )
}
