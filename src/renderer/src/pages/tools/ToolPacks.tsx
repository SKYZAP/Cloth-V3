import type { ReactNode } from 'react'
import { BookOpen, Code, Cube, FileText, Globe, Kanban, PaintBrush, PuzzlePiece, SlidersHorizontal, SpeakerHigh, type Icon } from '@phosphor-icons/react'
import clsx from 'clsx'
import { warned } from '@shared/failures'
import { TOOL_PACKS, packOn, type ToolPack, type ToolPackId } from '@shared/tool-packs'
import type { ToolPackReport } from '@shared/types'
import { api, useEvent } from '@/lib/api'
import { useCachedState } from '@/lib/cache'
import { formatTokens } from '@/lib/format'
import { useSyncEffect } from '@/lib/hooks'
import { useApp } from '@/lib/store'
import { Switch } from '@/components/ui'

const ICONS: Record<ToolPackId, Icon> = { core: FileText, code: Code, web: Globe, knowledge: BookOpen, plans: Kanban, pages: PaintBrush, setup: SlidersHorizontal, '3d': Cube, audio: SpeakerHigh }

const folderName = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path

export function ToolPacks({ total, onAll }: { total: number; onAll(): void }) {
  const settings = useApp((s) => s.settings)
  const updateSettings = useApp((s) => s.updateSettings)
  const [report, setReport] = useCachedState<ToolPackReport | null>('tools:packs', null)
  const load = () => void api.tools.packs().then(setReport, warned('measuring tool packs'))
  useSyncEffect(load, [])
  useEvent('tools', load)
  useEvent('settings', load)

  const costs = new Map((report?.packs ?? []).map((p) => [p.id, p.tokens]))
  const custom = report?.custom ?? 0
  const peak = Math.max(1, custom, ...costs.values())
  const turn = (id: string, on: boolean) => void updateSettings({ toolPacks: { ...settings?.toolPacks, [id]: on } }).then(load)

  return (
    <div className="mx-auto grid w-full max-w-[1400px] gap-4">
      {report && <Start report={report} />}
      <section aria-labelledby="tool-packs" className="grid gap-2.5">
        <div className="flex items-baseline justify-between gap-3">
          <h2 id="tool-packs" className="text-section font-semibold">
            Tool packs
          </h2>
          <span className="text-caption text-muted">Cost once loaded</span>
        </div>
        <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-elev">
          {TOOL_PACKS.map((p) => (
            <PackRow key={p.id} icon={ICONS[p.id]} title={p.title} about={aboutPack(p, packOn(settings, p.id))} tokens={costs.get(p.id)} peak={peak}>
              {p.always ? <span className="text-caption text-muted">Always</span> : <Switch checked={packOn(settings, p.id)} ariaLabel={`Let chats load ${p.title}`} onChange={(v) => turn(p.id, v)} />}
            </PackRow>
          ))}
          {custom > 0 && (
            <PackRow icon={PuzzlePiece} title="Your own tools" about="In every chat that uses them. Turn each one on or off in the full list" tokens={custom} peak={peak}>
              <span className="text-caption text-muted">On</span>
            </PackRow>
          )}
        </ul>
        <p className="text-caption text-dim">Counted from each tool’s real text, at about 4 characters a token. Plan and Build always get the tools they need.</p>
      </section>
      <p className="text-ui text-muted">
        Looking for one tool?{' '}
        <button type="button" onClick={onAll} className="rounded font-medium text-crimson-text hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line">
          See all {total} tools
        </button>
      </p>
    </div>
  )
}

function aboutPack(p: ToolPack, on: boolean): string {
  if (on) return p.optional ? p.description.replace(/ Turn on for work that needs it$/, ' Loaded when a task needs it') : p.description
  return p.optional ? p.description.replace(/ Turn on/, ' Off. Turn on') : 'Off'
}

function PackRow({ icon: Glyph, title, about, tokens, peak, children }: { icon: Icon; title: string; about: string; tokens?: number; peak: number; children: ReactNode }) {
  return (
    <li className="flex items-center gap-4 px-4 py-3 mobile:gap-3">
      <Glyph size={17} className="shrink-0 text-muted" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <div className="text-ui font-semibold">{title}</div>
        <div className="text-caption text-muted">{about}</div>
      </div>
      <div className="grid w-[170px] shrink-0 gap-1.5 mobile:w-auto">
        <span className="text-right text-caption tabular-nums">{tokens === undefined ? '…' : `${formatTokens(tokens)} tokens`}</span>
        <span className="h-1 overflow-hidden rounded-full bg-elev-2 mobile:hidden" aria-hidden="true">
          <span className="block h-full rounded-full bg-info" style={{ width: `${((tokens ?? 0) / peak) * 100}%` }} />
        </span>
      </div>
      <div className="flex w-12 shrink-0 justify-end">{children}</div>
    </li>
  )
}

function Start({ report }: { report: ToolPackReport }) {
  const { tools, instructions, folder } = report.start
  const used = tools + instructions
  const window = report.model?.window
  const free = window ? Math.max(0, window - used) : 0
  const whole = window ? Math.max(window, used) : used
  const parts = [
    { label: 'Tools', tokens: tools, tone: 'bg-crimson' },
    { label: 'Instructions', tokens: instructions, tone: 'bg-crimson/45' },
    ...(window ? [{ label: 'Free for your work', tokens: free, tone: 'bg-line-strong' }] : [])
  ]
  return (
    <section aria-labelledby="chat-start" className="grid gap-3 rounded-xl border border-line bg-elev p-4">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <div>
          <h2 id="chat-start" className="text-title font-semibold">
            A new chat starts with about {formatTokens(used)} tokens
          </h2>
          <p className="text-ui text-muted">{folder ? `Measured with the folder ${folderName(folder)} open.` : 'Measured with no folder open.'}</p>
        </div>
        {report.model && (
          <span className="text-caption text-muted">
            {report.model.name}, {formatTokens(report.model.window)}
          </span>
        )}
      </div>
      <div className="flex h-3 gap-px overflow-hidden rounded-full bg-elev-2" aria-hidden="true">
        {parts.slice(0, 2).map((p) => (
          <span key={p.label} className={p.tone} style={{ width: `${(p.tokens / whole) * 100}%` }} />
        ))}
      </div>
      <ul className="flex flex-wrap gap-x-5 gap-y-1 text-caption text-muted">
        {parts.map((p) => (
          <li key={p.label} className="flex items-center gap-2">
            <span className={clsx('h-2 w-2 rounded-full', p.tone)} aria-hidden="true" />
            {p.label} {formatTokens(p.tokens)}
          </li>
        ))}
      </ul>
    </section>
  )
}
