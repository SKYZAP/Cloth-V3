import { useState, type MouseEvent, type ReactNode } from 'react'
import clsx from 'clsx'
import { BookOpen, Bug, CaretRight, ChartBar, Cube, CursorClick, DotsThree, DownloadSimple, FileText, Flask, GitBranch, Globe, Megaphone, PenNib, SealCheck, ShieldCheck, TextAa, Trash, User, type Icon } from '@phosphor-icons/react'
import type { SharedSkills } from '@shared/types'
import { api } from '@/lib/api'
import { ContextMenu } from '@/components/ContextMenu'
import { Button, IconButton, Switch } from '@/components/ui'
import { firstSentence, movedOf, type LibraryGroup, type LibrarySkill, type SkillFrom } from './shelves'

export const FROM: Record<SkillFrom, { label: string; icon: Icon; tone: string; tint: string }> = {
  built: { label: 'Built in', icon: SealCheck, tone: 'text-muted', tint: 'bg-elev-2' },
  downloaded: { label: 'Downloaded', icon: DownloadSimple, tone: 'text-info', tint: 'bg-info/12' },
  yours: { label: 'Yours', icon: User, tone: 'text-warn', tint: 'bg-warn/12' }
}

const ICONS: [RegExp, Icon][] = [
  [/3d|threejs|webgl|game/, Cube],
  [/review|debug|bug/, Bug],
  [/test|eval/, Flask],
  [/release|changelog|announce|market/, Megaphone],
  [/check-my-app|verify|browser|automation/, CursorClick],
  [/security|audit/, ShieldCheck],
  [/design|ui|ux|brand|banner|frontend|style-?guide|canvas|slides/, PenNib],
  [/writ|style|voice|copy|text/, TextAa],
  [/git|commit|pull-request/, GitBranch],
  [/web|site|seo/, Globe],
  [/data|chart|sql|analy/, ChartBar],
  [/doc|pdf|summar|notes|readme/, FileText]
]

export const iconOf = (name: string): Icon => ICONS.find(([re]) => re.test(name))?.[1] ?? BookOpen

export const isOn = (modes: SharedSkills | null, s: LibrarySkill) => s.from === 'built' || (!!modes && modes.enabled && !modes.off.includes(s.skill.name))

export function Source({ from, repo, moved }: { from: SkillFrom; repo: string | null; moved?: boolean }) {
  const { label, icon: Glyph, tone } = FROM[from]
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-caption">
      <Glyph size={14} className={clsx('shrink-0', tone)} aria-hidden="true" />
      <span className={clsx('truncate', tone)}>{repo ? `Downloaded from ${repo}` : label}</span>
      {moved && <span className="shrink-0 text-warn">Moved</span>}
    </span>
  )
}

export function Tile({ icon: Glyph, from, size = 40 }: { icon: Icon; from: SkillFrom; size?: number }) {
  return (
    <span aria-hidden="true" style={{ width: size, height: size }} className={clsx('grid shrink-0 place-items-center rounded-[10px]', FROM[from].tint, FROM[from].tone)}>
      <Glyph size={size / 2} />
    </span>
  )
}

export function Shelf({ title, wide, children }: { title: string; wide?: boolean; children: ReactNode }) {
  return (
    <section aria-label={title}>
      <h2 className="mb-2.5 text-body font-semibold">{title}</h2>
      <div className={clsx('grid items-start gap-3', wide ? 'grid-cols-[repeat(auto-fill,minmax(min(100%,440px),1fr))]' : 'grid-cols-[repeat(auto-fill,minmax(min(100%,310px),1fr))]')}>{children}</div>
    </section>
  )
}

interface CardProps {
  modes: SharedSkills | null
  due: Set<string>
  onOpen(name: string): void
  onMode(names: string[], on: boolean): void
  onUpdate(names: string[], title: string): Promise<void>
}

const CARD = 'rounded-[14px] border border-line bg-panel'
const ROWS = 5

