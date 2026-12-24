import { useState, type ReactNode } from 'react'
import clsx from 'clsx'
import { ArrowSquareOut, CheckCircle, DownloadSimple, FolderOpen, Warning } from '@phosphor-icons/react'
import { FORMAT_TOOLS, type CodeChecks, type FormatToolId, type FormatToolStatus } from '@shared/formatters'
import { LANGUAGES, type LanguageId } from '@shared/onboarding'
import type { Settings } from '@shared/types'
import { api, useEvent } from '@/lib/api'
import { useSyncEffect } from '@/lib/hooks'
import { isMobile } from '@/lib/platform'
import { attempt, useApp } from '@/lib/store'
import { LanguageServerStatus, useLanguageServers } from '@/components/LanguageServers'
import { Button, Select, Spinner, Switch } from '@/components/ui'
import { Group, Row } from './parts'

const WHEN_HINTS: Record<CodeChecks['when'], string> = {
  agent: 'Agents are told the folder’s formatter and linter commands, and run them on the files they changed before they finish.',
  cloth: 'Cloth runs them itself right after each write or edit, and shows the agent what’s left, so formatting doesn’t depend on the agent remembering.',
  off: 'Nothing runs. Agents may still run a folder’s lint script when a task asks for it.'
}

const FORMAT_GROUPS: { name: string; langs: LanguageId[] }[] = [
  { name: 'TypeScript and JavaScript', langs: ['typescript', 'javascript'] },
  { name: 'Python', langs: ['python'] },
  { name: 'Go', langs: ['go'] },
  { name: 'Rust', langs: ['rust'] },
  { name: 'C and C++', langs: ['cpp'] },
  { name: 'Java', langs: ['java'] }
]

