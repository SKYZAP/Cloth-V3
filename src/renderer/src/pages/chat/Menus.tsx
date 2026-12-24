import { Fragment } from 'react'
import clsx from 'clsx'
import { LayoutGroup, motion } from 'motion/react'
import { Books, FileText, FolderSimple, GitBranch, GlobeHemisphereWest } from '@phosphor-icons/react'
import type { Agent, Skill } from '@shared/types'
import { SLASH_GROUPS, type SlashGroup } from '@shared/slash'
import { isMobile } from '@/lib/platform'
import { AgentFace } from '@/components/AgentFace'
import { Badge } from '@/components/ui'
import { Key } from './SendControls'
import type { RunnableCommand } from './useSuggest'

export type SlashItem = { kind: 'cmd'; cmd: RunnableCommand } | { kind: 'skill'; skill: Skill }
export type MentionItem =
  | { kind: 'git'; label: string; description: string; insert: string }
  | { kind: 'folder'; path: string }
  | { kind: 'file'; path: string }
  | { kind: 'url'; label: string; description: string }
  | { kind: 'knowledge'; id: string; name: string; docs: number }
  | { kind: 'agent'; agent: Agent; slug: string }

const groupOfItem = (item: SlashItem): SlashGroup => (item.kind === 'cmd' ? item.cmd.group : 'skills')

export function SlashMenu({ items, index, query, onPick, onHover }: { items: SlashItem[]; index: number; query: string; onPick(item: SlashItem): void; onHover(i: number): void }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 8, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 6, scale: 0.98, transition: { duration: 0.12 } }}
      transition={{ type: 'spring', stiffness: 520, damping: 34 }}
      style={{ transformOrigin: 'bottom left' }}
      className="sheet-glass absolute bottom-full left-0 z-30 mb-2 w-[min(520px,100%)] overflow-hidden rounded-xl border border-line-strong"
      onMouseDown={(e) => e.preventDefault()}
    >
      {items.length ? (
        <LayoutGroup id="slash">
          <div role="listbox" aria-label="Commands and skills" className="max-h-80 overflow-y-auto p-1.5">
            {items.map((item, i) => {
              const group = groupOfItem(item)
              const first = i === 0 || groupOfItem(items[i - 1]) !== group
              const name = item.kind === 'cmd' ? item.cmd.name : item.skill.name
              const description = item.kind === 'cmd' ? item.cmd.description : item.skill.description || 'No description'
              return (
                <Fragment key={`${item.kind}:${name}`}>
                  {first && <div className={clsx('px-2.5 pb-1 text-caption font-medium text-dim', i > 0 ? 'pt-2.5' : 'pt-1')}>{SLASH_GROUPS.find((g) => g.id === group)?.name}</div>}
                  <button role="option" aria-selected={i === index} onMouseEnter={() => onHover(i)} onClick={() => onPick(item)} className="relative flex min-h-9 w-full items-center gap-3 rounded-lg px-2.5 py-1.5 text-left">
                    {i === index && <motion.span layoutId="slash-hl" transition={{ type: 'spring', stiffness: 520, damping: 38 }} className="absolute inset-0 rounded-lg bg-tint/[0.06]" />}
                    <span className={clsx('relative shrink-0 font-mono text-ui', item.kind === 'cmd' ? 'text-crimson-text' : 'text-skill')}>/{name}</span>
                    <span className="relative min-w-0 flex-1 truncate text-caption text-dim">{description}</span>
                    {item.kind === 'cmd' && item.cmd.badge && <Badge tone="warn" className="relative shrink-0">{item.cmd.badge}</Badge>}
                    {item.kind === 'skill' && (
                      <span className="relative shrink-0 font-mono text-caption tabular-nums text-dim" title="Roughly how much context its instructions take">
                        +{tokensOf(item.skill)}
                      </span>
                    )}
                  </button>
                </Fragment>
              )
            })}
          </div>
        </LayoutGroup>
      ) : (
        <div className="px-4 py-4 text-caption text-dim">No command or skill matches “/{query}”.</div>
      )}
      {!isMobile && (
        <div className="flex items-center gap-1 border-t border-line px-3.5 py-1.5 text-caption text-dim">
          <Key>↑</Key> <Key>↓</Key> to choose, <Key>Enter</Key> to use, <Key>Esc</Key> to close
          <span className="ml-auto">Type to filter</span>
        </div>
      )}
    </motion.div>
  )
}

