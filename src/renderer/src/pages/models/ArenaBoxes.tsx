import { useMemo, useState, type CSSProperties } from 'react'
import clsx from 'clsx'
import { Cloud, Cpu, Plus, Scales, X } from '@phosphor-icons/react'
import type { ModelRef } from '@shared/types'
import { Badge, Button, CopyButton, IconButton, Input, Modal, Segmented, Spinner } from '@/components/ui'
import { Here } from './words'

export interface ArenaModel {
  key: string
  ref: ModelRef
  label: string
  provider: string
  local?: boolean
}

export interface ArenaResult {
  output: string
  error: string | null
  durationMs: number
  rank?: number
  rationale?: string
}

const SLOT_COLORS = ['var(--color-series-2)', 'var(--color-series-5)', 'var(--color-series-3)', 'var(--color-series-4)']
export const SLOT_LETTERS = ['A', 'B', 'C', 'D']
export const MAX_SLOTS = 4

const ordinal = (n: number) => `${n}${n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th'}`
const where = (m: ArenaModel) => (m.local ? Here : 'Cloud')

function Spot({ model, color, ring, size = 92 }: { model: ArenaModel | null; color: string; ring: number | null; size?: number }) {
  const Icon = model?.local ? Cpu : Cloud
  return (
    <span className="relative grid shrink-0 place-items-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox="0 0 92 92" aria-hidden="true" className="absolute inset-0">
        <circle cx="46" cy="46" r="42" fill="none" stroke="var(--color-elev-2)" strokeWidth="4" />
        {ring !== null && (
          <circle
            className="arena-ring"
            cx="46"
            cy="46"
            r="42"
            fill="none"
            stroke={color}
            strokeWidth="4"
            strokeLinecap="round"
            pathLength={100}
            strokeDasharray={`${ring} 100`}
            transform="rotate(-90 46 46)"
          />
        )}
      </svg>
      <span className="grid h-16 w-16 place-items-center rounded-full bg-elev" style={{ color }}>
        <Icon size={28} weight="duotone" aria-hidden="true" />
      </span>
    </span>
  )
}

