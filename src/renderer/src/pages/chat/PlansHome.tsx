import { useRef } from 'react'
import clsx from 'clsx'
import { CaretDown, CaretRight, ListChecks, MagnifyingGlass } from '@phosphor-icons/react'
import type { ChatSession, UiMessage } from '@shared/types'
import { Empty, Input } from '@/components/ui'
import { useSyncEffect } from '@/lib/hooks'
import { groupItems, refKey, type ItemRef, type PlanItem } from '@/lib/planItems'
import { Finished, Group, ITEM_ICON, ProgressBar, ROW, Ring, Rows, StatusIcon, TAP } from './PlanParts'
import { useBuildWork, useChangeWork, type PlanWork } from './usePlanWork'

const day = (at: number) => new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: new Date(at).getFullYear() === new Date().getFullYear() ? undefined : 'numeric' })

function RowEnd({ item }: { item: PlanItem }) {
  if (item.finished) return <Finished />
  if (item.total > 0) return <Ring done={item.done} total={item.total} />
  return item.at ? <span className="shrink-0 text-ui tabular-nums text-dim">{day(item.at)}</span> : null
}

interface CardProps {
  item: ItemRef
  running: boolean
  onOpen(ref: ItemRef): void
}

const CARD = 'flex w-full shrink-0 flex-col gap-3 rounded-xl border border-line bg-card px-4 pb-3.5 pt-4 text-left outline-none transition-colors hover:border-line-strong hover:bg-elev-2 focus-visible:ring-2 focus-visible:ring-crimson-line'

function CardHead({ item, name, end }: { item: ItemRef; name: string; end?: React.ReactNode }) {
  const Icon = ITEM_ICON[item.kind]
  return (
    <span className="flex w-full items-center gap-2.5">
      <Icon size={19} className="shrink-0 text-muted" aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate text-section font-semibold" title={name}>
        {name}
      </span>
      {end}
    </span>
  )
}

function WorkCard({ item, work, running, onOpen }: CardProps & { work: PlanWork }) {
  const { done, total } = work.progress
  return (
    <button type="button" data-item={refKey(item)} onClick={() => onOpen(item)} className={CARD}>
      <CardHead item={item} name={work.name} end={work.finished ? <Finished /> : total > 0 && <span className="shrink-0 text-body tabular-nums text-muted">{`${done} of ${total}`}</span>} />
      {total > 0 && (
        <span className="block w-full">
          <ProgressBar {...work.progress} />
        </span>
      )}
      {work.current && (
        <span className="flex w-full items-center gap-2.5 text-body">
          <StatusIcon status="doing" running={running} />
          <span className="min-w-0 flex-1 truncate">{work.current}</span>
          <CaretRight size={13} className="shrink-0 text-dim" aria-hidden="true" />
        </span>
      )}
    </button>
  )
}

type LiveProps = CardProps & { session: ChatSession; messages: UiMessage[]; visible: boolean }
const BuildCard = ({ session, messages, visible, ...rest }: LiveProps) => <WorkCard {...rest} work={useBuildWork(session, messages, rest.item, visible)} />
const ChangeCard = ({ session, messages, visible, ...rest }: LiveProps) => <WorkCard {...rest} work={useChangeWork(session, messages, rest.item, visible)} />

export interface HomeState {
  query: string
  open: ReadonlySet<string>
}

export function PlansHome({
  session,
  messages,
  visible,
  running,
  here,
  groups,
  loading,
  error,
  state,
  onState,
  back,
  onOpen
}: {
  session: ChatSession
  messages: UiMessage[]
  visible: boolean
  running: boolean
  here: ItemRef | null
  groups: { name: string; items: PlanItem[] }[]
  loading: boolean
  error: string | null
  state: HomeState
  onState(s: HomeState): void
  back: string | null
  onOpen(ref: ItemRef): void
}) {
  const root = useRef<HTMLDivElement>(null)
  useSyncEffect(() => {
    if (back) root.current?.querySelector<HTMLElement>(`[data-item="${CSS.escape(back)}"]`)?.focus()
  }, [])
  const own = here?.kind === 'plan' ? groups.flatMap((g) => g.items).find((i) => refKey(i) === refKey(here)) : undefined
  const mine = (i: PlanItem) => !!here && (refKey(i) === refKey(here) || (here.id === '' && here.kind === i.kind && i.id === (i.kind === 'build' ? session.workflow?.slug : session.openspec?.change)))
  const others = groups.map((g) => ({ ...g, items: g.items.filter((i) => !mine(i)) }))
  const any = others.some((g) => g.items.length)
  const shown = groupItems(others, state.query, state.open)
  if (!here && !any && !loading && !error)
    return (
      <Empty icon={<ListChecks size={20} />} title="No plans yet">
        Pick Plan or Build in the message box to make one.
      </Empty>
    )
  const live = { running, onOpen, session, messages, visible }
  return (
    <div ref={root} className="flex h-full flex-col gap-5 overflow-y-auto p-3.5 pb-6">
      {here?.kind === 'build' && <BuildCard item={here} {...live} />}
      {here?.kind === 'change' && <ChangeCard item={here} {...live} />}
      {own && (
        <button type="button" data-item={refKey(own)} onClick={() => onOpen(own)} className={CARD}>
          <CardHead item={own} name={own.name} end={<RowEnd item={own} />} />
        </button>
      )}
      {any && (
        <label className="relative block shrink-0">
          <MagnifyingGlass size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-dim" aria-hidden="true" />
          <Input type="search" className="h-9 w-full pl-9" aria-label="Find a plan" placeholder="Find a plan" value={state.query} onChange={(e) => onState({ ...state, query: e.target.value })} spellCheck={false} autoComplete="off" />
        </label>
      )}
      {shown.map((g) => (
        <Group key={g.name} title={g.name}>
          <Rows>
            {g.items.map((i) => {
              const Icon = ITEM_ICON[i.kind]
              return (
                <li key={refKey(i)}>
                  <button type="button" data-item={refKey(i)} onClick={() => onOpen(i)} className={clsx(ROW, TAP)}>
                    <Icon size={17} className="shrink-0 text-muted" aria-hidden="true" />
                    <span className="min-w-0 flex-1 truncate" title={i.name}>
                      {i.name}
                    </span>
                    <RowEnd item={i} />
                  </button>
                </li>
              )
            })}
            {g.more > 0 && (
              <li>
                <button type="button" onClick={() => onState({ ...state, open: new Set([...state.open, g.name]) })} className={clsx(ROW, TAP, 'font-medium text-muted')}>
                  <CaretDown size={14} className="mx-px shrink-0" aria-hidden="true" />
                  Show {g.more} more
                </button>
              </li>
            )}
          </Rows>
        </Group>
      ))}
      {any && !shown.length && <p className="px-1 text-body text-muted">No plan has that name.</p>}
      {error && (
        <p role="alert" className="rounded-xl border border-danger-line bg-danger-soft px-3.5 py-2.5 text-ui text-danger-hi">
          {error}
        </p>
      )}
    </div>
  )
}