export function FormattingSection({ settings }: { settings: Settings }) {
  const update = useApp((s) => s.updateSettings)
  const checks = settings.codeChecks
  const set = (p: Partial<CodeChecks>) => void update({ codeChecks: { ...checks, ...p } })
  const [tools, setTools] = useState<FormatToolStatus[] | null>(null)
  const [busy, setBusy] = useState<Partial<Record<FormatToolId, { text: string; fraction: number | null }>>>({})
  useSyncEffect(() => {
    let live = true
    void api.onboarding.formatters().then(
      (t) => live && setTools(t),
      () => live && setTools([])
    )
    return () => {
      live = false
    }
  }, [])
  useEvent('formatters', (e) => setBusy((b) => (b[e.id] ? { ...b, [e.id]: { text: e.text, fraction: e.fraction } } : b)))
  const run = async (id: FormatToolId, fn: () => Promise<FormatToolStatus[]>, done: string) => {
    setBusy((b) => ({ ...b, [id]: { text: 'Starting', fraction: null } }))
    const next = await attempt(fn, done)
    setBusy(({ [id]: _gone, ...rest }) => rest)
    if (next) setTools(next)
  }
  const off = checks.when === 'off'
  const chosen = settings.languages ?? []
  const shown = (langs: LanguageId[]) => !chosen.length || langs.some((l) => chosen.includes(l))
  return (
    <>
      <Group title="Formatting and linting" note="Only the files a change touched are checked, so a folder is never reformatted as a whole.">
        <Row label="When code changes" hint={WHEN_HINTS[checks.when]}>
          <Select className="w-72 mobile:w-full" aria-label="When code changes" value={checks.when} onChange={(e) => set({ when: e.target.value as CodeChecks['when'] })}>
            <option value="agent">The agent runs them before it finishes</option>
            <option value="cloth">Cloth runs them after every change</option>
            <option value="off">Off</option>
          </Select>
        </Row>
        <div className={clsx(off && 'opacity-50')}>
          <Row label="Fix what they can" hint="Formatters rewrite the changed files and linters apply their safe fixes. Off, they only report, and the agent fixes what they find.">
            <Switch checked={checks.fix} disabled={off} onChange={(fix) => set({ fix })} ariaLabel="Fix what they can" />
          </Row>
        </div>
        <div className={clsx(off && 'opacity-50')}>
          <Row label="Folders with no setup of their own" hint="A folder’s own config and copy of a tool always come first. This decides what happens in a folder that has neither.">
            <Select className="w-72 mobile:w-full" aria-label="Folders with no setup of their own" disabled={off} value={checks.noSetup} onChange={(e) => set({ noSetup: e.target.value as CodeChecks['noSetup'] })}>
              <option value="skip">Leave them as they are</option>
              <option value="defaults">Use Cloth’s copies with their defaults</option>
            </Select>
          </Row>
        </div>
      </Group>
      <Group title="Formatters and linters" note="Shown for the languages switched on under Languages. Tools Cloth installs go in its data folder and are used only where a folder doesn’t have its own copy.">
        {FORMAT_GROUPS.filter((g) => shown(g.langs)).map((g) => (
          <div key={g.name}>
            <div className="px-3 pb-1 pt-2.5 text-caption font-semibold text-muted">{g.name}</div>
            {FORMAT_TOOLS.filter((t) => t.languages.some((l) => g.langs.includes(l))).map((t) => {
              const use = !checks.off.includes(t.id)
              return (
                <div key={t.id} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-3 py-2.5 mobile:grid-cols-[auto_minmax(0,1fr)]">
                  <Switch checked={use} onChange={(v) => set({ off: v ? checks.off.filter((x) => x !== t.id) : [...checks.off, t.id] })} ariaLabel={`Agents use ${t.name}`} />
                  <div className={clsx('min-w-0', !use && 'opacity-60')}>
                    <div className="flex flex-wrap items-center gap-2 text-ui font-medium">
                      {t.name}
                      <span className="rounded bg-elev-2 px-1.5 text-micro font-medium text-muted">{t.kind}</span>
                    </div>
                    <div className="text-caption leading-snug text-dim">{t.hint}</div>
                  </div>
                  <div className="mobile:col-start-2">
                    <FormatToolState
                      info={tools?.find((x) => x.id === t.id)}
                      name={t.name}
                      progress={busy[t.id]}
                      onInstall={() => void run(t.id, () => api.onboarding.installFormatter(t.id), `${t.name} installed`)}
                      onRemove={() => void run(t.id, () => api.onboarding.removeFormatter(t.id), `Removed Cloth’s copy of ${t.name}`)}
                    />
                  </div>
                </div>
              )
            })}
          </div>
        ))}
      </Group>
    </>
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
          <Button size="sm" variant="ghost" onClick={onRemove}>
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

export function LanguagesSection({ languages }: { languages: LanguageId[] }) {
  const update = useApp((s) => s.updateSettings)
  const ls = useLanguageServers(LANGUAGES.map((l) => l.id))
  const on = new Set(languages)
  return (
    <Group title="Languages" note="Code intelligence runs only for the languages switched on here. TypeScript, JavaScript and Python servers ship with Cloth; the others install into Cloth’s data folder, or come from this computer when already installed.">
      {LANGUAGES.map((l) => (
        <div key={l.id} className="flex min-h-12 flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-line px-4 py-2 first:border-t-0">
          <Switch checked={on.has(l.id)} onChange={(v) => void update({ languages: v ? [...languages, l.id] : languages.filter((x) => x !== l.id) })} ariaLabel={`I work in ${l.name}`} />
          <span className="w-24 shrink-0 text-ui">{l.name}</span>
          <div className={clsx('min-w-0 flex-1', !on.has(l.id) && 'opacity-60')}>
            <LanguageServerStatus info={ls.servers?.find((s) => s.id === l.id)} progress={ls.busy[l.id]} onInstall={() => void ls.install(l.id)} onRemove={() => void ls.remove(l.id)} />
          </div>
        </div>
      ))}
    </Group>
  )
}

export function CodingRulesSection() {
  const [rulesDir, setRulesDir] = useState<string | null>(null)
  useSyncEffect(() => {
    void api.app.info().then((info) => setRulesDir(info.rulesDir))
  }, [])
  return (
    <>
      <Group title="Rule checks" note="After each change, agents see the rule violations that change introduced and fix them in the same turn. For a project's own conventions, write them in its AGENTS.md.">
        <Row label="Rule files" hint="ast-grep rules (.yml) in this folder are checked in every folder, and a folder's own sgconfig.yml rules too. Cloth adds its built-in rules here once: edit or delete them as you like." stacked>
          <div className="flex items-center gap-2">
            <span className="selectable min-w-0 flex-1 truncate rounded-md border border-line bg-bg px-2.5 py-1.5 font-mono text-caption text-muted">{rulesDir ?? '…'}</span>
            {!isMobile && rulesDir && (
              <Button size="sm" icon={<FolderOpen size={13} />} onClick={() => void api.app.openPath(rulesDir)}>
                Open
              </Button>
            )}
          </div>
        </Row>
      </Group>
    </>
  )
}