export function AgentMenu({
  items,
  totalAgents,
  hasWorkspace,
  index,
  query,
  onPick,
  onHover
}: {
  items: MentionItem[]
  totalAgents: number
  hasWorkspace: boolean
  index: number
  query: string
  onPick(item: MentionItem): void
  onHover(i: number): void
}) {
  const firstWorkspace = items.findIndex((it) => it.kind === 'file' || it.kind === 'folder' || it.kind === 'git')
  const firstContext = items.findIndex((it) => it.kind === 'url' || it.kind === 'knowledge')
  const firstAgent = items.findIndex((it) => it.kind === 'agent')
  return (
    <motion.div
      initial={{ opacity: 0, y: 8, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 6, scale: 0.98, transition: { duration: 0.12 } }}
      transition={{ type: 'spring', stiffness: 520, damping: 34 }}
      style={{ transformOrigin: 'bottom left' }}
      className="sheet-glass absolute bottom-full left-0 z-30 mb-2 w-[min(480px,100%)] overflow-hidden rounded-[14px] border border-line-strong"
      onMouseDown={(e) => e.preventDefault()}
    >
      {items.length ? (
        <LayoutGroup id="mention">
          <div role="listbox" aria-label="Context and agents" className="max-h-72 overflow-y-auto p-1.5">
            {items.map((item, i) => (
              <Fragment
                key={
                  item.kind === 'agent'
                    ? `agent:${item.agent.id}`
                    : item.kind === 'file' || item.kind === 'folder'
                      ? `${item.kind}:${item.path}`
                      : item.kind === 'knowledge'
                        ? `col:${item.id}`
                        : `${item.kind}:${item.label}`
                }
              >
                {i === firstWorkspace && <div className="px-2.5 pb-1 pt-1 text-caption font-medium text-dim">Workspace</div>}
                {i === firstContext && <div className={clsx('px-2.5 pb-1 text-caption font-medium text-dim', i > 0 ? 'pt-2' : 'pt-1')}>Context</div>}
                {i === firstAgent && <div className={clsx('px-2.5 pb-1 text-caption font-medium text-dim', i > 0 ? 'pt-2' : 'pt-1')}>Agents</div>}
                <button
                  role="option"
                  aria-selected={i === index}
                  onMouseEnter={() => onHover(i)}
                  onClick={() => onPick(item)}
                  className="relative flex w-full items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-left"
                >
                  {i === index && <motion.span layoutId="mention-hl" transition={{ type: 'spring', stiffness: 520, damping: 38 }} className="absolute inset-0 rounded-[10px] bg-elev-2" />}
                  {item.kind === 'git' ? (
                    <>
                      <GitBranch size={15} className="relative shrink-0 text-crimson-hi" />
                      <span className="relative font-mono text-ui text-fg">@{item.label}</span>
                      <span className="relative min-w-0 flex-1 truncate text-caption text-dim">{item.description}</span>
                    </>
                  ) : item.kind === 'folder' ? (
                    <>
                      <FolderSimple size={15} className="relative shrink-0 text-muted" />
                      <span className="relative min-w-0 flex-1 truncate font-mono text-ui text-fg">{item.path}</span>
                      <span className="relative font-mono text-micro text-dim">folder</span>
                    </>
                  ) : item.kind === 'file' ? (
                    <>
                      <FileText size={15} className="relative shrink-0 text-muted" />
                      <span className="relative min-w-0 flex-1 truncate font-mono text-ui text-fg">{item.path}</span>
                    </>
                  ) : item.kind === 'url' ? (
                    <>
                      <GlobeHemisphereWest size={15} className="relative shrink-0 text-info" />
                      <span className="relative font-mono text-ui text-fg">@url</span>
                      <span className="relative min-w-0 flex-1 truncate text-caption text-dim">{item.description}</span>
                    </>
                  ) : item.kind === 'knowledge' ? (
                    <>
                      <Books size={15} className="relative shrink-0 text-muted" />
                      <span className="relative truncate text-ui text-fg">{item.name}</span>
                      <span className="relative ml-auto font-mono text-micro text-dim">{item.docs} docs</span>
                    </>
                  ) : (
                    <>
                      <AgentFace agent={item.agent} size={22} className="relative shrink-0" />
                      <span className="relative shrink-0 text-ui text-agent">{item.agent.name}</span>
                      <span className="relative min-w-0 flex-1 truncate text-caption text-dim">{item.agent.purpose || 'No purpose given'}</span>
                    </>
                  )}
                </button>
              </Fragment>
            ))}
          </div>
        </LayoutGroup>
      ) : (
        <div className="px-4 py-4 text-caption text-dim">
          {totalAgents || hasWorkspace ? `No context or agent matches “@${query}”.` : 'Link a workspace folder, add knowledge, or create an agent to use @ mentions.'}
        </div>
      )}
      <div className="flex items-center gap-1 border-t border-line px-3.5 py-1.5 text-caption text-dim">
        <Key>↑</Key> <Key>↓</Key> to choose, <Key>Enter</Key> to use, <Key>Esc</Key> to close
      </div>
    </motion.div>
  )
}

const tokensOf = (sk: Skill) => {
  const n = Math.ceil((sk.description.length + sk.body.length) / 4)
  return n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n)
}
