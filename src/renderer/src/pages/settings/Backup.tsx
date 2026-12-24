import { useState, type ReactNode } from 'react'
import { ClockCounterClockwise, FileArrowUp, LockSimple } from '@phosphor-icons/react'
import { plural } from '@shared/text'
import type { BackupPreview, BackupStatus } from '@shared/types'
import { warned } from '@shared/failures'
import { api, useAsync } from '@/lib/api'
import { bytes } from '@/lib/format'
import { attempt, useApp } from '@/lib/store'
import { Button, Field, Input, Modal, Spinner, confirmAction } from '@/components/ui'
import { Group, Row } from './parts'
import { whenText } from './when'

const MIN_PASSWORD = 8

const leftOutText = (files: string[]) => `${plural(files.length, 'file')} left out, because the name doesn’t work on every computer: ${files.slice(0, 3).map((f) => f.split('/').pop()).join(', ')}${files.length > 3 ? ' and more' : ''}`

export function BackupSection() {
  const { data: status, setData, error, reload } = useAsync(() => api.backup.status(), [])
  const [busy, setBusy] = useState(false)
  const [restoring, setRestoring] = useState(false)
  const [moving, setMoving] = useState(false)

  const backUp = async () => {
    setBusy(true)
    const next = await attempt(() => api.backup.backUp(), 'Backed up')
    setBusy(false)
    if (next) setData(next)
  }

  const undo = async () => {
    if (!status?.previous) return
    if (!(await confirmAction(`Cloth goes back to how it was before the restore on ${whenText(status.previous.at)}, then restarts. Anything done since is replaced.`, { title: 'Go back to before the restore?', confirmLabel: 'Go back and restart' }))) return
    await attempt(() => api.backup.undo())
  }

  return (
    <>
      {status?.failure && (
        <div role="alert" className="mb-3 rounded-lg border border-danger-line bg-danger-soft px-3 py-2 text-caption text-danger-hi">
          The last restore didn’t finish, so nothing was changed. {status.failure}
        </div>
      )}
      {error && (
        <div role="alert" className="mb-3 flex items-center gap-3 rounded-lg border border-danger-line bg-danger-soft px-3 py-2 text-caption text-danger-hi">
          <span className="min-w-0 flex-1">{error}</span>
          <Button size="sm" onClick={() => void reload()}>
            Try again
          </Button>
        </div>
      )}
      {!!status?.last?.leftOut?.length && <p className="mb-3 rounded-lg border border-line bg-panel px-3 py-2 text-caption text-muted">Last backup: {leftOutText(status.last.leftOut)}. Rename and back up again to include them.</p>}
      <Group note={status ? `Backups are saved in ${status.folder}. Downloaded models and your project folders aren’t included.` : undefined}>
        <Row label="Back up Cloth" hint={`Chats, agents, skills, memories and automations. ${status?.last ? `Last backup ${whenText(status.last.at)}, ${bytes(status.last.bytes)}` : 'No backup yet'}`}>
          <div className="flex gap-2">
            <Button onClick={() => setRestoring(true)}>Restore</Button>
            <Button loading={busy} onClick={() => void backUp()}>
              Back up now
            </Button>
          </div>
        </Row>
        <Row label="Move to a new computer" hint="One file, locked with a password. API keys are left out">
          <Button onClick={() => setMoving(true)}>Create file</Button>
        </Row>
        {status?.previous && (
          <Row label="Go back to before the restore" hint={`Cloth kept a copy from ${whenText(status.previous.at)}`}>
            <Button onClick={() => void undo()}>Go back</Button>
          </Row>
        )}
      </Group>
      {restoring && <RestoreDialog last={status?.last ?? null} onClose={() => setRestoring(false)} />}
      {moving && <MoveDialog onClose={() => setMoving(false)} />}
    </>
  )
}

function MoveDialog({ onClose }: { onClose(): void }) {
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
    onClose()
  }

  return (
    <Modal
      open
      onClose={() => !busy && onClose()}
      title="Move to a new computer"
      footer={
        <>
          <Button disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} onClick={() => void create()}>
            Create file
          </Button>
        </>
      }
    >
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault()
          void create()
        }}
      >
        <p className="text-ui text-muted">
          Cloth puts your chats, agents, skills, memories, automations and settings in one file. On the new computer, choose Restore in Settings and pick this file.
        </p>
        <Field label="Password" hint={tried && short ? <span className="text-danger-hi">Use at least {MIN_PASSWORD} characters.</span> : 'Cloth can’t recover it, so keep it somewhere safe.'}>
          <Input type="password" autoComplete="new-password" aria-label="Password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <Field label="Password again" hint={tried && !short && differs ? <span className="text-danger-hi">The two passwords are different.</span> : undefined}>
          <Input type="password" autoComplete="new-password" aria-label="Password again" value={again} onChange={(e) => setAgain(e.target.value)} />
        </Field>
        <p className="text-caption text-dim">API keys and sign-in tokens are left out. You add them again on the new computer. Anything you pasted into a chat goes with it.</p>
        <button type="submit" hidden />
      </form>
    </Modal>
  )
}

function RestoreDialog({ last, onClose }: { last: BackupStatus['last']; onClose(): void }) {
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
  const close = () => {
    if (busy) return
    if (checked) void api.backup.cancel(checked.id).catch(warned('closing the backup'))
    onClose()
  }
  const p = checked?.preview

  return (
    <Modal
      open
      onClose={close}
      title="Restore Cloth"
      footer={
        <>
          <Button disabled={busy} onClick={close}>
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
        </>
      }
    >
      <div className="grid gap-4">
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
              <Input type="password" autoFocus autoComplete="off" aria-label="Password" value={password} onChange={(e) => setPassword(e.target.value)} />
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
      </div>
    </Modal>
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