export function ArenaBoxes({
  slots,
  results,
  judged,
  loading,
  onChoose,
  onRemove,
  onAdd
}: {
  slots: (ArenaModel | null)[]
  results: Map<string, ArenaResult> | null
  judged: boolean
  loading?: boolean
  onChoose(slot: number): void
  onRemove(slot: number): void
  onAdd(): void
}) {
  const ranked = results ? [...results.values()].filter((r) => r.rank).length : 0
  const canAdd = slots.length < MAX_SLOTS && slots.every(Boolean) && slots.length >= 2
  return (
    <div className="flex flex-wrap items-stretch gap-3">
      {slots.map((m, i) => {
        const color = SLOT_COLORS[i]
        const style: CSSProperties = {
          backgroundImage: `radial-gradient(120% 70% at 50% 0%, color-mix(in srgb, ${color} 13%, transparent), transparent 70%)`
        }
        if (!m)
          return (
            <button
              key={`empty-${i}`}
              type="button"
              disabled={loading}
              onClick={() => onChoose(i)}
              className="flex min-h-[260px] min-w-[200px] flex-1 flex-col items-center justify-center gap-3 rounded-2xl border-[1.5px] border-dashed border-line p-6 text-ui text-muted transition-colors hover:border-line-strong hover:bg-panel hover:text-fg disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line"
            >
              <span className="grid h-16 w-16 place-items-center rounded-full border-[1.5px] border-dashed border-line-strong">
                <Plus size={20} aria-hidden="true" />
              </span>
              <span className="text-body font-semibold text-fg">Choose a model</span>
              <span className="text-caption text-dim">Box {SLOT_LETTERS[i]}</span>
            </button>
          )
        const r = results?.get(m.key)
        const ring = !loading && judged && r?.rank && ranked ? ((ranked - r.rank + 1) / ranked) * 100 : null
        return (
          <article
            key={m.key}
            aria-label={`Box ${SLOT_LETTERS[i]}: ${m.label}`}
            className="relative flex min-h-[260px] min-w-[200px] flex-1 flex-col items-center gap-3 rounded-2xl border border-line bg-panel px-5 pb-5 pt-7 text-center"
            style={style}
          >
            <IconButton aria-label={`Remove ${m.label}`} title="Remove" disabled={loading} onClick={() => onRemove(i)} className="absolute right-2.5 top-2.5">
              <X size={14} />
            </IconButton>
            <Spot model={m} color={color} ring={ring} />
            <span className="text-ui text-muted">
              {m.provider}, {where(m)}
            </span>
            <span className={clsx('break-all font-bold leading-tight tracking-tight', m.label.length > 18 ? 'text-title' : 'text-figure')} translate="no">
              {m.label}
            </span>
            {loading ? (
              <div role="status" className="flex items-center gap-2 py-6 text-ui text-muted">
                <Spinner size={15} /> Waiting for answer…
              </div>
            ) : (
              <>
                {r && (
                  <div className="flex flex-wrap items-center justify-center gap-2 text-caption text-muted">
                    {r.rank && judged && <span className="font-semibold text-fg">{ordinal(r.rank)} of {ranked}</span>}
                    <span className="font-mono tabular-nums">{(r.durationMs / 1000).toFixed(2)} s</span>
                    {r.rank === 1 && judged && <Badge pill tone="ok">Judge's pick</Badge>}
                  </div>
                )}
                {r && (
                  <div className="flex w-full flex-col gap-2 text-left">
                    {r.error ? (
                      <p className="m-0 rounded-card border border-danger-line bg-danger-soft p-3 text-caption text-danger-hi">{r.error}</p>
                    ) : (
                      <div className="grid gap-1.5">
                        <pre className="selectable m-0 max-h-[300px] overflow-auto whitespace-pre-wrap break-words rounded-card border border-line bg-card p-3 font-mono text-caption text-muted">{r.output}</pre>
                        <div className="flex justify-end">
                          <CopyButton text={r.output} />
                        </div>
                      </div>
                    )}
                    {r.rationale && <p className="m-0 text-caption text-muted">{r.rationale}</p>}
                  </div>
                )}
              </>
            )}
            <Button size="sm" variant="outline" disabled={loading} className="mt-auto rounded-full" onClick={() => onChoose(i)}>
              Change model
            </Button>
          </article>
        )
      })}
      {canAdd && (
        <button
          type="button"
          disabled={loading}
          onClick={onAdd}
          className="flex min-h-[260px] w-[132px] shrink-0 flex-col items-center justify-center gap-2 rounded-2xl border-[1.5px] border-dashed border-line text-caption text-muted transition-colors hover:border-line-strong hover:text-fg disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line"
        >
          <Plus size={16} aria-hidden="true" />
          Add a model
        </button>
      )}
    </div>
  )
}

export function JudgeButton({ judge, disabled, onClick }: { judge: ArenaModel | null; disabled?: boolean; onClick(): void }) {
  return (
    <Button variant="outline" disabled={disabled} onClick={onClick} className={clsx(!judge && 'border-dashed')} title="A model that ranks the answers without seeing which model wrote them">
      <Scales size={14} aria-hidden="true" />
      Judge: <span className="font-medium text-fg">{judge ? judge.label : 'none'}</span>
    </Button>
  )
}

type Where = 'all' | 'cloud' | 'local'

export function ModelPickerDialog({
  open,
  title,
  models,
  current,
  taken,
  onPick,
  onClose,
  onNone
}: {
  open: boolean
  title: string
  models: ArenaModel[]
  current: string | null
  taken: Map<string, string>
  onPick(key: string): void
  onClose(): void
  onNone?: () => void
}) {
  const [query, setQuery] = useState('')
  const [whereTo, setWhere] = useState<Where>('all')
  const groups = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = models.filter(
      (m) =>
        (whereTo === 'all' || (whereTo === 'local') === !!m.local) &&
        (!q || m.label.toLowerCase().includes(q) || m.ref.modelId.toLowerCase().includes(q) || m.provider.toLowerCase().includes(q))
    )
    const by = new Map<string, ArenaModel[]>()
    for (const m of list) by.set(m.provider, [...(by.get(m.provider) ?? []), m])
    return [...by.entries()]
  }, [models, query, whereTo])

  const close = () => {
    setQuery('')
    setWhere('all')
    onClose()
  }

  return (
    <Modal
      open={open}
      onClose={close}
      title={title}
      width={560}
      footer={
        onNone ? (
          <div className="flex w-full items-center justify-between gap-3">
            <span className="text-caption text-dim">The judge ranks the answers without seeing which model wrote them.</span>
            <Button size="sm" variant="outline" onClick={onNone}>
              No judge
            </Button>
          </div>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[200px] flex-1">
            <Input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && query) {
                  e.preventDefault()
                  e.stopPropagation()
                  setQuery('')
                }
              }}
              placeholder={`Search ${models.length} models`}
              aria-label="Search models"
              className={query ? 'w-full pr-8' : 'w-full'}
            />
            {query && (
              <IconButton aria-label="Clear search" title="Clear search" className="absolute right-0.5 top-1/2 -translate-y-1/2" onClick={() => setQuery('')}>
                <X size={13} aria-hidden="true" />
              </IconButton>
            )}
          </div>
          <Segmented<Where>
            value={whereTo}
            onChange={setWhere}
            items={[
              { value: 'all', label: 'All' },
              { value: 'cloud', label: 'Cloud' },
              { value: 'local', label: Here }
            ]}
          />
        </div>
        <div className="-mx-2 max-h-[min(440px,55vh)] overflow-y-auto">
          {groups.map(([provider, list]) => (
            <div key={provider} className="mb-1">
              <div className="px-2 pb-1 pt-2 text-caption font-semibold text-dim">
                {provider} <span className="font-normal">{list.length}</span>
              </div>
              {list.map((m) => {
                const inBox = taken.get(m.key)
                const on = m.key === current
                return (
                  <button
                    key={m.key}
                    type="button"
                    disabled={!!inBox}
                    onClick={() => {
                      setQuery('')
                      onPick(m.key)
                    }}
                    className={clsx(
                      'flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line disabled:cursor-not-allowed disabled:opacity-45',
                      on ? 'bg-elev-2' : 'hover:bg-elev'
                    )}
                  >
                    {m.local ? <Cpu size={16} className="shrink-0 text-dim" aria-hidden="true" /> : <Cloud size={16} className="shrink-0 text-dim" aria-hidden="true" />}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-ui font-medium text-fg" translate="no">
                        {m.label}
                      </span>
                      <span className="block text-caption text-dim">{where(m)}</span>
                    </span>
                    <span className="shrink-0 text-caption text-dim">{on ? 'Chosen' : inBox ? `In box ${inBox}` : ''}</span>
                  </button>
                )
              })}
            </div>
          ))}
          {groups.length === 0 && (
            <p className="m-0 px-2 py-8 text-center text-ui text-dim">
              {models.length ? (query.trim() ? `No model matches “${query.trim()}”. Try a shorter name.` : 'No matching models in this view.') : 'No models yet. Download one in Local, or add a provider.'}
            </p>
          )}
        </div>
      </div>
    </Modal>
  )
}