export function GroupCard({ group, onRemove, modes, due, onOpen, onMode, onUpdate }: { group: LibraryGroup; onRemove(group: LibraryGroup): void } & CardProps) {
  const [all, setAll] = useState(false)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const names = group.skills.map((s) => s.skill.name)
  const stale = names.filter((n) => due.has(n))
  const openMenu = (e: MouseEvent<HTMLButtonElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    setMenu({ x: r.left, y: r.bottom + 4 })
  }
  return (
    <article aria-label={group.title} className={clsx(CARD, 'overflow-hidden')}>
      <div className="flex items-center gap-3 px-4 py-3.5">
        <Tile icon={iconOf(`${group.key} ${group.title}`.toLowerCase())} from={group.from} />
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-body font-semibold" title={group.title}>
            {group.title}
          </h3>
          <Source from={group.from} repo={group.repo} />
        </div>
        {stale.length > 0 && <UpdateButton label={`Update ${group.title}`} run={() => onUpdate(stale, group.title)} />}
        {group.repo && (
          <>
            <IconButton title="More" aria-label={`More for ${group.title}`} aria-haspopup="menu" onClick={openMenu}>
              <DotsThree size={16} weight="bold" />
            </IconButton>
            <Switch checked={group.skills.every((s) => isOn(modes, s))} onChange={(v) => onMode(names, v)} ariaLabel={`Use ${group.title} in chats`} />
          </>
        )}
      </div>
      <ul className="border-t border-line p-1.5">
        {(all ? group.skills : group.skills.slice(0, ROWS)).map((s) => {
          const on = isOn(modes, s)
          return (
            <li key={s.skill.name}>
              <button
                type="button"
                data-focus-key={`skill:${s.skill.name}`}
                onClick={() => onOpen(s.skill.name)}
                className="flex h-9 w-full items-center gap-3 rounded-lg px-2.5 text-left transition-colors hover:bg-tint/[0.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-crimson-line mobile:h-11"
              >
                <span className={clsx('max-w-[60%] shrink-0 truncate text-ui font-medium', !on && 'text-dim')}>{s.title}</span>
                <span className="min-w-0 flex-1 truncate text-caption text-dim">{firstSentence(s.skill.description)}</span>
                {!on && <span className="shrink-0 text-caption text-dim">Off</span>}
                <CaretRight size={11} className="shrink-0 text-dim" aria-hidden="true" />
              </button>
            </li>
          )
        })}
        {group.skills.length > ROWS && (
          <li>
            <button type="button" aria-expanded={all} onClick={() => setAll(!all)} className="h-9 w-full rounded-lg px-2.5 text-left text-caption text-dim hover:bg-tint/[0.05] hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-crimson-line mobile:h-11">
              {all ? 'Show fewer' : `Show all ${group.skills.length}`}
            </button>
          </li>
        )}
      </ul>
      {menu && (
        <ContextMenu
          at={menu}
          label={group.title}
          onClose={() => setMenu(null)}
          entries={[
            { kind: 'item', label: 'Open on GitHub', icon: <Globe size={14} />, run: () => void api.app.openExternal(group.url!) },
            { kind: 'sep' },
            { kind: 'item', label: 'Remove this group', icon: <Trash size={14} />, danger: true, run: () => onRemove(group) }
          ]}
        />
      )}
    </article>
  )
}

export function SingleCard({ item, modes, due, onOpen, onMode, onUpdate }: { item: LibrarySkill } & CardProps) {
  const { skill, title, from, repo } = item
  return (
    <article aria-label={title} className={clsx(CARD, 'relative flex h-full flex-col gap-3 px-4 py-3.5 transition-colors hover:border-line-strong')}>
      <div className="flex flex-1 items-start gap-3">
        <Tile icon={iconOf(skill.name)} from={from} size={36} />
        <button
          type="button"
          data-focus-key={`skill:${skill.name}`}
          onClick={() => onOpen(skill.name)}
          className="min-w-0 flex-1 text-left after:absolute after:inset-0 after:rounded-[14px] focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-crimson-line"
        >
          <span className="block truncate text-body font-semibold">{title}</span>
          <span className="mt-0.5 line-clamp-2 text-ui text-muted">{firstSentence(skill.description)}</span>
        </button>
      </div>
      <div className="flex min-h-[22px] items-center gap-2">
        <div className="min-w-0 flex-1">
          <Source from={from} repo={repo} moved={movedOf(skill)} />
        </div>
        <div className="relative z-10 flex items-center gap-2">
          {due.has(skill.name) && <UpdateButton label={`Update ${skill.name}`} run={() => onUpdate([skill.name], title)} />}
          {from !== 'built' && <Switch checked={isOn(modes, item)} onChange={(v) => onMode([skill.name], v)} ariaLabel={`Use ${skill.name} in chats`} />}
        </div>
      </div>
    </article>
  )
}

function UpdateButton({ label, run }: { label: string; run(): Promise<void> }) {
  const [busy, setBusy] = useState(false)
  return (
    <Button
      size="sm"
      loading={busy}
      aria-label={label}
      onClick={async () => {
        setBusy(true)
        await run().finally(() => setBusy(false))
      }}
    >
      Update
    </Button>
  )
}
