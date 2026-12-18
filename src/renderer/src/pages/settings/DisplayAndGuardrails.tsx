import { useState } from 'react'
import clsx from 'clsx'
import type { Settings } from '@shared/types'
import { DENSITIES, useHarness } from '@/lib/harness'
import { useSyncEffect } from '@/lib/hooks'
import { Input } from '@/components/ui'
import { Group, Row } from '../Settings'

export function OutputDensityRow() {
  const density = useHarness((s) => s.density)
  const setDensity = useHarness((s) => s.setDensity)
  return (
    <Row label="Output density" hint="Controls how much tool call detail renders inline in chat turns (Ctrl+O).">
      <div className="inline-flex rounded-lg border border-line bg-bg p-0.5" role="group" aria-label="Output density">
        {DENSITIES.map((d) => {
          const active = density === d
          return (
            <button
              key={d}
              type="button"
              aria-pressed={active}
              onClick={() => setDensity(d)}
              className={clsx(
                'rounded-md px-2.5 py-1 text-caption font-medium capitalize transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line',
                active ? 'bg-elev-2 text-fg shadow-[inset_0_1px_0_rgb(255_255_255/0.06)]' : 'text-muted hover:text-fg'
              )}
            >
              {d}
            </button>
          )
        })}
      </div>
    </Row>
  )
}

export function HighlightMatch({ text, query }: { text: string; query: string }) {
  if (!query) return <>{text}</>
  const idx = text.toLowerCase().indexOf(query)
  if (idx < 0) return <>{text}</>
  return (
    <>
      {text.slice(0, idx)}
      <mark className="rounded bg-crimson-soft px-0.5 text-fg">{text.slice(idx, idx + query.length)}</mark>
      {text.slice(idx + query.length)}
    </>
  )
}

export function SpendGuardrailsGroup({ settings, onUpdate }: { settings: Settings; onUpdate(patch: Partial<Settings>): Promise<void> }) {
  const g = settings.spendGuardrails ?? { dailyLimitUsd: null, runLimitUsd: null }
  const [daily, setDaily] = useState(g.dailyLimitUsd != null ? String(g.dailyLimitUsd) : '')
  const [perRun, setPerRun] = useState(g.runLimitUsd != null ? String(g.runLimitUsd) : '')
  useSyncEffect(() => {
    setDaily(g.dailyLimitUsd != null ? String(g.dailyLimitUsd) : '')
    setPerRun(g.runLimitUsd != null ? String(g.runLimitUsd) : '')
  }, [g.dailyLimitUsd, g.runLimitUsd])

  const parse = (raw: string): number | null => {
    const trimmed = raw.trim()
    if (!trimmed) return null
    const n = Number(trimmed)
    return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null
  }
  const commit = (field: 'dailyLimitUsd' | 'runLimitUsd', raw: string) => {
    const val = parse(raw)
    if (field === 'dailyLimitUsd') setDaily(val != null ? String(val) : '')
    else setPerRun(val != null ? String(val) : '')
    if (g[field] !== val) void onUpdate({ spendGuardrails: { ...g, [field]: val } })
  }

  return (
    <Group title="Spend guardrails">
      <Row label="Daily spend warning" hint="Notify once per day when total API spend crosses this USD threshold. Leave blank for no limit.">
        <div className="flex items-center gap-1.5">
          <span className="font-mono text-caption text-dim">$</span>
          <Input
            type="number"
            min={0}
            step={0.5}
            placeholder="Off"
            aria-label="Daily spend warning in USD"
            className="w-28"
            value={daily}
            onChange={(e) => setDaily(e.target.value)}
            onBlur={() => commit('dailyLimitUsd', daily)}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          />
        </div>
      </Row>
      <Row label="Pause autonomous runs at" hint="Pauses Spec → Ship auto-continue and notifies you when a single chat crosses this USD limit.">
        <div className="flex items-center gap-1.5">
          <span className="font-mono text-caption text-dim">$</span>
          <Input
            type="number"
            min={0}
            step={0.25}
            placeholder="Off"
            aria-label="Per-run spend pause in USD"
            className="w-28"
            value={perRun}
            onChange={(e) => setPerRun(e.target.value)}
            onBlur={() => commit('runLimitUsd', perRun)}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          />
        </div>
      </Row>
    </Group>
  )
}
