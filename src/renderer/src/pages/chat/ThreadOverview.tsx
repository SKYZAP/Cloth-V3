import { useMemo, useState, type ReactNode } from 'react'
import clsx from 'clsx'
import { BookOpen, Browser, CheckCircle, CircleNotch, ClockCounterClockwise, FileCode, FolderSimple, GitBranch, Globe, ListChecks, PushPin, PushPinSlash, WarningCircle, X, type Icon } from '@phosphor-icons/react'
import type { ChatSession, UiMessage } from '@shared/types'
import type { PanelTab } from '@shared/panel-stack'
import type { SwatchFormat } from '@shared/swatches'
import { plural } from '@shared/text'
import { api } from '@/lib/api'
import { chatOverview, type CheckItem, type MadeItem } from '@/lib/overview'
import { openSwatchInPanel } from '@/lib/swatchNav'
import { Button, IconButton } from '@/components/ui'
import { openPlan, openWorkspaceFile } from './setupNav'

const MADE: Record<SwatchFormat, string> = { html: 'Page', react: 'App', mermaid: 'Diagram', '3d': '3D model', markdown: 'Document', svg: 'Image', mockup: 'Mockup' }

const CHECK: Record<CheckItem['state'], { icon: Icon; tone: string }> = {
  running: { icon: CircleNotch, tone: 'animate-spin text-info motion-reduce:animate-none' },
  passed: { icon: CheckCircle, tone: 'text-ok' },
  failed: { icon: WarningCircle, tone: 'text-danger-hi' },
  stale: { icon: ClockCounterClockwise, tone: 'text-dim' }
}

const SHORT = 6

const nameOf = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path

interface Props {
  session: ChatSession
  messages: UiMessage[]
  gitChanges: number
  branch: string | null
  pinned: boolean
  onPinToggle(): void
  onClose?(): void
  onOpenTab(tab: PanelTab): void
}

