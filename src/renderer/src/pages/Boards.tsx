import { useRef, useState } from 'react'
import clsx from 'clsx'
import { ArrowsClockwise, FolderSimple, GearSix, Kanban, MagnifyingGlass, Plus, PlugsConnected, Rows } from '@phosphor-icons/react'
import { BOARD_KEY_RULE, boardKeyError, normaliseBoardKey, suggestBoardKey } from '@shared/board-key'
import { TRACKER_NAMES, type BoardOverview, type BoardTicket } from '@shared/boards'
import { api, useAsync, useEvent } from '@/lib/api'
import { timeAgo } from '@/lib/format'
import { recall, remember } from '@/lib/prefs'
import { attempt, useApp } from '@/lib/store'
import { ContextMenu } from '@/components/ContextMenu'
import { Button, Empty, Field, IconButton, Input, Modal, PageHeader, PageTitle, Segmented, Spinner } from '@/components/ui'
import { BoardColumns, BoardList } from './boards/Columns'
import { ConnectForm } from './boards/ConnectForm'
import { DoneDrawer } from './boards/Done'
import { BoardHeader } from './boards/Header'
import { NewTicketModal } from './boards/NewTicket'
import { SampleView } from './boards/Sample'
import { SettingsDrawer } from './boards/Settings'
import { chooseFolder, Setup } from './boards/Setup'
import { TicketDrawer, type Run } from './boards/Ticket'
import { boardViews } from './boards/ticketText'

const VIEW_KEY = 'cloth.boards.view'

export function BoardsPage() {
  const { data, setData, reload, error } = useAsync(() => api.boards.overview(), [], 'boards:overview')
  const sample = useAsync(() => api.boards.sample(), [], 'boards:sample')
  const [setup, setSetup] = useState<boolean | null>(null)
  const [looking, setLooking] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEvent('boards', () => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      void reload()
      void sample.reload()
    }, 150)
  })
  const run: Run = async (fn, done) => {
    const next = await attempt(fn, done)
    if (next) setData(next)
    return !!next
  }

  if (!data || !sample.data) return <div className="flex h-full items-center justify-center">{error ?? sample.error ? <p role="alert" className="text-ui text-danger-hi">{error ?? sample.error}</p> : <Spinner />}</div>
  const { settings, connection } = data
  const fresh = connection ? !!settings && !settings.repo && !data.tickets.length && !data.done.length && data.boards.length < 2 : !sample.data.hasOwn
  if (setup ?? fresh) {
    if (looking && sample.data.board) return <SampleView board={sample.data.board} onState={sample.setData} onOwn={() => setLooking(false)} />
    const look = async () => {
      const next = await attempt(() => api.boards.restoreSample())
      if (next) sample.setData(next)
      if (next?.board) setLooking(true)
    }
    return <Setup data={data} onData={setData} onStart={() => setSetup(true)} onDone={() => setSetup(false)} onSample={connection ? undefined : () => void look()} />
  }
  if (!connection)
    return (
      <div className="flex h-full flex-col">
        <PageHeader title={<PageTitle>Boards</PageTitle>} />
        <Empty icon={<Kanban size={20} />} title="Your board is closed" action={<Button variant="primary" onClick={() => void run(() => api.boards.connect({ kind: 'cloth' }))}>Open my board</Button>}>
          Its tickets are still on this computer.
        </Empty>
      </div>
    )
  return <Board data={data} setData={setData} run={run} />
}

