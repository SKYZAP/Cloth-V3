import { useState } from 'react'
import clsx from 'clsx'
import { ArrowSquareOut } from '@phosphor-icons/react'
import { create } from 'zustand'
import type { Dependency, DependencyReport } from '@shared/deps'
import { warned } from '@shared/failures'
import type { ContainerRuntime } from '@shared/types'
import { api } from '@/lib/api'
import { useSyncEffect } from '@/lib/hooks'
import { attempt, useApp } from '@/lib/store'
import { Button, Segmented, Spinner } from '@/components/ui'
import { Line, Row, useSettings } from './parts'

const RUNTIMES: { value: ContainerRuntime; label: string }[] = [
  { value: 'auto', label: 'Whichever is running' },
  { value: 'docker', label: 'Docker' },
  { value: 'rancher', label: 'Rancher Desktop' }
]

const useReport = create<{ report: DependencyReport | null }>(() => ({ report: null }))

async function checkAgain(): Promise<void> {
  const report = await attempt(() => api.deps.refresh())
  if (report) useReport.setState({ report })
}

export const needsAttention = (d: Dependency): boolean => d.status === 'warn' || (d.status === 'missing' && !d.optional)

export function useProgramsNeedAttention(): boolean {
  useSyncEffect(() => {
    void api.deps.list().then((report) => useReport.setState({ report }), warned('checking the programs Cloth uses'))
  }, [])
  return useReport((s) => !!s.report?.items.some(needsAttention))
}

function ProgramLine({ program: d }: { program: Dependency }) {
  const tone = d.status === 'ok' ? 'ok' : needsAttention(d) ? 'warn' : 'none'
  const word = d.status === 'ok' ? 'Ready' : d.status === 'warn' ? 'Needs attention' : 'Not installed'
  return (
    <Line name={d.name} hint={d.status === 'ok' ? d.usedFor : (d.detail ?? d.usedFor)}>
      {d.version && <span className="text-caption tabular-nums text-dim">{d.version}</span>}
      <span className={clsx('flex items-center gap-2 text-ui', tone === 'ok' ? 'text-ok' : tone === 'warn' ? 'text-warn' : 'text-muted')}>
        <span aria-hidden="true" className={clsx('h-2 w-2 rounded-full', tone === 'ok' ? 'bg-ok' : tone === 'warn' ? 'bg-warn' : 'bg-line-strong')} />
        {word}
      </span>
      {d.url && d.status !== 'ok' && (
        <Button size="sm" trailingIcon={<ArrowSquareOut size={13} aria-hidden="true" />} aria-label={`${d.status === 'missing' ? 'Get' : 'Help with'} ${d.name}`} onClick={() => void api.app.openExternal(d.url!)}>
          {d.status === 'missing' ? 'Get it' : 'Help'}
        </Button>
      )}
    </Line>
  )
}

export function ProgramsRow() {
  const report = useReport((s) => s.report)
  if (!report)
    return (
      <p role="status" data-setting="programs" className="flex items-center gap-2 py-4 text-ui text-muted">
        <Spinner /> Checking what’s installed
      </p>
    )
  return (
    <div data-setting="programs">
      {report.items.filter((d) => d.source === 'system').map((d) => (
        <ProgramLine key={d.id} program={d} />
      ))}
    </div>
  )
}

export function BundledRow() {
  const report = useReport((s) => s.report)
  return (
    <div data-setting="bundled">
      {report?.items.filter((d) => d.source === 'bundled').map((d) => <ProgramLine key={d.id} program={d} />)}
    </div>
  )
}

export function ContainersRow() {
  const [s] = useSettings()
  const pick = async (containerRuntime: ContainerRuntime) => {
    await useApp.getState().updateSettings({ containerRuntime })
    await checkAgain()
  }
  return (
    <Row id="containers">
      <Segmented label="Container chats run on" value={s.containerRuntime ?? 'auto'} onChange={(v) => void pick(v)} items={RUNTIMES} />
    </Row>
  )
}

export function CheckProgramsRow() {
  const report = useReport((s) => s.report)
  const [busy, setBusy] = useState(false)
  const run = async () => {
    setBusy(true)
    await checkAgain()
    setBusy(false)
  }
  return (
    <Row id="checkPrograms" hint={report && `Last checked at ${new Date(report.checkedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`}>
      <Button size="sm" loading={busy} onClick={() => void run()}>
        Check
      </Button>
    </Row>
  )
}
