import clsx from 'clsx'
import { Eye, Wrench } from 'lucide-react'
import type { AutomationWatch, McpClientConfig, McpClientStatus } from '@shared/types'
import { Input, Select } from '@/components/ui'
import { FOCUS } from './focus'
import { WatchPicker, newWatch } from './Pickers'
import { CADENCES, DAYS, type Cadence, type Schedule } from './schedule'

export function WhenEditor({ schedule, onSchedule, ok, watch, onWatch, folder, configs, status }: { schedule: Schedule; onSchedule(s: Schedule): void; ok: boolean; watch: AutomationWatch | null; onWatch(w: AutomationWatch | null): void; folder: string | null; configs: McpClientConfig[]; status: McpClientStatus[] }) {
  return (
    <div>
      <ScheduleSentence schedule={schedule} onChange={onSchedule} ok={ok} />
      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-ui text-dim">
        <span className="mr-0.5">Also when</span>
        {(
          [
            ['url', Eye, 'a web page changes'],
            ['mcp', Wrench, 'an MCP check changes']
          ] as const
        ).map(([kind, Icon, label]) => {
          const pressed = watch?.kind === kind
          return (
            <button
              key={kind}
              type="button"
              aria-pressed={pressed}
              onClick={() => onWatch(pressed ? null : newWatch(kind, configs, watch ? watch.everyMinutes : 15))}
              className={clsx('inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-ui transition-colors motion-reduce:transition-none', FOCUS, pressed ? 'border-crimson-line bg-elev-2 text-fg' : 'border-line-strong text-muted hover:text-fg')}
            >
              <Icon size={13} aria-hidden="true" />
              {label}
            </button>
          )
        })}
      </div>
      {watch && (
        <div className="mt-2">
          <WatchPicker key={watch.kind} value={watch} onChange={onWatch} folder={folder} configs={configs} status={status} />
        </div>
      )}
    </div>
  )
}

const pickClass = clsx('inline-flex h-8 rounded-lg border border-line-strong bg-elev-2 px-2.5 align-middle text-ui hover:border-crimson-line', FOCUS)

function ScheduleSentence({ schedule, onChange, ok }: { schedule: Schedule; onChange(s: Schedule): void; ok: boolean }) {
  const timed = schedule.cadence === 'daily' || schedule.cadence === 'weekdays' || schedule.cadence === 'weekly'
  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-2 rounded-[12px] border border-line bg-panel px-3.5 py-3 text-body">
        <Select aria-label="How often" value={schedule.cadence} onChange={(e) => onChange({ ...schedule, cadence: e.target.value as Cadence })} className={clsx(pickClass, 'w-auto pr-8')}>
          {CADENCES.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </Select>
        {schedule.cadence === 'weekly' && (
          <>
            <span>on</span>
            <Select aria-label="Day" value={String(schedule.day)} onChange={(e) => onChange({ ...schedule, day: Number(e.target.value) })} className={clsx(pickClass, 'w-auto pr-8')}>
              {DAYS.map((d, i) => (
                <option key={d} value={i}>
                  {d}
                </option>
              ))}
            </Select>
          </>
        )}
        {timed && (
          <>
            <span>at</span>
            <Input type="time" aria-label="Time" value={schedule.time} onChange={(e) => onChange({ ...schedule, time: e.target.value || '09:00' })} className={clsx(pickClass, 'w-[112px] tabular-nums')} />
          </>
        )}
        {schedule.cadence === 'custom' && (
          <Input
            aria-label="Cron schedule"
            aria-invalid={!ok}
            aria-describedby={ok ? 'cron-hint' : 'cron-error'}
            value={schedule.custom}
            onChange={(e) => onChange({ ...schedule, custom: e.target.value })}
            placeholder="0 9 * * 1-5"
            spellCheck={false}
            autoComplete="off"
            className={clsx(pickClass, 'w-48 font-mono', !ok && 'border-danger-line')}
          />
        )}
      </div>
      {schedule.cadence === 'custom' && ok && (
        <p id="cron-hint" className="mt-1.5 text-caption text-dim">
          Five fields: minute hour day month weekday
        </p>
      )}
      {!ok && (
        <p id="cron-error" className="mt-1.5 text-caption text-danger-hi">
          That isn’t a valid cron schedule. Five fields: minute, hour, day of month, month, day of week (like 0 9 * * 1-5).
        </p>
      )}
    </div>
  )
}