export function ThreadOverview({ session, messages, gitChanges, branch, pinned, onPinToggle, onClose, onOpenTab }: Props) {
  const { files, added, removed, made, checks, sources } = useMemo(() => chatOverview(messages), [messages])
  const folder = session.worktree?.origin ?? session.workspace
  const changed = files.length > 0 || gitChanges > 0
  const empty = !changed && !made.length && !checks.length && !sources.length
  const leave = (go: () => void) => () => {
    if (!pinned) onClose?.()
    go()
  }
  const openMade = (m: MadeItem) => leave(() => (m.kind === 'swatch' ? openSwatchInPanel(m.id!) : m.file ? openPlan(m.file) : onOpenTab('spec')))

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden text-fg" role="region" aria-label="Chat overview">
      <div className="flex shrink-0 items-center gap-0.5 border-b border-line py-2 pl-4 pr-2">
        <h2 className="flex-1 text-ui font-semibold">Overview</h2>
        <IconButton onClick={onPinToggle} active={pinned} aria-pressed={pinned} aria-label={pinned ? 'Unpin the overview' : 'Keep the overview open'} title={pinned ? 'Unpin the overview' : 'Keep the overview open'}>
          {pinned ? <PushPinSlash size={15} /> : <PushPin size={15} />}
        </IconButton>
        {!pinned && onClose && (
          <IconButton onClick={onClose} aria-label="Close the overview" title="Close the overview">
            <X size={15} />
          </IconButton>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {empty && <p className="border-b border-line px-4 py-4 text-body font-semibold last:border-b-0">Nothing here yet</p>}
        {empty && (folder || branch) && (
          <Section title="Working in">
            <ul>
              {folder && <Row icon={FolderSimple} text={nameOf(folder)} title={folder} />}
              {branch && <Row icon={GitBranch} text={branch} />}
            </ul>
          </Section>
        )}
        {changed && (
          <Section title="Changes" right={files.length > 0 && <Lines added={added} removed={removed} />}>
            <ShortList items={files} render={(f) => <Row key={f.path} icon={FileCode} text={nameOf(f.path)} title={f.path} right={<Lines added={f.added} removed={f.removed} />} onOpen={leave(() => openWorkspaceFile(f.path))} />} />
            {(branch || gitChanges > 0) && (
              <div className={clsx('flex min-h-7 items-center gap-2', files.length > 0 && 'mt-2')}>
                <span className="flex min-w-0 flex-1 items-center gap-2 text-ui text-muted">
                  {branch && <GitBranch size={14} className="shrink-0" aria-hidden="true" />}
                  <span className="truncate" title={branch ?? undefined}>
                    {branch}
                  </span>
                </span>
                {gitChanges > 0 && (
                  <Button size="sm" onClick={() => onOpenTab('git')}>
                    Review {plural(gitChanges, 'file')}
                  </Button>
                )}
              </div>
            )}
          </Section>
        )}
        {made.length > 0 && (
          <Section title="Made in this chat">
            <ShortList items={made} render={(m) => <Row key={m.key} icon={m.kind === 'plan' ? ListChecks : Browser} text={m.title} right={m.kind === 'plan' ? 'Plan' : MADE[m.format ?? 'html']} onOpen={openMade(m)} />} />
          </Section>
        )}
        {checks.length > 0 && (
          <Section title="Checks">
            <ul>
              {checks.map((c) => (
                <Row key={c.key} icon={CHECK[c.state].icon} tone={CHECK[c.state].tone} fill={c.state === 'passed' || c.state === 'failed'} text={c.label} right={c.detail} />
              ))}
            </ul>
          </Section>
        )}
        {sources.length > 0 && (
          <Section title="Sources">
            <ShortList
              items={sources}
              render={(s) => <Row key={s.key} icon={s.kind === 'page' ? Globe : BookOpen} text={s.title} title={s.source} right={s.kind === 'page' ? 'Web page' : 'Knowledge'} onOpen={s.kind === 'page' ? () => void api.app.openExternal(s.source) : undefined} />}
            />
          </Section>
        )}
      </div>
    </div>
  )
}

function Section({ title, right, children }: { title: string; right?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={title} className="border-b border-line px-4 py-3 last:border-b-0">
      <div className="mb-1 flex min-h-[22px] items-center">
        <h3 className="flex-1 text-caption font-semibold text-muted">{title}</h3>
        {right}
      </div>
      {children}
    </section>
  )
}

function ShortList<T>({ items, render }: { items: T[]; render(item: T): ReactNode }) {
  const [all, setAll] = useState(false)
  if (!items.length) return null
  return (
    <>
      <ul>{(all ? items : items.slice(0, SHORT)).map(render)}</ul>
      {items.length > SHORT && (
        <button type="button" onClick={() => setAll(!all)} aria-expanded={all} className="mt-0.5 h-7 rounded-md text-caption text-dim hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line">
          {all ? 'Show fewer' : `Show all ${items.length}`}
        </button>
      )}
    </>
  )
}

function Row({ icon: Glyph, tone = 'text-muted', fill, text, title, right, onOpen }: { icon: Icon; tone?: string; fill?: boolean; text: string; title?: string; right?: ReactNode; onOpen?(): void }) {
  const inner = (
    <>
      <Glyph size={15} weight={fill ? 'fill' : 'regular'} className={clsx('shrink-0', tone)} aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate text-ui" title={title ?? text}>
        {text}
      </span>
      {right && <span className="shrink-0 text-caption text-dim">{right}</span>}
    </>
  )
  return (
    <li>
      {onOpen ? (
        <button type="button" onClick={onOpen} className="-mx-2 flex min-h-7 w-[calc(100%+16px)] items-center gap-2.5 rounded-md px-2 text-left transition-colors hover:bg-tint/[0.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-crimson-line mobile:min-h-11">
          {inner}
        </button>
      ) : (
        <div className="flex min-h-7 items-center gap-2.5 mobile:min-h-11">{inner}</div>
      )}
    </li>
  )
}

function Lines({ added, removed }: { added: number; removed: number }) {
  return (
    <span className="shrink-0 font-mono text-caption tabular-nums">
      <span className="text-ok">+{added}</span> <span className="text-danger-hi">−{removed}</span>
    </span>
  )
}
