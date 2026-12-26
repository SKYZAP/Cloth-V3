import { useState } from 'react'
import { FileText, FlaskConical, Globe, Moon, Power, TriangleAlert } from 'lucide-react'
import clsx from 'clsx'
import type { MissedRun } from '@shared/types'
import { api } from '@/lib/api'
import { isMobile } from '@/lib/platform'
import { openSettings } from '@/lib/settings-place'
import { attempt, useApp } from '@/lib/store'
import { Button } from '@/components/ui'
import { HERE } from '../models/words'
import { FOCUS } from './focus'
import { IDEAS, type Idea } from './ideas'
import { missedWords } from './words'

const place = window.cloth.platform === 'darwin' ? 'menu bar' : 'system tray'

export function RunningCard() {
  const settings = useApp((s) => s.settings)
  if (!settings || isMobile) return null
  const on = settings.keepRunning
  const Icon = on ? Moon : Power
  return (
    <div className={clsx('flex flex-wrap items-center gap-3 rounded-[10px] border bg-panel px-4 py-3.5', on ? 'border-line' : 'border-warn/50')}>
      <Icon size={16} aria-hidden="true" className={clsx('shrink-0', on ? 'text-ok' : 'text-warn')} />
      <div className="min-w-[200px] flex-1">
        <p className="text-ui font-semibold">{on ? 'Cloth keeps running after you close the window' : 'Automations stop when you close the window'}</p>
        <p className="mt-0.5 text-caption text-muted">{on ? `Look for it in the ${place}.${settings.openAtLogin ? ' Starts when you log in.' : ''}` : 'Turn on Keep running to let them work in the background.'}</p>
      </div>
      {!on && (
        <Button className={FOCUS} onClick={() => void attempt(() => useApp.getState().updateSettings({ keepRunning: true }))}>
          Keep running
        </Button>
      )}
      <Button className={FOCUS} aria-label="Change how Cloth runs" onClick={() => openSettings('keepRunning')}>
        {on ? 'Change' : 'Settings'}
      </Button>
    </div>
  )
}

export function MissedCard({ missed, now }: { missed: MissedRun[]; now: number }) {
  const [busy, setBusy] = useState(false)
  if (!missed.length) return null
  const { title, detail } = missedWords(missed, now, HERE)
  const each = async (fn: (id: string) => Promise<unknown>) => {
    setBusy(true)
    for (const m of missed) await attempt(() => fn(m.id))
    setBusy(false)
  }
  return (
    <div role="status" className="flex flex-wrap items-center gap-3 rounded-[10px] border border-warn bg-panel px-4 py-3.5">
      <TriangleAlert size={16} aria-hidden="true" className="shrink-0 text-warn" />
      <div className="min-w-[200px] flex-1">
        <p className="text-ui font-semibold">{title}</p>
        <p className="mt-0.5 text-caption text-muted">{detail}</p>
      </div>
      <Button variant="primary" className={FOCUS} disabled={busy} onClick={() => void each((id) => api.workflows.runMissed(id))}>
        {missed.length > 1 ? 'Run them now' : 'Run it now'}
      </Button>
      <Button className={FOCUS} disabled={busy} onClick={() => void each((id) => api.workflows.skipMissed(id))}>
        Skip
      </Button>
    </div>
  )
}

const IDEA_ICON: Record<Idea['id'], typeof Globe> = { files: FileText, page: Globe, tests: FlaskConical, knowledge: FileText }

export function Examples({ onPick }: { onPick(text: string): void }) {
  return (
    <section aria-label="Start from an example" className="grid gap-2.5 pt-1">
      <h2 className="text-ui font-semibold">Start from an example</h2>
      <div className="grid grid-cols-1 gap-3 @min-[640px]:grid-cols-3">
        {IDEAS.slice(0, 3).map((i) => {
          const Icon = IDEA_ICON[i.id]
          return (
            <button key={i.id} type="button" onClick={() => onPick(i.text)} className={clsx('flex items-center gap-3.5 rounded-[10px] border border-line bg-panel px-4 py-3.5 text-left transition-colors hover:border-line-strong', FOCUS)}>
              <Icon size={16} aria-hidden="true" className="shrink-0 text-muted" />
              <span className="min-w-0">
                <span className="block text-ui font-semibold">{i.title}</span>
                <span className="mt-0.5 block text-caption text-muted">{i.sub}</span>
              </span>
            </button>
          )
        })}
      </div>
    </section>
  )
}
