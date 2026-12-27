import { useRef, useState, type ReactNode } from 'react'
import { CaretRight, ClockCounterClockwise, FileArrowUp, LockSimple } from '@phosphor-icons/react'
import { plural } from '@shared/text'
import type { BackupPreview } from '@shared/types'
import { warned } from '@shared/failures'
import { api, useAsync } from '@/lib/api'
import { bytes } from '@/lib/format'
import { useSyncEffect } from '@/lib/hooks'
import { closeSettingsView, openSettingsView, useSettingsPlace } from '@/lib/settings-place'
import { attempt, useApp } from '@/lib/store'
import { Button, Field, Spinner, confirmAction } from '@/components/ui'
import { PasswordInput, Problem, Row } from './parts'
import { whenText } from './when'

const MIN_PASSWORD = 8

const leftOutText = (files: string[]) => `${plural(files.length, 'file')} left out, because the name doesn’t work on every computer: ${files.slice(0, 3).map((f) => f.split('/').pop()).join(', ')}${files.length > 3 ? ' and more' : ''}`

export function BackupRow() {
  const { data: status, setData, error, reload } = useAsync(() => api.backup.status(), [])
  const [busy, setBusy] = useState(false)
  const backUp = async () => {
    setBusy(true)
    const next = await attempt(() => api.backup.backUp())
    setBusy(false)
    if (next) setData(next)
  }
  const left = status?.last?.leftOut ?? []
  return (
    <Row
      id="backup"
      hint={status && (status.last ? `Last backup ${whenText(status.last.at)}, in ${status.folder}` : 'Never backed up')}
      below={
        <>
          {status?.failure && <Problem>The last restore didn’t finish, so nothing was changed. {status.failure}</Problem>}
          {error && <Problem>{error}</Problem>}
          {left.length > 0 && <p className="text-caption text-warn">{leftOutText(left)}</p>}
        </>
      }
    >
      {error && (
        <Button size="sm" onClick={() => void reload()}>
          Try again
        </Button>
      )}
      <Button size="sm" loading={busy} onClick={() => void backUp()}>
        Back up now
      </Button>
    </Row>
  )
}

export function RestoreRow() {
  return (
    <Row id="restore">
      <Button size="sm" trailingIcon={<CaretRight size={13} aria-hidden="true" />} onClick={() => openSettingsView('restore')}>
        Restore
      </Button>
    </Row>
  )
}

export function UndoRestoreRow() {
  const { data: status } = useAsync(() => api.backup.status(), [])
  const previous = status?.previous
  if (!previous) return null
  const undo = async () => {
    if (!(await confirmAction(`Cloth goes back to how it was before the restore on ${whenText(previous.at)}, then restarts. Anything done since is replaced.`, { title: 'Go back to before the restore?', confirmLabel: 'Go back and restart' }))) return
    await attempt(() => api.backup.undo())
  }
  return (
    <Row id="undoRestore" hint={`Cloth kept a copy from ${whenText(previous.at)}`}>
      <Button size="sm" onClick={() => void undo()}>
        Go back
      </Button>
    </Row>
  )
}

export function MoveRow() {
  return (
    <Row id="move">
      <Button size="sm" trailingIcon={<CaretRight size={13} aria-hidden="true" />} onClick={() => openSettingsView('move')}>
        Make a file
      </Button>
    </Row>
  )
}

export function MoveView() {
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const short = password.length < MIN_PASSWORD
  const differs = password !== again

  const create = async () => {
    setTried(true)
    if (short || differs || busy) return
    setBusy(true)
    const made = await attempt(() => api.backup.createMoveFile(password))
    setBusy(false)
    if (!made) return
    useApp.getState().toast(made.leftOut.length ? `Saved ${made.path}. ${leftOutText(made.leftOut)}` : `Saved ${made.path}`, 'ok')
    closeSettingsView()
  }

  return (
      <form
        className="grid max-w-md gap-4"
        onSubmit={(e) => {
          e.preventDefault()
          void create()
        }}
      >
        <p className="text-ui text-muted">
          Cloth puts your chats, agents, skills, memories, automations and settings in one file. On the new computer, choose Restore in Settings and pick this file.
        </p>
        <Field label="Password" hint={tried && short ? <span className="text-danger-hi">Use at least {MIN_PASSWORD} characters.</span> : 'Cloth can’t recover it, so keep it somewhere safe.'}>
          <PasswordInput autoComplete="new-password" aria-label="Password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <Field label="Password again" hint={(tried || !!again) && !short && differs ? <span className="text-danger-hi">The two passwords are different.</span> : undefined}>
          <PasswordInput autoComplete="new-password" aria-label="Password again" value={again} onChange={(e) => setAgain(e.target.value)} />
        </Field>
        <p className="text-caption text-dim">API keys and sign-in tokens are left out. You add them again on the new computer. Anything you pasted into a chat goes with it.</p>
        <div className="flex gap-2">
          <Button disabled={busy} onClick={closeSettingsView}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={busy}>
            Create file
          </Button>
        </div>
      </form>
  )
}

