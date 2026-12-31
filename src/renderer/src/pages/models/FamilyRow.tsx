import { useState } from 'react'
import clsx from 'clsx'
import { CaretDown, CaretRight, Star } from '@phosphor-icons/react'
import { sameRef, useApp } from '@/lib/store'
import { Button, IconButton } from '@/components/ui'
import { Stitch } from './Defaults'
import { ImagePlayground } from './extras'
import { RowProgress, type RowView } from './ModelRow'
import { toggleStar, type Row } from './rows'
import { JOB_SETTING, canDo, costText, jobOf, makerOf, type Family, type Job } from './table'
import { useModelsUi } from './ui'
import { Here } from './words'

const JOBS = Object.keys(JOB_SETTING) as Job[]
const upper = (s: string) => s.replace(/^./, (c) => c.toUpperCase())

export function useDefaultFor(): (row: Row) => Job | null {
  const settings = useApp((s) => s.settings)
  return (row) => JOBS.find((j) => sameRef(settings?.[JOB_SETTING[j]], row.ref)) ?? null
}

export function versionOf(family: Family, picked: string | undefined, isDefault: (r: Row) => boolean): Row {
  return (family.versions.find((v) => v.row.key === picked) ?? family.versions.find((v) => isDefault(v.row)) ?? family.versions[0]).row
}

