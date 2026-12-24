import { useState } from 'react'
import { ArrowClockwise, ArrowCounterClockwise, DownloadSimple, FolderOpen } from '@phosphor-icons/react'
import type { AppInfo, UpdateStatus } from '@shared/types'
import { api, useEvent } from '@/lib/api'
import { useSyncEffect } from '@/lib/hooks'
import { isMobile } from '@/lib/platform'
import { useApp } from '@/lib/store'
import { Logo } from '@/components/Logo'
import { Button, Card, chooseAction } from '@/components/ui'
import { Group, Row } from './parts'

const EXTRAS = [
  { step: 'folder', label: 'Main folder', hint: 'The folder new chats start in.', button: 'Choose' },
  { step: 'langs', label: 'Languages', hint: 'Lets Cloth check the code it writes in the languages you use.', button: 'Choose' },
  { step: 'deps', label: 'Programs Cloth uses', hint: 'Check that Git, Docker and the others are ready.', button: 'Check' },
  { step: 'import', label: 'Other coding apps', hint: 'Bring in rules, skills and connections from them.', button: 'Import' }
] as const

export function AboutSection() {
  const [info, setInfo] = useState<AppInfo | null>(null)
  useSyncEffect(() => {
    void api.app.info().then(setInfo)
  }, [])
  useEvent('settings', () => void api.app.info().then(setInfo))
  if (!info) return null
  const folder = (path: string) => (
    <div className="flex items-center gap-2">
      <span className="selectable min-w-0 flex-1 truncate rounded-md border border-line bg-bg px-2.5 py-1.5 font-mono text-caption text-muted">{path}</span>
      {!isMobile && (
        <Button size="sm" icon={<FolderOpen size={13} />} onClick={() => void api.app.openPath(path)}>
          Open
        </Button>
      )}
    </div>
  )
  return (
    <>
      <Group title="Data">
        <Row label="Config folder" hint="Your settings (settings.json), MCP servers (mcp.json), agents, rule checks and AGENTS.md, as files you can edit, sync or share. Changes made by hand apply at once. Secrets stay encrypted in the data folder." stacked>
          {folder(info.configDir)}
          {info.configProblems.map((p) => (
            <div key={p.file} role="alert" className="mt-2 rounded-lg border border-danger-line bg-danger-soft px-3 py-2 text-caption text-danger-hi">
              {p.message}
            </div>
          ))}
        </Row>
        <Row label="Skills folder" hint="Shared with other tools that read ~/.agents/skills, such as the skills CLI." stacked>
          {folder(info.skillsDir)}
        </Row>
        <Row label="Data folder" hint="Chats, usage, providers and caches. API keys and MCP secrets are encrypted with the OS keychain." stacked>
          {folder(info.dataDir)}
        </Row>
      </Group>
      {!isMobile && (
        <Group title="Setup">
          <Row label="First-run setup" hint="Where Cloth runs, your model and a first chat.">
            <Button size="sm" onClick={() => useApp.getState().openOnboarding('welcome')}>
              Run setup again
            </Button>
          </Row>
          {EXTRAS.map((e) => (
            <Row key={e.step} label={e.label} hint={e.hint}>
              <Button size="sm" onClick={() => useApp.getState().openOnboarding(e.step)}>
                {e.button}
              </Button>
            </Row>
          ))}
        </Group>
      )}
      <Card className="flex items-center gap-3 p-4">
        <Logo size={32} />
        <div>
          <div className="text-body font-semibold">Cloth {info.version}</div>
          <div className="text-caption text-dim">
            Electron {info.electron} · Node {info.node} · {info.platform} · agent runtime: pi-agent-core
          </div>
        </div>
      </Card>
      {!isMobile && <UpdatesGroup />}
      {!isMobile && <ResetGroup />}
    </>
  )
}