function Board({ data: o, setData, run }: { data: BoardOverview; setData(o: BoardOverview): void; run: Run }) {
  const agents = useAsync(() => api.agents.list(), [], 'boards:agents')
  const [selected, setSelected] = useState<string | null>(null)
  const [query, setQuery] = useState<string | null>(null)
  const [list, setList] = useState(() => recall(VIEW_KEY) === 'list')
  const [open, setOpen] = useState<'ticket' | 'settings' | 'board' | 'connect' | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const [syncing, setSyncing] = useState(false)
  const kind = o.connection!.kind
  const tracker = TRACKER_NAMES[kind]
  const local = kind === 'cloth'
  const project = o.projects.find((p) => p.id === o.projectId) ?? null
  const settings = o.settings
  const writes = local || !!settings?.trackerUpdates
  const agent = agents.data?.find((a) => a.id === settings?.agents.implementer)?.name ?? 'Cloth'

  const pickFolder = async () => {
    if (!project) return false
    const dir = await chooseFolder()
    return !!dir && run(() => api.boards.saveSettings(project.id, { repo: dir }))
  }
  const start = async (t: BoardTicket) => {
    if (settings?.repo || (await pickFolder())) await run(() => api.boards.handToAgents(t.id), `${agent} started ${t.key}`)
  }
  const columns = boardViews({ overview: o, query: query ?? '', agents: agents.data ?? [], onOpen: (id) => { setOpen(null); setSelected(id) }, onStart: (t) => void start(t) })

  return (
    <div className="relative flex h-full flex-col">
      <BoardHeader
        title={project?.name ?? 'Boards'}
        onSwitch={setMenu}
        query={query}
        onQuery={setQuery}
        onNew={() => setOpen('ticket')}
        newBlocked={!project ? 'Make a board first' : !writes ? `Turn on Update ${tracker} in board settings, or add tickets in ${tracker}` : undefined}
      >
        {!local && (
          <IconButton aria-label="Sync now" title={o.syncedAt ? `Synced ${timeAgo(o.syncedAt)}` : 'Sync now'} disabled={syncing} onClick={async () => { setSyncing(true); await run(() => api.boards.sync()); setSyncing(false) }}>
            <ArrowsClockwise size={16} className={clsx(syncing && 'animate-spin motion-reduce:animate-none')} />
          </IconButton>
        )}
        <IconButton aria-label="Search tickets" title="Search tickets" active={query !== null} onClick={() => setQuery(query === null ? '' : null)}><MagnifyingGlass size={16} /></IconButton>
        <IconButton aria-label="Show as a list" title="Show as a list" aria-pressed={list} active={list} onClick={() => { remember(VIEW_KEY, list ? 'columns' : 'list'); setList(!list) }}><Rows size={16} /></IconButton>
        <IconButton aria-label="Board settings" title="Board settings" disabled={!project} onClick={() => { setSelected(null); setOpen('settings') }}><GearSix size={17} /></IconButton>
      </BoardHeader>
      {o.error && <p role="alert" className="border-b border-line bg-danger-soft px-5 py-2 text-caption text-danger-hi">{o.error}</p>}
      {project && settings && !settings.repo && (
        <div className="mx-5 mt-4 flex items-center gap-3 rounded-[10px] border border-warn/35 bg-warn/[0.07] px-3.5 py-2.5 text-ui mobile:mx-3">
          <FolderSimple size={17} aria-hidden className="shrink-0 text-warn" />
          <span className="min-w-0 flex-1">Choose the folder with your code to start tickets</span>
          <Button size="sm" onClick={() => void pickFolder()}>Choose a folder</Button>
        </div>
      )}
      {project && settings && !writes && (
        <div className="mx-5 mt-4 flex flex-wrap items-center gap-3 rounded-[10px] border border-line-strong bg-elev px-3.5 py-2.5 text-ui text-muted mobile:mx-3">
          <span className="min-w-0 flex-1">Tickets are read-only while Update {tracker} is off.</span>
          <Button size="sm" onClick={() => { setSelected(null); setOpen('settings') }}>Open board settings</Button>
        </div>
      )}
      {project && settings ? (
        list ? <BoardList columns={columns} searchQuery={query ?? ''} onClearSearch={() => setQuery('')} /> : <BoardColumns columns={columns} agent={agent} searchQuery={query ?? ''} onClearSearch={() => setQuery('')} />
      ) : (
        <Empty icon={<Kanban size={20} />} title="No board yet" action={local && <Button variant="primary" onClick={() => setOpen('board')}>New board</Button>}>{local ? null : `Make a project in ${tracker}, then sync.`}</Empty>
      )}
      {menu && (
        <ContextMenu
          at={menu}
          label="Switch board"
          onClose={() => setMenu(null)}
          entries={[
            ...o.boards.map((b) => {
              const here = b.kind === kind && b.projectId === o.projectId
              return { kind: 'item' as const, label: b.name, icon: <Kanban size={14} />, hint: b.kind === 'cloth' ? 'Local' : TRACKER_NAMES[b.kind], checked: here, run: () => { if (here) return; setSelected(null); setOpen(null); void run(() => api.boards.open(b.kind, b.projectId)) } }
            }),
            { kind: 'sep' as const },
            { kind: 'item' as const, label: 'New local board', icon: <Plus size={14} />, run: () => setOpen('board') },
            { kind: 'item' as const, label: 'Connect Plane or Jira', icon: <PlugsConnected size={14} />, run: () => setOpen('connect') }
          ]}
        />
      )}
      {settings && project && (
        <>
          <TicketDrawer ticket={o.tickets.find((t) => t.id === selected) ?? null} kind={kind} settings={settings} chatProjectId={o.chatProjectId} agents={agents.data ?? []} onClose={() => setSelected(null)} onFolder={pickFolder} run={run} />
          <DoneDrawer ticket={o.done.find((t) => t.id === selected) ?? null} onClose={() => setSelected(null)} />
          <SettingsDrawer open={open === 'settings'} overview={o} agents={agents.data ?? []} onAgents={() => void agents.reload()} onData={setData} onFolder={pickFolder} onClose={() => setOpen(null)} run={run} />
          {open === 'ticket' && <NewTicketModal name={project.name} agent={agent} noFolder={!settings.repo} onClose={() => setOpen(null)} onCreate={(input) => run(() => api.boards.createTicket(input), input.auto ? `${agent} is on it` : 'Ticket added')} />}
        </>
      )}
      {open === 'board' && <NewBoardModal taken={local ? o.projects.map((p) => p.key) : []} onClose={() => setOpen(null)} onCreate={(name, key) => run(async () => (local || (await api.boards.connect({ kind: 'cloth' })), api.boards.createProject(name, key)))} />}
      {open === 'connect' && <ConnectModal onClose={() => setOpen(null)} onConnected={(next) => { setSelected(null); setOpen(null); setData(next) }} />}
    </div>
  )
}