export function FamilyRow({
  family,
  view,
  open,
  blocked,
  toGet,
  onToggle,
  onCompare,
  onMore
}: {
  family: Family
  view: Pick<RowView, 'state' | 'tone' | 'percent'>
  open: boolean
  blocked: string | null
  toGet: boolean
  onToggle(): void
  onCompare(row: Row): void
  onMore(row: Row): void
}) {
  const picked = useModelsUi((s) => s.versions[family.key])
  const starred = useApp((s) => s.settings?.starredModels)
  const defaultFor = useDefaultFor()
  const row = versionOf(family, picked, (r) => !!defaultFor(r))
  const used = family.versions.map((v) => defaultFor(v.row)).find(Boolean)
  const star = family.versions.some((v) => starred?.includes(v.row.starKey))
  const OpenIcon = open ? CaretDown : CaretRight
  return (
    <article aria-label={family.name} className={clsx('relative border-b', open ? 'border-line bg-panel' : 'border-line/60 [contain-intrinsic-size:auto_41px] [content-visibility:auto]')}>
      <h3>
        <button type="button" aria-expanded={open} onClick={onToggle} className="flex h-10 w-full items-center gap-3 px-5 text-left text-ui text-muted outline-none transition-colors hover:bg-elev focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-crimson-line">
          <span className="flex min-w-0 flex-[3] items-center gap-3">
            <span className={clsx('truncate font-medium', blocked ? 'text-muted' : 'text-fg')} translate="no" title={family.name}>
              {family.name}
            </span>
            {star && <Star size={12} weight="fill" className="shrink-0 text-warn" aria-label="Favourite" />}
            {family.versions.length > 1 && <span className="shrink-0 text-caption">{family.versions.length} versions</span>}
          </span>
          <span className="min-w-0 flex-[2] truncate @max-[680px]:hidden">{canDo(row)}</span>
          <span data-status className={clsx('flex w-[104px] shrink-0 items-center justify-end gap-1.5 tabular-nums @max-[680px]:w-auto @max-[680px]:max-w-[104px]', view.tone === 'bad' && 'text-danger-hi', view.tone === 'ok' && 'text-ok')}>
            {view.tone === 'ok' && <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-ok" />}
            <span className="truncate">{view.state}</span>
          </span>
          <span className="flex w-[136px] shrink-0 items-center justify-end gap-2 text-fg @max-[680px]:w-auto">
            {used && (
              <>
                <Stitch />
                <span className="truncate @max-[680px]:sr-only">{upper(used)}</span>
              </>
            )}
          </span>
          <OpenIcon size={14} aria-hidden="true" className="shrink-0" />
        </button>
      </h3>
      <RowProgress name={family.name} percent={view.percent} />
      {open && <Opened family={family} row={row} blocked={blocked} toGet={toGet} isDefault={defaultFor(row)} onCompare={onCompare} onMore={onMore} />}
    </article>
  )
}

function Opened({ family, row, blocked, toGet, isDefault, onCompare, onMore }: { family: Family; row: Row; blocked: string | null; toGet: boolean; isDefault: Job | null; onCompare(row: Row): void; onMore(row: Row): void }) {
  const updateSettings = useApp((s) => s.updateSettings)
  const starred = useApp((s) => !!s.settings?.starredModels.includes(row.starKey))
  const [playground, setPlayground] = useState(false)
  const job = jobOf(row)
  const here = row.kind === 'runner' || row.kind === 'offer' || !!row.provider?.runnerId
  return (
    <section aria-label={`${family.name} details`} className="grid gap-4 px-5 pb-4 pt-1">
      {family.versions.length > 1 && (
        <div role="group" aria-label="Version" className="flex flex-wrap items-center gap-2 text-ui text-muted">
          <span className="pr-1">Version</span>
          {family.versions.map((v) => (
            <button
              key={v.row.key}
              type="button"
              aria-pressed={v.row === row}
              title={v.row.id}
              onClick={() => useModelsUi.getState().pickVersion(family.key, v.row.key)}
              className={clsx('h-8 rounded-lg border px-3 text-fg outline-none transition-colors focus-visible:ring-2 focus-visible:ring-crimson-line', v.row === row ? 'border-muted bg-elev-2' : 'border-line-strong hover:bg-elev')}
            >
              {v.label}
            </button>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-x-8 gap-y-3">
        <dl className="flex min-w-0 flex-wrap gap-x-8 gap-y-3 text-ui">
          <div className="min-w-0">
            <dt className="text-caption text-muted">{here ? 'Runs on' : 'Made by'}</dt>
            <dd className="truncate text-fg" translate={here ? undefined : 'no'}>
              {here ? Here : makerOf(row)}
            </dd>
          </div>
          <div>
            <dt className="text-caption text-muted">Cost</dt>
            <dd className="tabular-nums text-fg">{costText(row)}</dd>
          </div>
        </dl>
        <span className="flex-1" />
        <div className="flex flex-wrap items-center gap-2">
          {!toGet && (
            <IconButton aria-label={`Favourite ${row.name}`} aria-pressed={starred} title={starred ? 'Remove from favourites' : 'Add to favourites'} onClick={() => toggleStar(row.starKey)}>
              <Star size={15} weight={starred ? 'fill' : 'regular'} className={starred ? 'text-warn' : undefined} />
            </IconButton>
          )}
          {!toGet && <Button onClick={() => onMore(row)}>{here ? 'Load options' : 'More'}</Button>}
          {!toGet && job === 'chats' && !blocked && (
            <>
              <Button onClick={() => onCompare(row)}>Compare answers</Button>
              <Button
                onClick={() => {
                  useModelsUi.getState().setArenaSeed([row.ref])
                  useApp.getState().setPage('evals')
                }}
              >
                Run a test set
              </Button>
            </>
          )}
          {!toGet && job === 'images' && !blocked && <Button onClick={() => setPlayground(true)}>Generate an image</Button>}
          {toGet ? (
            <Button variant="primary" onClick={() => onMore(row)}>
              Choose a version to download
            </Button>
          ) : blocked ? (
            <span className="pl-2 text-ui text-danger-hi">{blocked}</span>
          ) : isDefault ? (
            <span role="status" className="flex items-center gap-2 pl-2 text-ui text-fg">
              <Stitch />
              Default for {isDefault}
            </span>
          ) : (
            <Button variant="primary" onClick={() => void updateSettings({ [JOB_SETTING[job]]: row.ref })}>
              Set as default for {job}
            </Button>
          )}
        </div>
      </div>
      <ImagePlayground model={playground ? row.ref : null} onClose={() => setPlayground(false)} />
    </section>
  )
}
