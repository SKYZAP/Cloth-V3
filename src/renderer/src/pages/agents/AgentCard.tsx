import { useState } from 'react'
import clsx from 'clsx'
import { ChatCircleDots, Copy, DotsThree, Export, PencilSimple, Trash } from '@phosphor-icons/react'
import type { Agent, AgentActivity } from '@shared/types'
import { agentAbilities } from '@shared/abilities'
import { plural } from '@shared/text'
import { AgentFace } from '@/components/AgentFace'
import { ContextMenu, type MenuEntry } from '@/components/ContextMenu'
import { Button, IconButton } from '@/components/ui'
import { isMobile } from '@/lib/platform'
import type { Live } from './Orbit'

function usedText(agent: Agent, activity?: AgentActivity): string {
  const used = activity?.jobs ? `used ${plural(activity.jobs, 'time')} this week${activity.failed ? `, ${activity.failed} failed` : ''}` : 'not used this week'
  return agent.builtin ? `Built in, ${used}` : used[0].toUpperCase() + used.slice(1)
}

export function AbilityChips({ agent, servers }: { agent: Agent; servers: string[] }) {
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label={`What ${agent.name} can do`}>
      {agentAbilities(agent, servers).map((a) => (
        <li key={a.id} title={a.detail} className="rounded-md border border-line bg-elev px-2 py-0.5 text-caption text-muted">
          {a.label}
        </li>
      ))}
    </ul>
  )
}

export function AgentCard({
  agent,
  activity,
  live,
  servers,
  selected,
  onOpen,
  onStart,
  onDuplicate,
  onShare,
  onRemove
}: {
  agent: Agent
  activity?: AgentActivity
  live?: Live
  servers: string[]
  selected: boolean
  onOpen(): void
  onStart(): void
  onDuplicate(): void
  onShare(): void
  onRemove(): void
}) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const working = live?.state === 'working'
  const entries: MenuEntry[] = [
    { kind: 'item', label: 'Open and edit', icon: <PencilSimple size={14} />, run: onOpen },
    { kind: 'item', label: 'Duplicate', icon: <Copy size={14} />, run: onDuplicate },
    ...(isMobile ? [] : [{ kind: 'item', label: 'Share as a file…', icon: <Export size={14} />, run: onShare } as const]),
    ...(agent.builtin
      ? []
      : [
          { kind: 'sep' } as const,
          { kind: 'confirm', label: 'Delete…', icon: <Trash size={14} />, question: `Delete ${agent.name}? Chats set up from it keep their setup.`, confirmLabel: 'Delete', run: onRemove } as const
        ])
  ]
  return (
    <li className={clsx('relative flex min-w-0 flex-col gap-3 rounded-[12px] border bg-panel p-4 transition-colors hover:border-line-strong', selected ? 'border-crimson-line' : 'border-line')}>
      <div className="flex min-w-0 items-start gap-3">
        <AgentFace agent={agent} size={38} mood={working ? 'working' : live?.state === 'failed' ? 'failed' : 'idle'} />
        <div className="min-w-0 flex-1">
          <h2 className="min-w-0">
            <button
              type="button"
              data-focus-key={`agent-${agent.id}`}
              aria-haspopup="dialog"
              aria-current={selected ? 'true' : undefined}
              onClick={onOpen}
              className="max-w-full truncate rounded text-left text-body font-semibold text-fg after:absolute after:inset-0 after:rounded-[12px] hover:underline focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-crimson-line"
            >
              {agent.name}
            </button>
          </h2>
          <p className={clsx('truncate text-caption', working ? 'text-info' : live?.state === 'failed' ? 'text-danger-hi' : 'text-dim')} title={live?.text}>
            {working ? (live?.text ? `Working: ${live.text}` : 'Working') : live?.state === 'failed' ? 'Failed just now' : usedText(agent, activity)}
          </p>
        </div>
        <IconButton
          aria-label={`More for ${agent.name}`}
          aria-haspopup="menu"
          aria-expanded={!!menu}
          className="relative z-[1]"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect()
            setMenu({ x: r.right - 240, y: r.bottom + 4 })
          }}
        >
          <DotsThree size={18} weight="bold" />
        </IconButton>
      </div>
      <p className="line-clamp-3 flex-1 text-ui text-muted">{agent.purpose || 'No purpose given yet.'}</p>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <AbilityChips agent={agent} servers={servers} />
        <Button size="sm" className="relative z-[1]" icon={<ChatCircleDots size={13} aria-hidden="true" />} aria-label={`Start chat with ${agent.name}`} onClick={onStart}>
          Start chat
        </Button>
      </div>
      {menu && <ContextMenu at={menu} label={`${agent.name} options`} entries={entries} onClose={() => setMenu(null)} />}
    </li>
  )
}