function ConnectModal({ onClose, onConnected }: { onClose(): void; onConnected(o: BoardOverview): void }) {
  const [kind, setKind] = useState<'plane' | 'jira'>('plane')
  return (
    <Modal open onClose={onClose} title="Connect Plane or Jira" width={460}>
      <div className="grid gap-4">
        <Segmented label="Tracker" value={kind} onChange={setKind} items={(['plane', 'jira'] as const).map((value) => ({ value, label: TRACKER_NAMES[value] }))} />
        <ConnectForm key={kind} kind={kind} onConnected={onConnected} />
      </div>
    </Modal>
  )
}

function NewBoardModal({ taken, onClose, onCreate }: { taken: string[]; onClose(): void; onCreate(name: string, key: string): Promise<boolean> }) {
  const [name, setName] = useState('')
  const [own, setOwn] = useState<string | null>(null)
  const key = own ?? suggestBoardKey(name, taken)
  const error = name.trim() ? boardKeyError(key, taken) : null
  const create = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!name.trim() || error) return
    if (await onCreate(name.trim(), key)) {
      onClose()
      useApp.getState().toast(`Made ${name.trim()}`, 'ok')
    }
  }
  return (
    <Modal open onClose={onClose} title="New board" width={420} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" type="submit" form="new-board" disabled={!name.trim() || !!error}>Create board</Button></>}>
      <form id="new-board" onSubmit={create} className="grid gap-4">
        <Field label="Name"><Input value={name} autoFocus autoComplete="off" onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Ticket key" hint={error ? <span className="text-danger-hi">{error}</span> : BOARD_KEY_RULE}><Input className="w-28 font-mono uppercase" value={key} spellCheck={false} aria-invalid={!!error} onChange={(e) => setOwn(normaliseBoardKey(e.target.value))} /></Field>
      </form>
    </Modal>
  )
}
