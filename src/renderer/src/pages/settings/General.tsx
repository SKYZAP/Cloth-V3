import type { MissedRuns, TextSize, Theme } from '@shared/types'
import { api, useAsync } from '@/lib/api'
import { Segmented, Switch } from '@/components/ui'
import { Row, useSettings } from './parts'

const THEMES: { value: Theme; label: string }[] = [
  { value: 'dark', label: 'Dark' },
  { value: 'light', label: 'Light' },
  { value: 'system', label: 'System' }
]

const SIZES: { value: TextSize; label: string }[] = [
  { value: 'small', label: 'Small' },
  { value: 'normal', label: 'Normal' },
  { value: 'large', label: 'Large' },
  { value: 'largest', label: 'Largest' }
]

const MISSED: { value: MissedRuns; label: string }[] = [
  { value: 'ask', label: 'Ask me' },
  { value: 'once', label: 'Run once' },
  { value: 'skip', label: 'Skip' }
]

export function ThemeRow() {
  const [s, update] = useSettings()
  return (
    <Row id="theme">
      <Segmented label="Theme" value={s.theme} onChange={(theme) => update({ theme })} items={THEMES} />
    </Row>
  )
}

export function TextSizeRow() {
  const [s, update] = useSettings()
  return (
    <Row id="textSize">
      <Segmented label="Text size" value={s.textSize} onChange={(textSize) => update({ textSize })} items={SIZES} />
    </Row>
  )
}

export function KeepRunningRow() {
  const [s, update] = useSettings()
  return (
    <Row id="keepRunning">
      <Switch checked={s.keepRunning} onChange={(keepRunning) => update({ keepRunning })} />
    </Row>
  )
}

export function OpenAtLoginRow() {
  const [s, update] = useSettings()
  const { data: info } = useAsync(() => api.app.info(), [], 'app:info')
  if (!info?.canOpenAtLogin) return null
  return (
    <Row id="openAtLogin">
      <Switch checked={s.openAtLogin} onChange={(openAtLogin) => update({ openAtLogin })} />
    </Row>
  )
}

export function MissedRunsRow() {
  const [s, update] = useSettings()
  return (
    <Row id="missedRuns">
      <Segmented label="Catch up on missed automations" value={s.missedRuns} onChange={(missedRuns) => update({ missedRuns })} items={MISSED} />
    </Row>
  )
}
