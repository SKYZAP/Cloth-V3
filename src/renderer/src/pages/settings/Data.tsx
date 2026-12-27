import { useState } from 'react'
import { FolderOpen } from '@phosphor-icons/react'
import type { AppInfo } from '@shared/types'
import { api, useAsync, useEvent } from '@/lib/api'
import { isMobile } from '@/lib/platform'
import type { SettingsRowId } from '@/lib/settings-rows'
import { useApp } from '@/lib/store'
import { Button, chooseAction } from '@/components/ui'
import { Problem, Row } from './parts'

export function UpdatesRow() {
  const { data: st, setData } = useAsync(() => api.updates.status(), [])
  useEvent('updates', setData)
  if (!st) return <Row id="updates" />
  const pct = st.progress?.total ? Math.round((st.progress.transferred / st.progress.total) * 100) : 0
  const size = st.size ? `, ${Math.round(st.size / 1_048_576)} MB` : ''
  const words = !st.supported
    ? `Cloth ${st.current}. This copy can’t update itself`
    : st.state === 'checking'
      ? 'Checking'
      : st.state === 'none'
        ? `Cloth ${st.current} is the newest version`
        : st.state === 'available'
          ? `Cloth ${st.version} is available${size}`
          : st.state === 'downloading'
            ? `Downloading Cloth ${st.version}, ${pct}%`
            : st.state === 'ready'
              ? `Cloth ${st.version} is ready`
              : `Cloth ${st.current}`
  return (
    <Row id="updates" hint={<span aria-live="polite">{words}</span>} below={st.error && <Problem>{st.error}</Problem>}>
      {st.supported && st.state === 'available' && (
        <Button size="sm" variant="primary" onClick={() => void api.updates.download().then(setData)}>
          Download
        </Button>
      )}
      {st.supported && st.state === 'ready' && (
        <Button size="sm" variant="primary" onClick={() => void api.updates.install()}>
          Restart to update
        </Button>
      )}
      {st.supported && !['available', 'ready', 'downloading'].includes(st.state) && (
        <Button size="sm" loading={st.state === 'checking'} onClick={() => void api.updates.check().then(setData)}>
          Check now
        </Button>
      )}
    </Row>
  )
}

function useInfo(): AppInfo | undefined {
  const { data, reload } = useAsync(() => api.app.info(), [], 'app:info')
  useEvent('settings', () => void reload())
  return data
}

function FolderRow({ id, path, children }: { id: SettingsRowId; path?: string; children?: React.ReactNode }) {
  return (
    <Row id={id} below={children}>
      {isMobile ? (
        <span className="selectable break-all text-caption text-muted">{path}</span>
      ) : (
        <Button size="sm" icon={<FolderOpen size={13} aria-hidden="true" />} disabled={!path} title={path} onClick={() => path && void api.app.openPath(path)}>
          Open folder
        </Button>
      )}
    </Row>
  )
}

export function ConfigDirRow() {
  const info = useInfo()
  return (
    <FolderRow id="configDir" path={info?.configDir}>
      {info?.configProblems.map((p) => <Problem key={p.file}>{p.message}</Problem>)}
    </FolderRow>
  )
}

export const DataDirRow = () => <FolderRow id="dataDir" path={useInfo()?.dataDir} />

export const SkillsDirRow = () => <FolderRow id="skillsDir" path={useInfo()?.skillsDir} />

export function SetupRow() {
  return (
    <Row id="setup">
      <Button size="sm" onClick={() => useApp.getState().openOnboarding('welcome')}>
        Run it again
      </Button>
    </Row>
  )
}

export function ImportAppsRow() {
  return (
    <Row id="importApps">
      <Button size="sm" onClick={() => useApp.getState().openOnboarding('import')}>
        Import
      </Button>
    </Row>
  )
}

export function VersionRow() {
  const info = useInfo()
  return (
    <Row id="version" hint={info && `Electron ${info.electron}, Node ${info.node}, ${info.platform}`}>
      <span className="selectable text-ui tabular-nums">{info && `Cloth ${info.version}`}</span>
    </Row>
  )
}

export function ResetRow() {
  const [busy, setBusy] = useState(false)
  const reset = async () => {
    const choice = await chooseAction(
      'This deletes all your chats, projects, boards, knowledge, skills, agents, automations, providers and API keys, and every setting, then restarts Cloth as if it were just installed. Your own folders and repositories are left alone. This can’t be undone.',
      { title: 'Reset Cloth?', danger: true, confirmLabel: 'Delete everything', alternative: 'Keep downloaded models', cancelLabel: 'Cancel' }
    )
    if (choice === 'cancel') return
    setBusy(true)
    try {
      await api.app.reset({ keepModels: choice === 'alternative' })
    } catch (err) {
      setBusy(false)
      useApp.getState().toast(`Couldn’t reset Cloth: ${err instanceof Error ? err.message : String(err)}`, 'error')
    }
  }
  return (
    <Row id="reset">
      <Button size="sm" variant="danger" loading={busy} onClick={() => void reset()}>
        Reset…
      </Button>
    </Row>
  )
}
