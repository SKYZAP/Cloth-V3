import { useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import clsx from 'clsx'
import { ArrowsClockwise, Bell, Books, Brain, ChatCircle, ChatCircleDots, Cpu, FolderPlus, GearSix, GitDiff, Kanban, Keyboard, Lightning, ListBullets, MagnifyingGlass, Plus, Robot, Sidebar, Sparkle, TerminalWindow, X, type Icon } from '@phosphor-icons/react'
import type { Agent, ChatSession, Skill, Workflow } from '@shared/types'
import type { BoardTicket } from '@shared/boards'
import { warned } from '@shared/failures'
import { api } from '@/lib/api'
import { useSyncEffect, useFocusOnOpen } from '@/lib/hooks'
import { useChatRuntime } from '@/lib/chatRuntime'
import { useHarness } from '@/lib/harness'
import { PAGE_PLACES, placeOf } from '@/lib/nav'
import { dayOf, jumpResults, quoted, settingsJumps, type JumpItem } from '@/lib/quickJump'
import { openSettings } from '@/lib/settings-place'
import { rowsHere } from '@/lib/settings-rows'
import { isMobile } from '@/lib/platform'
import { newChatAbout, openNewAutomation } from '@/lib/starters'
import { attempt, useApp, type Page } from '@/lib/store'
import { newChatHere, useThreads } from '@/lib/threads'
import { IconButton, Modal } from './ui'

interface Result extends JumpItem {
  icon: Icon
  tone?: 'warn' | 'info'
  run(): void
}

interface Lists {
  tickets: BoardTicket[]
  flows: Workflow[]
  skills: Skill[]
  agents: Agent[]
}

interface Hits {
  query: string
  messages: { sessionId: string; title: string; snippet: string }[]
  memories: { id: string; content: string }[]
}

const NO_HITS: Hits = { query: '', messages: [], memories: [] }
const mac = window.cloth.platform === 'darwin'
const key = (k: string) => (mac ? `⌘${k}` : `Ctrl+${k}`)
const goTo = (page: Page) => useApp.getState().setPage(page)
const openChat = (id: string) => useThreads.getState().setActiveId(id, { openPage: true, mobileOpen: true })

function chatResults(chats: ChatSession[], projects: Map<string, string>, waiting: Set<string>, running: Set<string>): Result[] {
  const open = chats.filter((c) => !c.archivedAt)
  return [...open.filter((c) => waiting.has(c.id)), ...open.filter((c) => !waiting.has(c.id)).sort((a, b) => b.updatedAt - a.updatedAt)].map((c) => {
    const project = c.projectId ? projects.get(c.projectId) : undefined
    const state = waiting.has(c.id) ? 'Needs you' : running.has(c.id) ? 'Running' : dayOf(c.updatedAt)
    return {
      id: `chat:${c.id}`,
      group: 'Chats',
      label: c.title,
      place: project ? `${project} · ${state}` : state,
      words: c.preview,
      icon: ChatCircle,
      tone: waiting.has(c.id) ? 'warn' : running.has(c.id) ? 'info' : undefined,
      run: () => openChat(c.id)
    }
  })
}

function placeResults(lists: Lists): Result[] {
  const { collections, settings } = useApp.getState()
  const found = (id: string, label: string, page: Page, icon: Icon, words?: string): Result => ({ id, group: 'Go to', label, place: placeOf(page), words, icon, onlySearch: true, run: () => goTo(page) })
  return [
    ...PAGE_PLACES.map((p): Result => ({ id: `page:${p.page}`, group: 'Go to', label: p.label, place: p.place === p.label ? 'Page' : p.place, words: p.words, icon: p.icon, run: () => goTo(p.page) })),
    ...settingsJumps(settings ? rowsHere(settings, isMobile) : []).map((j): Result => ({ ...j, icon: GearSix, run: () => openSettings(j.row) })),
    ...lists.flows.filter((f) => f.automation).map((f) => found(`flow:${f.id}`, f.name, 'workflows', Lightning, f.description)),
    ...lists.skills.map((k) => found(`skill:${k.name}`, k.name, 'skills', Sparkle, k.description)),
    ...lists.agents.map((a) => found(`agent:${a.id}`, a.name, 'agents', Robot, a.purpose)),
    ...collections.map((c) => found(`collection:${c.id}`, c.name, 'knowledge', Books)),
    ...lists.tickets.map((t) => found(`ticket:${t.id}`, `${t.key} ${t.title}`, 'boards', Kanban, t.stateName))
  ]
}

function actionResults(): Result[] {
  const app = useApp.getState()
  const harness = useHarness.getState()
  const threads = useThreads.getState()
  const act = (id: string, label: string, place: string, icon: Icon, run: () => void, words?: string): Result => ({ id: `do:${id}`, group: 'Do', label, place, icon, words, run })
  const inChat = (run: () => void) => () => {
    goTo('chat')
    run()
  }
  const chat = threads.sessions.find((c) => c.id === threads.activeId)
  const models = app.providers
    .filter((p) => p.enabled)
    .flatMap((p) =>
      p.models
        .filter((m) => !m.embedding && !m.image)
        .map((m): Result => ({
          ...act(`model:${p.id}:${m.id}`, `Use ${m.name || m.id}`, chat ? 'This chat’s model' : 'Default model', Cpu, () => {
            const model = { providerId: p.id, modelId: m.id }
            if (chat) void attempt(async () => threads.replaceSession(await api.chat.update(chat.id, { model })), `This chat now uses ${m.name || m.id}`)
            else void attempt(() => app.updateSettings({ defaultModel: model }), `New chats now use ${m.name || m.id}`)
          }, `switch model ${p.name}`),
          onlySearch: true
        }))
    )
  return [
    act('new-chat', 'New chat', key('N'), Plus, () => void newChatHere()),
    act('new-automation', 'New automation', 'Automations', Lightning, openNewAutomation, 'schedule regular'),
    act('new-project', 'New project', 'Chats', FolderPlus, () => threads.openProjectDialog(null), 'folder'),
    act('changes', 'Review changes', 'This chat', GitDiff, inChat(() => harness.requestToggleInspector('git')), 'diff git files'),
    act('terminal', 'Terminal', key('J'), TerminalWindow, inChat(() => harness.requestToggleInspector('terminal')), 'shell command line'),
    act('side-chat', 'Side chat', key(';'), ChatCircleDots, inChat(harness.toggleSideChat), 'quick question'),
    act('density', `Tool output: ${harness.density}`, 'Ctrl+O', ListBullets, () => app.toast(`Tool output: ${harness.cycleDensity()}`, 'info'), 'density compact normal verbose'),
    act('sidebar', app.sidebarFolded ? 'Expand sidebar' : 'Collapse sidebar', key('B'), Sidebar, () => app.setSidebarFolded(!app.sidebarFolded)),
    act('notifications', 'Notifications', 'Sidebar', Bell, () => app.setNotificationsOpen(true), 'needs you approvals questions log inbox'),
    act('shortcuts', 'Keyboard shortcuts', key('/'), Keyboard, () => app.setShortcutsOpen(true)),
    act('updates', 'Check for updates', 'Settings', ArrowsClockwise, () => void attempt(() => api.updates.check()).then(() => openSettings('updates')), 'version release channel'),
    ...models
  ]
}

export function CommandPalette() {
  const open = useApp((s) => s.paletteOpen)
  return open ? <QuickJump /> : null
}

function QuickJump() {
  const setOpen = useApp((s) => s.setPaletteOpen)
  const [query, setQuery] = useState(() => useApp.getState().paletteSeed)
  const [picked, setPicked] = useState<{ query: string; index: number } | null>(null)
  const [lists, setLists] = useState<Lists>({ tickets: [], flows: [], skills: [], agents: [] })
  const [hits, setHits] = useState<Hits>(NO_HITS)
  const sessions = useThreads((s) => s.sessions)
  const projects = useThreads((s) => s.projects)
  const runningIds = useChatRuntime((s) => s.runningIds)
  const approvals = useChatRuntime((s) => s.approvals)
  const questions = useChatRuntime((s) => s.questions)
  const providers = useApp((s) => s.providers)
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const from = useRef(document.activeElement)
  const listId = useId()
  const q = query.trim()

  useFocusOnOpen(true, input)
  useSyncEffect(() => {
    let live = true
    const put = (patch: Partial<Lists>) => live && setLists((cur) => ({ ...cur, ...patch }))
    void api.boards.overview().then((o) => put({ tickets: o.tickets ?? [] }), warned('listing tickets'))
    void api.workflows.list().then((flows) => put({ flows }), warned('listing automations'))
    void api.skills.list().then((skills) => put({ skills }), warned('listing skills'))
    void api.agents.list().then((agents) => put({ agents }), warned('listing agents'))
    return () => {
      live = false
    }
  }, [])
  useSyncEffect(() => {
    if (q.length < 2) return setHits(NO_HITS)
    let live = true
    const timer = setTimeout(() => {
      const put = (patch: Partial<Hits>) => live && setHits((cur) => ({ ...(cur.query === q ? cur : { ...NO_HITS, query: q }), ...patch }))
      void api.chat.searchSessions(q, { limit: 8 }).then((messages) => put({ messages }), warned('searching messages'))
      void api.memories.search({ query: q, limit: 3 }).then((memories) => put({ memories }), warned('searching memories'))
    }, 120)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [q])

  const base = useMemo(() => {
    const waiting = new Set([...approvals, ...questions].map((x) => x.sessionId))
    return [...chatResults(sessions, new Map(projects.map((p) => [p.id, p.name])), waiting, new Set(runningIds)), ...placeResults(lists), ...(providers ? actionResults() : [])]
  }, [sessions, projects, approvals, questions, runningIds, lists, providers])

  const { groups, best } = useMemo(() => {
    if (!q) return jumpResults(base, '')
    const titles = new Map(sessions.map((c) => [c.id, c]))
    const messages = hits.messages.flatMap((h): Result[] => {
      const text = quoted(h.snippet)
      if (!text) return []
      const title = h.title || 'Untitled chat'
      return [{ id: `message:${h.sessionId}`, group: 'Messages', label: text, place: titles.get(h.sessionId)?.archivedAt ? `${title} (archived)` : title, icon: ChatCircle, found: true, run: () => useApp.getState().openChatById(h.sessionId) }]
    })
    const memories = hits.memories.map((m): Result => ({ id: `memory:${m.id}`, group: 'Go to', label: m.content, place: placeOf('memories'), words: q, icon: Brain, run: () => goTo('memories') }))
    const start: Result = { id: 'do:about', group: 'Do', label: `New chat about “${q}”`, place: key('↵'), icon: Plus, found: true, run: () => void newChatAbout(q) }
    return jumpResults([...base, ...messages, ...memories, start], q)
  }, [base, hits, q, sessions])

  const flat = groups.flatMap((g) => g.items)
  const active = picked && picked.query === q ? Math.min(picked.index, flat.length - 1) : best
  const pick = (index: number) => {
    setPicked({ query: q, index })
    list.current?.querySelector(`[data-index="${index}"]`)?.scrollIntoView({ block: 'nearest' })
  }
  const close = () => {
    setOpen(false)
    if (from.current instanceof HTMLElement) from.current.focus()
  }
  const run = (item: Result) => {
    setOpen(false)
    item.run()
  }

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      if (query) {
        setQuery('')
        input.current?.focus()
      } else close()
    } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && flat.length) {
      e.preventDefault()
      pick((active + (e.key === 'ArrowDown' ? 1 : flat.length - 1)) % flat.length)
    } else if (e.key === 'Tab') {
      e.preventDefault()
    } else if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
      e.preventDefault()
      if ((e.metaKey || e.ctrlKey) && q) {
        setOpen(false)
        void newChatAbout(q)
      } else if (flat[active]) run(flat[active])
    }
  }

  let index = -1
  return (
    <div data-dims className="fixed inset-0 z-[70] flex items-start justify-center bg-black/55 pt-[12vh]" onMouseDown={close}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Quick jump"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={onKeyDown}
        className="flex max-h-[70vh] w-[min(640px,calc(100vw-24px))] flex-col overflow-hidden rounded-xl border border-line-strong bg-elev shadow-2xl shadow-black/50"
      >
        <div className="flex h-[52px] shrink-0 items-center gap-3 border-b border-line px-[18px]">
          <MagnifyingGlass size={17} className="shrink-0 text-muted" aria-hidden="true" />
          <input
            ref={input}
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-activedescendant={flat[active] ? `${listId}-${active}` : undefined}
            aria-label="Search chats, pages and actions"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              if (list.current) list.current.scrollTop = 0
            }}
            placeholder="Search chats, pages and actions"
            spellCheck={false}
            className="h-8 min-w-0 flex-1 bg-transparent text-section text-fg outline-none placeholder:text-dim"
          />
          {query && (
            <IconButton
              type="button"
              aria-label="Clear search"
              title="Clear search"
              onClick={() => {
                setQuery('')
                input.current?.focus()
              }}
            >
              <X size={14} aria-hidden="true" />
            </IconButton>
          )}
          <button type="button" tabIndex={-1} onClick={close} className="shrink-0 text-caption text-muted hover:text-fg">
            Esc to close
          </button>
        </div>
        <div ref={list} id={listId} role="listbox" aria-label="Results" className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-2.5 pt-1.5">
          {groups.map((g) => (
            <div key={g.group} role="group" aria-label={g.group}>
              <div className="px-3 pb-1 pt-2 text-caption font-semibold text-muted">{g.group}</div>
              {g.items.map((item) => {
                index += 1
                const at = index
                return (
                  <div
                    key={item.id}
                    id={`${listId}-${at}`}
                    role="option"
                    aria-selected={at === active}
                    data-index={at}
                    onMouseMove={() => at !== active && setPicked({ query: q, index: at })}
                    onClick={() => run(item)}
                    className={clsx('flex h-[38px] cursor-default items-center gap-3 rounded-lg px-3', at === active && 'bg-tint/[0.08]')}
                  >
                    <item.icon size={15} className="shrink-0 text-muted" aria-hidden="true" />
                    <span className="min-w-0 flex-1 truncate text-body text-fg">{item.label}</span>
                    <span className={clsx('max-w-[45%] shrink-0 truncate text-caption', item.tone === 'warn' ? 'text-warn' : item.tone === 'info' ? 'text-info' : 'text-muted')}>{item.place}</span>
                  </div>
                )
              })}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

const SHORTCUT_GROUPS: { title: string; rows: [string, string][] }[] = [
  {
    title: 'Everywhere',
    rows: [
      ['Ctrl + K', 'Quick jump'],
      ['Ctrl + /', 'Show keyboard shortcuts']
    ]
  },
  {
    title: 'Chats',
    rows: [
      ['⌘ / Ctrl + N', 'Start a new chat'],
      ['⌘ / Ctrl + B', 'Collapse / expand sidebar'],
      ['⌘ / Ctrl + Shift + D', 'Open or close the chat’s sidebar'],
      ['Ctrl + `  or  ⌘ + J', 'Open the terminal'],
      ['Ctrl + O', 'Change how much tool output shows'],
      ['⌘ / Ctrl + ;', 'Open a side chat'],
      ['⌘ / Ctrl + ,', 'Open Settings'],
      ['⌘ / Ctrl + Shift + F', 'Filter chats'],
      ['Shift + Tab', 'Toggle Agent / Plan mode'],
      ['⌘ / Ctrl + E', 'Archive the open chat (outside a text box)'],
      ['↑ / ↓ in the list', 'Move between chats. Enter opens, F2 renames, Shift + F10 opens the menu'],
      ['Alt + ↑ / ↓', 'Move the open chat in its list (outside a text box)']
    ]
  },
  {
    title: 'Message box',
    rows: [
      ['Enter', 'Send message (or nudge while running)'],
      ['Alt + Enter', 'Queue message for when reply finishes'],
      ['Esc × 2', 'Stop a running reply'],
      ['@ / /', 'Attach files, git, knowledge, agents or run commands & skills'],
      ['Y / A / N', 'Allow, Allow session, or Deny with reason on approval cards'],
      ['1 – 9', 'Pick an option on question cards']
    ]
  }
]

export function ShortcutsModal() {
  const open = useApp((s) => s.shortcutsOpen)
  const setOpen = useApp((s) => s.setShortcutsOpen)
  return (
    <Modal open={open} onClose={() => setOpen(false)} title="Keyboard shortcuts" width={540}>
      <div className="space-y-4">
        {SHORTCUT_GROUPS.map((g) => (
          <div key={g.title}>
            <div className="mb-1.5 text-micro font-semibold uppercase tracking-[0.05em] text-dim">{g.title}</div>
            <div className="divide-y divide-line rounded-[10px] border border-line bg-bg">
              {g.rows.map(([keys, desc]) => (
                <div key={keys} className="flex items-center justify-between gap-3 px-3 py-2 text-ui">
                  <span className="text-muted">{desc}</span>
                  <kbd className="shrink-0 rounded border border-line-strong bg-elev px-1.5 py-0.5 font-mono text-micro text-fg">{keys}</kbd>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </Modal>
  )
}