const restoreOpen = () => useApp.getState().settingsOpen && useSettingsPlace.getState().view === 'restore'

export function RestoreView() {
  const { data: status } = useAsync(() => api.backup.status(), [])
  const last = status?.last
  const [file, setFile] = useState<{ path: string; locked: boolean } | null>(null)
  const [password, setPassword] = useState('')
  const [checked, setChecked] = useState<{ id: string; preview: BackupPreview } | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const run = async (job: () => Promise<void>) => {
    setBusy(true)
    setProblem(null)
    try {
      await job()
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }
  const check = (path: string, secret?: string) => run(async () => setChecked(await api.backup.check(path, secret)))
  const choose = () =>
    run(async () => {
      const picked = await api.backup.pick()
      if (!picked) return
      setFile(picked)
      setPassword('')
      if (!picked.locked) setChecked(await api.backup.check(picked.path))
    })
  const opened = useRef<string | null>(null)
  opened.current = checked?.id ?? null
  useSyncEffect(
    () => () => {
      if (opened.current && !restoreOpen()) void api.backup.cancel(opened.current).catch(warned('closing the backup'))
    },
    []
  )
  const p = checked?.preview

  return (
      <div className="grid max-w-md gap-4">
        {problem && (
          <div role="alert" className="rounded-lg border border-danger-line bg-danger-soft px-3 py-2 text-caption text-danger-hi">
            {problem} Nothing was changed.
          </div>
        )}
        {p ? (
          <>
            <div>
              <div className="text-body font-semibold">Backup from {whenText(p.createdAt)}</div>
              <div className="mt-0.5 text-caption text-dim">
                Made by Cloth {p.appVersion}, {bytes(p.bytes)}
              </div>
            </div>
            <p className="text-ui text-muted">
              {[plural(p.chats, 'chat'), plural(p.projects, 'project'), plural(p.agents, 'agent'), plural(p.skills, 'skill'), plural(p.memories, 'memory', 'memories'), plural(p.automations, 'automation')].join(', ')}.
            </p>
            <p className="text-ui text-muted">This replaces what’s in Cloth now. Cloth keeps a copy of it first, so you can go back.</p>
            <p className="text-caption text-dim">Only restore a file you made: its automations and agents can run commands. API keys aren’t in it, so you may need to add some again.</p>
          </>
        ) : file?.locked ? (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              if (password && !busy) void check(file.path, password)
            }}
          >
            <Field label="Password" hint="The one you chose when you made this file.">
              <PasswordInput autoFocus autoComplete="off" aria-label="Password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </Field>
            <p className="mt-2 flex items-center gap-1.5 text-caption text-dim">
              <LockSimple size={13} aria-hidden="true" className="shrink-0" />
              <span className="truncate">{file.path}</span>
            </p>
          </form>
        ) : (
          <div className="grid gap-2">
            {last && <Choice icon={<ClockCounterClockwise size={17} />} title="Use the last backup" detail={`${whenText(last.at)}, ${bytes(last.bytes)}`} disabled={busy} onClick={() => void check(last.path)} />}
            <Choice icon={<FileArrowUp size={17} />} title="Choose a file" detail="A backup, or a file made with Move to a new computer" disabled={busy} onClick={() => void choose()} />
            {busy && (
              <p role="status" className="flex items-center gap-2 text-caption text-muted">
                <Spinner size={13} /> Checking the file
              </p>
            )}
          </div>
        )}
        <div className="flex gap-2">
          <Button disabled={busy} onClick={closeSettingsView}>
            Cancel
          </Button>
          {p ? (
            <Button variant="primary" loading={busy} onClick={() => void run(() => api.backup.restore(checked.id))}>
              Restore and restart
            </Button>
          ) : (
            file?.locked && (
              <Button variant="primary" loading={busy} disabled={!password} onClick={() => void check(file.path, password)}>
                Check file
              </Button>
            )
          )}
        </div>
      </div>
  )
}

function Choice({ icon, title, detail, disabled, onClick }: { icon: ReactNode; title: string; detail: string; disabled: boolean; onClick(): void }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="flex items-center gap-3 rounded-lg border border-line px-3.5 py-3 text-left outline-none transition-colors hover:border-line-strong hover:bg-elev focus-visible:ring-2 focus-visible:ring-crimson-line disabled:opacity-50"
    >
      <span className="shrink-0 text-muted" aria-hidden="true">
        {icon}
      </span>
      <span className="min-w-0">
        <span className="block text-ui font-medium text-fg">{title}</span>
        <span className="block text-caption text-dim">{detail}</span>
      </span>
    </button>
  )
}
