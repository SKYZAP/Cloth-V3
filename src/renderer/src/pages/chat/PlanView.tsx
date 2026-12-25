import { useRef, useState, type ReactNode } from 'react'
import clsx from 'clsx'
import { ArrowLeft, FolderOpen } from '@phosphor-icons/react'
import type { ChatSession, PlanFileChange, UiMessage } from '@shared/types'
import { api, useAsync } from '@/lib/api'
import { useFocusOnOpen } from '@/lib/hooks'
import { attempt } from '@/lib/store'
import { isMobile } from '@/lib/platform'
import { loadSpec, type PlanPage } from '@/lib/planFiles'
import { HERE, humanName, readPlanDoc, splitTitle, type ItemRef } from '@/lib/planItems'
import { Caret, DOC_ICON, Finished, Fold, Group, ProgressBar, Prose, ROW, Rows, TAP, WorkItem } from './PlanParts'
import { useBuildWork, useChangeWork, type PlanWork } from './usePlanWork'
import { MockupPreview } from './Workflow'

interface Place {
  item: ItemRef
  page: string | null
  focus: boolean
}

function Frame({ back, onBack, onReveal, focus, title, end, children }: { back: string; onBack(): void; onReveal?: () => void; focus: boolean; title: string; end?: ReactNode; children: ReactNode }) {
  const button = useRef<HTMLButtonElement>(null)
  useFocusOnOpen(focus, button)
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-1 px-2 pt-2.5">
        <button ref={button} type="button" onClick={onBack} className="flex h-8 min-w-0 items-center gap-2 rounded-lg pl-2 pr-2.5 text-ui text-muted outline-none transition-colors hover:bg-tint/[0.06] hover:text-fg focus-visible:ring-2 focus-visible:ring-crimson-line">
          <ArrowLeft size={15} className="shrink-0" aria-hidden="true" />
          <span className="truncate">{back}</span>
        </button>
        <span className="flex-1" />
        {onReveal && !isMobile && (
          <button type="button" onClick={onReveal} aria-label="Show in folder" title="Show in folder" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-dim outline-none transition-colors hover:bg-tint/[0.06] hover:text-fg focus-visible:ring-2 focus-visible:ring-crimson-line">
            <FolderOpen size={16} />
          </button>
        )}
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-3.5 pb-7 pt-2.5">
        <div className="flex items-start gap-3 px-1">
          <h2 className="selectable min-w-0 flex-1 text-balance break-words text-title font-semibold leading-tight tracking-tight">{title}</h2>
          {end && <span className="flex h-[25px] shrink-0 items-center">{end}</span>}
        </div>
        {children}
      </div>
    </div>
  )
}

const MARK: Record<PlanFileChange['change'], { sign: string; cls: string; word: string }> = {
  add: { sign: '+', cls: 'text-ok', word: 'New file' },
  change: { sign: '~', cls: 'text-warn', word: 'Changed file' },
  remove: { sign: '−', cls: 'text-danger-hi', word: 'Deleted file' }
}

function PlanBody({ text }: { text: string }) {
  const plan = readPlanDoc(text)
  return (
    <>
      {plan.goal && <Prose text={plan.goal} className="px-1" />}
      {plan.steps.length > 0 && (
        <Group title="Steps">
          <Rows ordered>
            {plan.steps.map((s, i) => (
              <li key={i} className={clsx(ROW, 'items-start')}>
                <span aria-hidden="true" className="flex h-[21px] w-[21px] shrink-0 items-center justify-center rounded-full border border-line-strong text-caption font-medium leading-none tabular-nums text-muted">
                  {i + 1}
                </span>
                <Prose text={s} className="min-w-0 flex-1 [&_.prose-cloth]:!leading-snug" />
              </li>
            ))}
          </Rows>
        </Group>
      )}
      {plan.files.length > 0 && (
        <Group title="Files">
          <Rows>
            {plan.files.map((f) => (
              <li key={f.path} className={ROW}>
                <span role="img" aria-label={MARK[f.change].word} title={MARK[f.change].word} className={clsx('w-[17px] shrink-0 text-center font-mono text-section leading-none', MARK[f.change].cls)}>
                  {MARK[f.change].sign}
                </span>
                <span className="selectable min-w-0 flex-1 break-all font-mono text-ui">{f.path}</span>
              </li>
            ))}
          </Rows>
        </Group>
      )}
      {plan.rest && <Prose text={plan.rest} className="px-1 [&_h2]:!mb-2 [&_h2]:!mt-4 [&_h2]:!text-ui [&_h2]:text-muted [&_h2:first-child]:!mt-0" />}
    </>
  )
}

