import { useId, useState, type ReactNode } from 'react'
import clsx from 'clsx'
import { ArrowsClockwise, CaretDown, CaretRight, Trash } from '@phosphor-icons/react'
import type { SharedSkills, Skill } from '@shared/types'
import { plural } from '@shared/text'
import { firstSentence, movedOf, titleOf, usesOf, type Shelf, type Usage } from './shelves'
import { api } from '@/lib/api'
import { Button, IconButton, Switch } from '@/components/ui'

const isOn = (modes: SharedSkills | null, name: string) => !!modes && modes.enabled && !modes.off.includes(name)

export interface RowProps {
  used: Usage
  modes: SharedSkills | null
  onOpen(name: string): void
  onMode(names: string[], on: boolean): void
}

export function SkillCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="overflow-hidden rounded-[12px] border border-line bg-panel">
      <h2 className="border-b border-line px-4 py-3 text-ui font-semibold">{title}</h2>
      {children}
    </section>
  )
}

export function SkillRows({ skills, used, modes, onOpen, onMode }: { skills: Skill[] } & RowProps) {
  return (
    <ul>
      {skills.map((s) => {
        const uses = usesOf(used, s.name)
        const always = !!modes?.always.includes(s.name)
        return (
          <li key={s.name} className="flex items-center gap-3 border-b border-line pr-4 last:border-b-0 hover:bg-tint/[0.03]">
            <button
              type="button"
              data-focus-key={`skill:${s.name}`}
              onClick={() => onOpen(s.name)}
              className="grid min-w-0 flex-1 grid-cols-[220px_minmax(0,1fr)] items-center gap-x-4 gap-y-0.5 py-3 pl-4 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-crimson-line mobile:grid-cols-1"
            >
              <span className="truncate text-ui font-medium text-fg" title={s.name}>
                {titleOf(s.name)}
              </span>
              <span className="truncate text-ui text-muted mobile:text-caption">{firstSentence(s.description) || 'No description'}</span>
            </button>
            <span className={clsx('shrink-0 text-caption tabular-nums mobile:hidden', movedOf(s) ? 'text-warn' : 'text-dim')}>
              {movedOf(s) ? 'Moved' : `${uses ? `Used ${plural(uses, 'time')}` : 'Not used yet'}${always ? ', always on' : ''}`}
            </span>
            <Switch checked={isOn(modes, s.name)} onChange={(v) => onMode([s.name], v)} ariaLabel={`Use ${s.name} in chats`} />
          </li>
        )
      })}
    </ul>
  )
}

function Fold({ title, detail, actions, children }: { title: ReactNode; detail: ReactNode; actions: ReactNode; children?: ReactNode }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  return (
    <div className="border-b border-line last:border-b-0">
      <div className="flex flex-wrap items-center gap-3 px-4 py-3">
        <div className="min-w-[200px] flex-1">
          <h3 className="text-ui font-medium">{title}</h3>
          <div className="text-caption text-dim">{detail}</div>
        </div>
        {children && (
          <Button size="sm" variant="ghost" aria-expanded={open} aria-controls={id} icon={open ? <CaretDown size={12} /> : <CaretRight size={12} />} onClick={() => setOpen(!open)}>
            {open ? 'Hide skills' : 'Show skills'}
          </Button>
        )}
        {actions}
      </div>
      {open && children && (
        <div id={id} className="border-t border-line bg-bg/40">
          {children}
        </div>
      )}
    </div>
  )
}

export function PackRow({ title, count, on, skills, onToggle, ...row }: { title: string; count: number; on: boolean; skills: Skill[]; onToggle(on: boolean): void } & RowProps) {
  return (
    <Fold
      title={title}
      detail={`${plural(count, 'skill')} and the 3D, terrain and level tools. ${on ? 'Chats load them when a task needs them.' : 'Off.'}`}
      actions={<Switch checked={on} onChange={onToggle} ariaLabel={`Turn on the ${title} pack`} />}
    >
      {on && skills.length > 0 ? <SkillRows skills={skills} {...row} /> : undefined}
    </Fold>
  )
}

export function SetRow({ shelf, onUpdate, onRemove, ...row }: { shelf: Shelf; onUpdate(shelf: Shelf): Promise<void>; onRemove(shelf: Shelf): void } & RowProps) {
  const [updating, setUpdating] = useState(false)
  const names = shelf.skills.map((s) => s.name)
  const on = names.filter((n) => isOn(row.modes, n)).length
  return (
    <Fold
      title={titleOf(shelf.title)}
      detail={
        <span className="flex flex-wrap gap-x-2">
          <span>
            {plural(names.length, 'skill')}, {shelf.uses ? `used ${plural(shelf.uses, 'time')}` : 'not used yet'}
            {on > 0 && on < names.length && `, ${on} on`}
          </span>
          {shelf.url && (
            <button type="button" onClick={() => void api.app.openExternal(shelf.url!)} className="truncate font-mono hover:text-fg" translate="no">
              {shelf.repo}
            </button>
          )}
        </span>
      }
      actions={
        <>
          <Button
            size="sm"
            icon={<ArrowsClockwise size={12} aria-hidden="true" />}
            loading={updating}
            aria-label={`Update ${shelf.title}`}
            onClick={async () => {
              setUpdating(true)
              await onUpdate(shelf).finally(() => setUpdating(false))
            }}
          >
            Update
          </Button>
          <IconButton title="Remove set" aria-label={`Remove ${shelf.title}`} onClick={() => onRemove(shelf)}>
            <Trash size={14} />
          </IconButton>
          <Switch checked={on === names.length} onChange={(v) => row.onMode(names, v)} ariaLabel={`Use ${shelf.title} in chats`} />
        </>
      }
    >
      <SkillRows skills={shelf.skills} {...row} />
    </Fold>
  )
}