function ResetGroup() {
  const [resetting, setResetting] = useState(false)
  const reset = async () => {
    const choice = await chooseAction(
      'This deletes all your chats, projects, boards, knowledge, skills, agents, automations, providers and API keys, and every setting, then restarts Cloth as if it were just installed. Your own folders and repositories are left alone. This can’t be undone.',
      { title: 'Reset Cloth?', danger: true, confirmLabel: 'Delete everything', alternative: 'Keep downloaded models', cancelLabel: 'Cancel' }
    )
    if (choice === 'cancel') return
    setResetting(true)
    try {
      await api.app.reset({ keepModels: choice === 'alternative' })
    } catch (err) {
      setResetting(false)
      useApp.getState().toast(`Couldn't reset Cloth: ${err instanceof Error ? err.message : String(err)}`, 'error')
    }
  }
  return (
    <Group title="Reset">
      <Row label="Reset Cloth" hint="Deletes everything Cloth has saved and restarts it with only the defaults. You can keep downloaded models so they don't need downloading again.">
        <Button size="sm" variant="danger" icon={<ArrowCounterClockwise size={13} />} disabled={resetting} onClick={() => void reset()}>
          {resetting ? 'Restarting…' : 'Reset Cloth…'}
        </Button>
      </Row>
    </Group>
  )
}

const UPDATE_REPO = 'SKYZAP/Cloth-V3'
const mb = (bytes: number) => `${Math.round(bytes / 1_048_576)} MB`

function UpdatesGroup() {
  const [st, setSt] = useState<UpdateStatus | null>(null)
  useSyncEffect(() => {
    void api.updates.status().then(setSt)
  }, [])
  useEvent('updates', setSt)
  if (!st) return null

  const pct = st.progress && st.progress.total ? Math.round((st.progress.transferred / st.progress.total) * 100) : 0
  const summary = !st.supported
    ? 'This build can’t update itself. Installed Windows and Linux builds can.'
    : st.state === 'checking'
        ? 'Checking GitHub…'
        : st.state === 'none'
          ? `Cloth ${st.current} is the newest version.`
          : st.state === 'available'
            ? `Cloth ${st.version} is available${st.size ? ` (${mb(st.size)})` : ''}.`
            : st.state === 'downloading'
              ? `Downloading Cloth ${st.version}… ${pct}%`
              : st.state === 'ready'
                ? `Cloth ${st.version} is downloaded. Restart to install it.`
                : st.checkedAt
                  ? `Last checked ${new Date(st.checkedAt).toLocaleString()}.`
                  : 'Not checked yet.'

  return (
    <div className="mt-6">
      <Group title="Updates" note={`Releases come from ${UPDATE_REPO} on GitHub. Cloth checks once a day at launch and downloads a new version in the background. Restarting installs it without the setup wizard; otherwise it goes in the next time Cloth quits.`}>
        <Row
          label={`Cloth ${st.current}`}
          hint={
            <>
              <span aria-live="polite">{summary}</span>
              {st.error && <span className="mt-1 block text-danger-hi">{st.error}</span>}
              {st.state === 'downloading' && (
                <span className="mt-2 block h-1 w-full max-w-[320px] overflow-hidden rounded-full bg-line-strong" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Download progress">
                  <span className="block h-full rounded-full bg-info transition-[width]" style={{ width: `${pct}%` }} />
                </span>
              )}
            </>
          }
        >
          {st.supported && (
            <div className="flex gap-2">
              {st.state === 'available' && (
                <Button variant="primary" icon={<DownloadSimple size={13} />} onClick={() => void api.updates.download().then(setSt)}>
                  Download {st.version}
                </Button>
              )}
              {st.state === 'ready' ? (
                <Button variant="primary" icon={<ArrowClockwise size={13} />} onClick={() => void api.updates.install()}>
                  Restart to update
                </Button>
              ) : (
                st.state !== 'downloading' && (
                  <Button loading={st.state === 'checking'} onClick={() => void api.updates.check().then(setSt)}>
                    Check for updates
                  </Button>
                )
              )}
            </div>
          )}
        </Row>
      </Group>
    </div>
  )
}
