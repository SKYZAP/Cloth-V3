import type { MissedRuns, Settings, TextSize, Theme } from '@shared/types'
import { api, useAsync } from '@/lib/api'
import { isMobile } from '@/lib/platform'
import { useApp } from '@/lib/store'
import { Segmented, Switch } from '@/components/ui'
import { HERE } from '../models/words'
import { Group, Row } from './parts'

const mac = window.cloth.platform === 'darwin'
const MATCH = mac ? 'Match Mac' : 'Match system'

const THEMES: { value: Theme; label: string }[] = [
  { value: 'system', label: MATCH },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' }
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

export function LookSection({ settings }: { settings: Settings }) {
  const update = useApp((s) => s.updateSettings)
  return (
    <Group>
      <Row label="Theme" track="theme" hint={`${MATCH} follows light and dark mode`}>
        <Segmented value={settings.theme} onChange={(theme) => void update({ theme })} items={THEMES} />
      </Row>
      {!isMobile && (
        <Row label="Text size" track="textSize" hint={mac ? 'Changes the whole app. ⌘+ and ⌘− work too' : 'Changes the whole app. Ctrl + and Ctrl − work too'}>
          <Segmented value={settings.textSize} onChange={(textSize) => void update({ textSize })} items={SIZES} />
        </Row>
      )}
    </Group>
  )
}

export function RunningSection({ settings }: { settings: Settings }) {
  const update = useApp((s) => s.updateSettings)
  const { data: info } = useAsync(() => api.app.info(), [])
  return (
    <Group>
      <Row label="Keep running when I close the window" track="keepRunning" hint="Needed for automations and your phone. When this is off, closing the window quits Cloth.">
        <Switch checked={settings.keepRunning} onChange={(keepRunning) => void update({ keepRunning })} />
      </Row>
      {info?.canOpenAtLogin && (
        <Row label="Open Cloth when I log in" track="openAtLogin" hint={mac ? 'Starts quietly in the menu bar' : 'Starts quietly in the tray'}>
          <Switch checked={settings.openAtLogin} onChange={(openAtLogin) => void update({ openAtLogin })} />
        </Row>
      )}
      <Row label="Catch up on missed automations" track="missedRuns" hint={`If ${HERE} was asleep or Cloth was closed`}>
        <Segmented value={settings.missedRuns} onChange={(missedRuns) => void update({ missedRuns })} items={MISSED} />
      </Row>
    </Group>
  )
}
