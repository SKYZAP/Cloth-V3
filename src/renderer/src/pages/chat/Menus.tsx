import { Fragment, useEffect, useRef, useState } from 'react'
import clsx from 'clsx'
import { LayoutGroup, motion } from 'motion/react'
import { Archive, ArrowCounterClockwise, DotsThree, Books, CaretRight, Check, FileText, FolderSimple, GitBranch, GitFork, GlobeHemisphereWest, PencilSimple, SlidersHorizontal, TerminalWindow, Trash, X } from '@phosphor-icons/react'
import type { Agent, Project, Skill } from '@shared/types'
import { Tooltip } from '@/components/Tooltip'
import { isMobile } from '@/lib/platform'
import { AgentFace } from '@/components/AgentFace'
import { Key } from './SendControls'

export function ChatMenu({ archived, projects, projectId, onRename, onSetup, onMove, onArchive, onDelete }: { archived: boolean; projects: Project[]; projectId: string | null; onRename(): void; onSetup?(): void; onMove(p: Project | null): void; onArchive(on: boolean): void; onDelete(): void }) {
  const [open, setOpen] = useState<'menu' | 'move' | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    ref.current?.querySelector<HTMLElement>('[role=menuitem], [role=menuitemradio]')?.focus()
    const away = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(null)
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(null)
    window.addEventListener('pointerdown', away, true)
    window.addEventListener('keydown', esc)
    return () => {
      window.removeEventListener('pointerdown', away, true)
      window.removeEventListener('keydown', esc)
    }
  }, [open])
  const item = 'flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-ui text-fg transition-colors hover:bg-elev-2 focus-visible:bg-elev-2 focus-visible:outline-none'
  const run = (fn: () => void) => () => {
    setOpen(null)
    fn()
  }
  return (
    <div ref={ref} className="relative shrink-0">
      <Tooltip content="More">
        <button
          type="button"
          onClick={() => setOpen((o) => (o ? null : 'menu'))}
          aria-haspopup="menu"
          aria-expanded={!!open}
          aria-label="Chat actions"
          className="flex h-7 w-7 items-center justify-center rounded-md text-dim transition-colors hover:bg-elev hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line"
        >
          <DotsThree size={16} weight="bold" />
        </button>
      </Tooltip>
      {open && (
        <div role="menu" className="absolute right-0 top-full z-40 mt-1 w-60 rounded-xl border border-line-strong bg-panel p-1 shadow-[0_20px_50px_-10px_rgb(0_0_0/0.8)]">
          {open === 'menu' ? (
            <>
              <button role="menuitem" className={item} onClick={run(onRename)}>
                <PencilSimple size={15} className="text-muted" /> Rename
              </button>
              {onSetup && (
                <button role="menuitem" className={item} onClick={run(onSetup)}>
                  <SlidersHorizontal size={15} className="text-muted" /> Thread setup
                </button>
              )}
              <button role="menuitem" className={item} onClick={() => setOpen('move')}>
                <FolderSimple size={15} className="text-muted" /> <span className="flex-1">Move to project</span> <CaretRight size={11} className="text-dim" />
              </button>
              <button role="menuitem" className={item} onClick={run(() => onArchive(!archived))}>
                {archived ? <ArrowCounterClockwise size={15} className="text-muted" /> : <Archive size={15} className="text-muted" />}
                <span className="flex-1">{archived ? 'Unarchive' : 'Archive'}</span>
                {!isMobile && <span className="font-mono text-micro text-dim">Ctrl+E</span>}
              </button>
              <div className="mx-1.5 my-1 border-t border-line" />
              <button role="menuitem" className={clsx(item, 'text-danger')} onClick={run(onDelete)}>
                <Trash size={15} /> Delete…
              </button>
            </>
          ) : (
            <>
              <button role="menuitem" className={clsx(item, 'text-muted')} onClick={() => setOpen('menu')}>
                <CaretRight size={11} className="rotate-180" /> Move to project
              </button>
              <div className="mx-1.5 my-1 border-t border-line" />
              <div className="max-h-64 overflow-y-auto">
                {[null, ...projects].map((p) => {
                  const on = (p?.id ?? null) === projectId
                  return (
                    <button key={p?.id ?? 'none'} role="menuitemradio" aria-checked={on} className={item} onClick={run(() => onMove(p))}>
                      {p ? <FolderSimple size={15} weight="fill" style={{ color: p.color }} /> : <X size={13} className="text-dim" />}
                      <span className="flex-1 truncate">{p?.name ?? 'No project'}</span>
                      {on && <Check size={13} className="text-crimson-hi" />}
                    </button>
                  )
                })}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  )
}

export type BuiltinSlash = { id: string; name: string; description: string; run(): void }
export type SlashItem = { kind: 'cmd'; cmd: BuiltinSlash } | { kind: 'skill'; skill: Skill }
export type MentionItem =
  | { kind: 'git'; label: string; description: string; insert: string }
  | { kind: 'folder'; path: string }
  | { kind: 'file'; path: string }
  | { kind: 'url'; label: string; description: string }
  | { kind: 'knowledge'; id: string; name: string; docs: number }
  | { kind: 'agent'; agent: Agent; slug: string }

export function SlashMenu({ items, totalSkills, index, query, onPick, onHover }: { items: SlashItem[]; totalSkills: number; index: number; query: string; onPick(item: SlashItem): void; onHover(i: number): void }) {
  const firstSkill = items.findIndex((it) => it.kind === 'skill')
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
        <LayoutGroup id="slash">
          <div role="listbox" aria-label="Commands and skills" className="max-h-72 overflow-y-auto p-1.5">
            {items.map((item, i) => (
              <Fragment key={item.kind === 'cmd' ? `cmd:${item.cmd.id}` : `skill:${item.skill.name}`}>
                {i === 0 && item.kind === 'cmd' && <div className="px-2.5 pb-1 pt-1 text-micro font-medium uppercase tracking-wider text-dim">Commands</div>}
                {i === firstSkill && <div className={clsx('px-2.5 pb-1 text-micro font-medium uppercase tracking-wider text-dim', i > 0 ? 'pt-2' : 'pt-1')}>Skills</div>}
                <button
                  role="option"
                  aria-selected={i === index}
                  onMouseEnter={() => onHover(i)}
                  onClick={() => onPick(item)}
                  className="relative grid w-full grid-cols-[auto_1fr_auto] items-baseline gap-3 rounded-[10px] px-2.5 py-2 text-left"
                >
                  {i === index && <motion.span layoutId="slash-hl" transition={{ type: 'spring', stiffness: 520, damping: 38 }} className="absolute inset-0 rounded-[10px] bg-elev-2" />}
                  {item.kind === 'cmd' ? (
                    <>
                      <span className="relative flex items-center gap-1.5 font-mono text-ui text-crimson-hi">
                        {item.cmd.id === 'terminal' ? <TerminalWindow size={13} /> : item.cmd.id === 'fork' ? <GitFork size={13} /> : null}
                        /{item.cmd.name}
                      </span>
                      <span className="relative truncate text-caption text-dim">{item.cmd.description}</span>
                      <span className="relative font-mono text-micro text-dim">action</span>
                    </>
                  ) : (
                    <>
                      <span className="relative font-mono text-ui text-skill">/{item.skill.name}</span>
                      <span className="relative truncate text-caption text-dim">{item.skill.description || 'No description'}</span>
                      <span className="relative font-mono text-micro tabular-nums text-dim" title="Roughly what its instructions add to the request">
                        +{tokensOf(item.skill)}
                      </span>
                    </>
                  )}
                </button>
              </Fragment>
            ))}
          </div>
        </LayoutGroup>
      ) : (
        <div className="px-4 py-4 text-caption text-dim">{totalSkills ? `No command or skill matches “/${query}”.` : 'No matching command or skill.'}</div>
      )}
      <div className="flex items-center gap-1 border-t border-line px-3.5 py-1.5 text-caption text-dim">
        <Key>↑</Key> <Key>↓</Key> to choose · <Key>Tab</Key> or <Key>Enter</Key> to insert · <Key>Esc</Key> to close
      </div>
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
                {i === firstWorkspace && <div className="px-2.5 pb-1 pt-1 text-micro font-medium uppercase tracking-wider text-dim">Workspace</div>}
                {i === firstContext && <div className={clsx('px-2.5 pb-1 text-micro font-medium uppercase tracking-wider text-dim', i > 0 ? 'pt-2' : 'pt-1')}>Context</div>}
                {i === firstAgent && <div className={clsx('px-2.5 pb-1 text-micro font-medium uppercase tracking-wider text-dim', i > 0 ? 'pt-2' : 'pt-1')}>Agents</div>}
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
        <Key>↑</Key> <Key>↓</Key> to choose · <Key>Tab</Key> or <Key>Enter</Key> to insert · <Key>Esc</Key> to close
      </div>
    </motion.div>
  )
}

const tokensOf = (sk: Skill) => {
  const n = Math.ceil((sk.description.length + sk.body.length) / 4)
  return n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n)
}