function PageBody({ page, sessionId }: { page: PlanPage; sessionId: string }) {
  const [open, setOpen] = useState<ReadonlySet<number>>(() => new Set(page.folds?.length === 1 ? [0] : []))
  if (page.mockup) return <MockupPreview sessionId={sessionId} doc={page.mockup} className="min-h-[420px] flex-1" />
  if (page.terms)
    return (
      <dl className="overflow-hidden rounded-xl border border-line bg-card">
        {page.terms.map((t, i) => (
          <div key={i} className="flex gap-4 px-3.5 py-2.5 text-body leading-snug [&+&]:border-t [&+&]:border-line">
            <dt className="w-32 shrink-0 break-words font-medium">{t.term}</dt>
            <dd className="selectable min-w-0 flex-1 text-pretty text-muted">{t.meaning}</dd>
          </div>
        ))}
      </dl>
    )
  if (page.folds)
    return (
      <Rows>
        {page.folds.map((f, i) => (
          <Fold key={i} open={open.has(i)} onFlip={() => setOpen(open.has(i) ? new Set([...open].filter((x) => x !== i)) : new Set([...open, i]))} head={<span className="min-w-0 flex-1 text-pretty break-words font-medium">{f.title}</span>}>
            <Prose text={f.body} className="px-3.5 pb-3.5 text-muted" />
          </Fold>
        ))}
      </Rows>
    )
  return <Prose text={page.text || 'Nothing written yet.'} className="px-1" />
}

interface ViewProps {
  place: Place
  running: boolean
  sessionId: string
  onBack(): void
  onPage(id: string | null): void
}

function WorkView({ place, work, running, sessionId, onBack, onPage }: ViewProps & { work: PlanWork }) {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())
  const flip = (id: string) => setOpen(open.has(id) ? new Set([...open].filter((x) => x !== id)) : new Set([...open, id]))
  const page = work.pages.find((p) => p.id === place.page)
  const { done, total } = work.progress
  const reveal = work.folder ? () => void attempt(() => api.panel.reveal(sessionId, work.folder!)) : undefined
  if (page)
    return (
      <Frame key={page.id} back={work.name} onBack={() => onPage(null)} onReveal={reveal} focus={place.focus} title={page.label}>
        <PageBody page={page} sessionId={sessionId} />
      </Frame>
    )
  return (
    <Frame key="item" back="All plans" onBack={onBack} onReveal={reveal} focus={place.focus} title={work.name} end={work.finished ? <Finished /> : total > 0 && <span className="text-body tabular-nums text-muted">{`${done} of ${total}`}</span>}>
      {total > 0 && (
        <div className="px-1">
          <ProgressBar {...work.progress} />
        </div>
      )}
      {work.rows.length > 0 && (
        <Rows>
          {work.rows.map((r) => (
            <WorkItem key={r.id} row={r} running={running} open={open.has(r.id)} onFlip={() => flip(r.id)} />
          ))}
        </Rows>
      )}
      {work.pages.length > 0 && (
        <Group title="Documents">
          <Rows>
            {work.pages.map((p) => {
              const Icon = DOC_ICON[p.icon]
              return (
                <li key={p.id}>
                  <button type="button" onClick={() => onPage(p.id)} className={clsx(ROW, TAP)}>
                    <Icon size={17} className="shrink-0 text-muted" aria-hidden="true" />
                    <span className="min-w-0 flex-1 truncate">{p.label}</span>
                    {p.count !== undefined && <span className="shrink-0 text-ui tabular-nums text-dim">{p.count}</span>}
                    <Caret />
                  </button>
                </li>
              )
            })}
          </Rows>
        </Group>
      )}
      {!work.loading && !work.rows.length && !work.pages.length && <p className="px-1 text-body text-muted">Nothing written yet.</p>}
    </Frame>
  )
}

type LiveProps = ViewProps & { session: ChatSession; messages: UiMessage[]; visible: boolean }
const BuildView = ({ session, messages, visible, ...rest }: LiveProps) => <WorkView {...rest} work={useBuildWork(session, messages, rest.place.item, visible)} running={rest.running && rest.place.item.id === HERE} />
const ChangeView = ({ session, messages, visible, ...rest }: LiveProps) => <WorkView {...rest} work={useChangeWork(session, messages, rest.place.item, visible)} running={rest.running && rest.place.item.id === HERE} />

function PlanFileView({ place, onBack }: LiveProps) {
  const file = place.item.id
  const { data, error } = useAsync(() => api.plans.read(file), [file])
  return (
    <Frame back="All plans" onBack={onBack} onReveal={() => void attempt(() => api.plans.reveal(file))} focus={place.focus} title={(data && splitTitle(data).title) ?? humanName(file)}>
      {error ? <p className="px-1 text-body text-muted">This plan’s file is gone from the plans folder.</p> : data !== undefined && <PlanBody text={data} />}
    </Frame>
  )
}

function SpecView({ place, sessionId, onBack }: LiveProps) {
  const name = place.item.id
  const { data } = useAsync(() => loadSpec(sessionId, name), [sessionId, name])
  return (
    <Frame back="All plans" onBack={onBack} onReveal={() => void attempt(() => api.panel.reveal(sessionId, `openspec/specs/${name}`))} focus={place.focus} title={humanName(name)}>
      {data !== undefined && <Prose text={data || 'Nothing written yet.'} className="px-1" />}
    </Frame>
  )
}

const VIEWS = { plan: PlanFileView, build: BuildView, change: ChangeView, spec: SpecView }

export function PlanView(props: LiveProps) {
  const View = VIEWS[props.place.item.kind]
  return <View {...props} />
}
