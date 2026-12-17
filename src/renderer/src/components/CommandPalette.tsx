import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import clsx from 'clsx'
import { Bell, Books, Brain, ChartLineUp, ChatCircleDots, Cpu, Flask, FlowArrow, GearSix, GitDiff, Kanban, Keyboard, MagnifyingGlass, Palette, Play, PlugsConnected, Plus, Pulse, Robot, SidebarSimple, Sparkle, Swatches, TerminalWindow, Trash, Tray, Wrench } from '@phosphor-icons/react'
import type { ChatSession } from '@shared/types'
import { cardState, CARD_STATE_LABELS, type BoardTicket } from '@shared/boards'
import { api } from '@/lib/api'
import { attentionCountFor, useChatRuntime } from '@/lib/chatRuntime'
import { useHarness } from '@/lib/harness'
import { attempt, useApp, type Page } from '@/lib/store'
import { Modal } from './ui'
import { useMcpSection } from './ExtensionsHeader'

interface PaletteItem {
  id: string
  group: 'Attention' | 'Actions' | 'Past Messages (FTS5)' | 'Memories' | 'Chats' | 'Tickets' | 'Models' | 'Pages' | 'Knowledge'
  label: string
  sub?: string
  icon: ReactNode
  badge?: string
  badgeTone?: 'warn' | 'info' | 'danger'
  run(): void
}

const PAGES: { page: Page; label: string; sub: string; icon: ReactNode; section?: 'servers' | 'activity' }[] = [
  { page: 'inbox', label: 'Inbox', sub: 'Approvals, questions, ready-to-review threads & automation runs', icon: <Tray size={15} /> },
  { page: 'chat', label: 'Threads', sub: 'Conversations & coding harness sessions', icon: <ChatCircleDots size={15} /> },
  { page: 'boards', label: 'Boards', sub: 'Tickets & automated PR pipelines', icon: <Kanban size={15} /> },
  { page: 'workflows', label: 'Automations', sub: 'Scheduled & on-demand runs', icon: <FlowArrow size={15} /> },
  { page: 'agents', label: 'Library · Agents & Squads', sub: 'Saved agents and multi-role teams', icon: <Robot size={15} /> },
  { page: 'knowledge', label: 'Library · Knowledge Collections', sub: 'Local documents, PDFs & web collections', icon: <Books size={15} /> },
  { page: 'memories', label: 'Library · Memories', sub: 'What Cloth remembers across chats, projects, repos and agents', icon: <Brain size={15} /> },
  { page: 'skills', label: 'Skills', sub: 'Reusable instructions & skills.sh registry', icon: <Sparkle size={15} /> },
  { page: 'swatches', label: 'Library · Swatches', sub: 'Published pages, mockups & themes', icon: <Swatches size={15} /> },
  { page: 'design', label: 'Library · Design systems', sub: 'Tokens, palettes & component kits', icon: <Palette size={15} /> },
  { page: 'providers', label: 'Models · Library', sub: 'Every cloud and local model, favourites and connections', icon: <Cpu size={15} /> },
  { page: 'run', label: 'Models · Local (Lemonade & Bonsai)', sub: 'Managed Lemonade Server & pinned PrismML Bonsai models', icon: <Play size={15} /> },
  { page: 'arena', label: 'Models · Arena', sub: 'Compare models side by side', icon: <Flask size={15} /> },
  { page: 'evals', label: 'Models · Evals', sub: 'Run assertion suites on models', icon: <Flask size={15} /> },
  { page: 'mcp', label: 'Extensions · MCP servers', sub: 'External & inbound MCP connections', icon: <PlugsConnected size={15} />, section: 'servers' },
  { page: 'tools', label: 'Extensions · Tools', sub: 'HTTP, script, command & prompt tools', icon: <Wrench size={15} /> },
  { page: 'mcp', label: 'Extensions · Activity', sub: 'Every MCP tool call, both directions', icon: <Pulse size={15} />, section: 'activity' },
  { page: 'dashboard', label: 'Settings · Usage & Cost', sub: 'Token usage, spend & performance analytics', icon: <ChartLineUp size={15} /> },
  { page: 'settings', label: 'Settings · Preferences', sub: 'Models, chat, code checks, phone & data', icon: <GearSix size={15} /> }
]

/** Global Ctrl+K command palette — styled identically to ModelPicker in Cloth's dark theme. */
export function CommandPalette() {
  const open = useApp((s) => s.paletteOpen)
  const seed = useApp((s) => s.paletteSeed)
  const setOpen = useApp((s) => s.setPaletteOpen)
  const setPage = useApp((s) => s.setPage)
  const openChatById = useApp((s) => s.openChatById)
  const collections = useApp((s) => s.collections)
  const providers = useApp((s) => s.providers)
  const activeChatId = useApp((s) => s.activeChatId)
  const sidebarFolded = useApp((s) => s.sidebarFolded)
  const setSidebarFolded = useApp((s) => s.setSidebarFolded)
  const setShortcutsOpen = useApp((s) => s.setShortcutsOpen)
  const setNotificationsOpen = useApp((s) => s.setNotificationsOpen)
  const notificationsCount = useApp((s) => s.notifications.length)
  const runningIds = useChatRuntime((s) => s.runningIds)
  const approvals = useChatRuntime((s) => s.approvals)
  const questions = useChatRuntime((s) => s.questions)

  const [query, setQuery] = useState('')
  const [chats, setChats] = useState<ChatSession[]>([])
  const [tickets, setTickets] = useState<BoardTicket[]>([])
  const [ftsHits, setFtsHits] = useState<{ sessionId: string; title: string; snippet: string }[]>([])
  const [memHits, setMemHits] = useState<{ id: string; scope: string; content: string }[]>([])
  const [active, setActive] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const q = query.trim()
    if (q.length < 2) {
      setFtsHits([])
      setMemHits([])
      return
    }
    let live = true
    const timer = setTimeout(() => {
      void api.chat.searchSessions(q, { limit: 6 }).then((hits) => live && setFtsHits(hits), () => undefined)
      void api.memories
        .search({ query: q, limit: 4 })
        .then((hits) => live && setMemHits(hits), () => undefined)
    }, 120)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [open, query])

  useEffect(() => {
    if (!open) return
    setQuery(seed)
    setActive(0)
    let live = true
    void api.chat.list().then((list) => live && setChats(list), () => undefined)
    void api.boards
      .overview()
      .then((ov) => live && setTickets(ov.tickets ?? []), () => undefined)
    requestAnimationFrame(() => inputRef.current?.focus())
    return () => {
      live = false
    }
  }, [open, seed])

  const close = () => setOpen(false)

  const items = useMemo<PaletteItem[]>(() => {
    const runSet = new Set(runningIds)
    const out: PaletteItem[] = []

    // Chats waiting for approval / question jump straight to the top.
    for (const c of chats) {
      if (c.archivedAt) continue
      const att = attentionCountFor(approvals, questions, c.id)
      if (!att) continue
      out.push({
        id: `att:${c.id}`,
        group: 'Attention',
        label: c.title,
        sub: c.preview?.slice(0, 90) || 'Waiting for your input',
        icon: <ChatCircleDots size={15} className="text-warn" />,
        badge: `${att} waiting`,
        badgeTone: 'warn',
        run: () => {
          close()
          openChatById(c.id)
        }
      })
    }

    // Quick actions
    out.push(
      {
        id: 'act:new-chat',
        group: 'Actions',
        label: 'New chat',
        sub: 'Start a fresh chat (⌘N / Ctrl+N)',
        icon: <Plus size={15} />,
        run: () => {
          close()
          void api.chat.create({}).then((c) => openChatById(c.id))
        }
      },
      {
        id: 'act:toggle-diff',
        group: 'Actions',
        label: 'Toggle Diff Review & Inspector Drawer',
        sub: 'Review uncommitted changes, Preview, Plan & Files (⌘⇧D)',
        icon: <GitDiff size={15} />,
        run: () => {
          close()
          setPage('chat')
          useHarness.getState().requestToggleInspector('git')
        }
      },
      {
        id: 'act:toggle-terminal',
        group: 'Actions',
        label: 'Toggle Worktree Terminal Drawer',
        sub: 'Terminal, Local Models Log & MCP Calls (Ctrl+` / ⌘J)',
        icon: <TerminalWindow size={15} />,
        run: () => {
          close()
          setPage('chat')
          useHarness.getState().toggleBottom('terminal')
        }
      },
      {
        id: 'act:cycle-density',
        group: 'Actions',
        label: 'Cycle tool output density',
        sub: `Current: ${useHarness.getState().density} · Compact / Normal / Verbose (Ctrl+O)`,
        icon: <Pulse size={15} />,
        run: () => {
          close()
          const next = useHarness.getState().cycleDensity()
          useApp.getState().toast(`Output density: ${next}`, 'info')
        }
      },
      {
        id: 'act:side-chat',
        group: 'Actions',
        label: 'Toggle Quick Side Chat',
        sub: 'Ask a tangential question without polluting thread history (⌘;)',
        icon: <ChatCircleDots size={15} />,
        run: () => {
          close()
          setPage('chat')
          useHarness.getState().toggleSideChat()
        }
      },
      {
        id: 'act:toggle-sidebar',
        group: 'Actions',
        label: sidebarFolded ? 'Expand sidebar' : 'Collapse sidebar',
        sub: '⌘B / Ctrl+B',
        icon: <SidebarSimple size={15} />,
        run: () => {
          close()
          setSidebarFolded(!sidebarFolded)
        }
      },
      {
        id: 'act:shortcuts',
        group: 'Actions',
        label: 'Keyboard shortcuts',
        sub: 'View all desktop shortcuts (Ctrl+/)',
        icon: <Keyboard size={15} />,
        run: () => {
          close()
          setShortcutsOpen(true)
        }
      },
      {
        id: 'act:notifications',
        group: 'Actions',
        label: 'Notification & error log',
        sub: notificationsCount ? `${notificationsCount} recent event${notificationsCount === 1 ? '' : 's'}` : 'No recent notifications',
        icon: <Bell size={15} />,
        badge: notificationsCount ? String(notificationsCount) : undefined,
        badgeTone: 'info',
        run: () => {
          close()
          setNotificationsOpen(true)
        }
      }
    )

    // Pages
    for (const p of PAGES) {
      out.push({
        id: `page:${p.page}${p.section === 'activity' ? ':activity' : ''}`,
        group: 'Pages',
        label: p.label,
        sub: p.sub,
        icon: p.icon,
        run: () => {
          close()
          if (p.section) useMcpSection.getState().setSection(p.section)
          setPage(p.page)
        }
      })
    }

    // Chats across all projects
    for (const c of chats) {
      if (c.archivedAt) continue
      const isRun = runSet.has(c.id)
      out.push({
        id: `chat:${c.id}`,
        group: 'Chats',
        label: c.title,
        sub: c.preview?.slice(0, 90) || (c.workspace ? c.workspace : undefined),
        icon: <ChatCircleDots size={15} />,
        badge: isRun ? 'working' : undefined,
        badgeTone: isRun ? 'info' : undefined,
        run: () => {
          close()
          openChatById(c.id)
        }
      })
    }

    // Knowledge collections
    for (const col of collections) {
      out.push({
        id: `col:${col.id}`,
        group: 'Knowledge',
        label: col.name,
        sub: `${col.docCount} docs · ${col.chunkCount} chunks`,
        icon: <Books size={15} />,
        run: () => {
          close()
          setPage('knowledge')
        }
      })
    }

    // Board tickets
    for (const t of tickets.slice(0, 30)) {
      const st = cardState(t)
      out.push({
        id: `ticket:${t.id}`,
        group: 'Tickets',
        label: `${t.key} · ${t.title}`,
        sub: t.stateName || CARD_STATE_LABELS[st],
        icon: <Kanban size={15} />,
        badge: CARD_STATE_LABELS[st],
        badgeTone: st === 'failing' ? 'danger' : st === 'review' ? 'warn' : 'info',
        run: () => {
          close()
          setPage('boards')
        }
      })
    }

    // Models (switch active chat model, or default model if no chat open)
    for (const p of providers) {
      if (!p.enabled) continue
      for (const m of p.models) {
        if (m.embedding || m.image) continue
        out.push({
          id: `model:${p.id}::${m.id}`,
          group: 'Models',
          label: `Switch model: ${m.name || m.id}`,
          sub: p.name,
          icon: <Cpu size={15} />,
          run: () => {
            close()
            const ref = { providerId: p.id, modelId: m.id }
            if (activeChatId) {
              void attempt(() => api.chat.update(activeChatId, { model: ref }), `Switched chat model to ${m.name || m.id}`)
            } else {
              void attempt(() => useApp.getState().updateSettings({ defaultModel: ref }), `Default model set to ${m.name || m.id}`)
            }
          }
        })
      }
    }

    return out
  }, [chats, tickets, providers, activeChatId, runningIds, approvals, questions, collections, sidebarFolded, notificationsCount, openChatById, setPage, setSidebarFolded, setShortcutsOpen, setNotificationsOpen])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) {
      // Unfiltered: show Attention + Actions + top 8 Chats + core Pages.
      const att = items.filter((i) => i.group === 'Attention')
      const acts = items.filter((i) => i.group === 'Actions')
      const recentChats = items.filter((i) => i.group === 'Chats').slice(0, 6)
      const pages = items.filter((i) => i.group === 'Pages')
      return [...att, ...acts, ...recentChats, ...pages]
    }
    const terms = q.split(/\s+/).filter(Boolean)
    const matched = items
      .filter((i) => {
        const hay = `${i.label} ${i.sub ?? ''} ${i.group}`.toLowerCase()
        return terms.every((t) => hay.includes(t))
      })
      .slice(0, 32)
    const ftsItems: PaletteItem[] = ftsHits.map((h) => ({
      id: `fts:${h.sessionId}`,
      group: 'Past Messages (FTS5)',
      label: h.title || 'Untitled chat',
      sub: h.snippet.replace(/[«»]/g, ''),
      icon: <ChatCircleDots size={15} className="text-info" />,
      badge: 'FTS5',
      badgeTone: 'info',
      run: () => {
        close()
        openChatById(h.sessionId)
      }
    }))
    const memItems: PaletteItem[] = memHits.map((m) => ({
      id: `mem:${m.id}`,
      group: 'Memories',
      label: m.content,
      sub: 'Open in Memories',
      icon: <Brain size={15} className="text-ospec" />,
      badge: m.scope,
      badgeTone: 'info',
      run: () => {
        close()
        setPage('memories')
      }
    }))
    return [...ftsItems, ...memItems, ...matched].slice(0, 42)
  }, [items, query, ftsHits, memHits, openChatById, setPage])

  useEffect(() => {
    setActive(0)
  }, [query])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        close()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  if (!open) return null

  const grouped: { group: string; rows: { item: PaletteItem; index: number }[] }[] = []
  filtered.forEach((item, index) => {
    const last = grouped[grouped.length - 1]
    if (last && last.group === item.group) last.rows.push({ item, index })
    else grouped.push({ group: item.group, rows: [{ item, index }] })
  })

  return (
    <div className="fixed inset-0 z-[70] flex items-start justify-center bg-black/55 pt-[12vh] backdrop-blur-[2px]" onMouseDown={close}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        onMouseDown={(e) => e.stopPropagation()}
        className="flex max-h-[68vh] w-[min(560px,calc(100vw-24px))] flex-col overflow-hidden rounded-[14px] border border-line-strong bg-elev/95 shadow-[0_24px_60px_-18px_rgb(0_0_0/0.85)] backdrop-blur-xl"
      >
        <div className="flex items-center gap-2.5 border-b border-line px-3.5 py-2.5">
          <MagnifyingGlass size={15} className="shrink-0 text-dim" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault()
                setActive((a) => (filtered.length ? (a + 1) % filtered.length : 0))
              } else if (e.key === 'ArrowUp') {
                e.preventDefault()
                setActive((a) => (filtered.length ? (a - 1 + filtered.length) % filtered.length : 0))
              } else if (e.key === 'Enter' && filtered[active]) {
                e.preventDefault()
                filtered[active].run()
              }
            }}
            placeholder="Jump to chats, tickets, models, pages, collections, or actions…"
            aria-label="Search commands and chats"
            spellCheck={false}
            className="h-6 min-w-0 flex-1 bg-transparent text-body text-fg outline-none placeholder:text-dim"
          />
          <kbd className="rounded border border-line bg-bg px-1.5 py-0.5 font-mono text-micro text-dim">esc</kbd>
        </div>

        <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-1.5 py-1.5">
          {grouped.map((g) => (
            <div key={g.group} className="mb-1">
              <div className="px-2.5 pb-1 pt-2 text-micro font-semibold uppercase tracking-[0.05em] text-dim">{g.group}</div>
              {g.rows.map(({ item, index }) => (
                <button
                  key={item.id}
                  type="button"
                  onMouseEnter={() => setActive(index)}
                  onClick={() => item.run()}
                  className={clsx(
                    'flex w-full items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-left transition-colors',
                    index === active ? 'bg-hover text-fg' : 'text-muted hover:bg-hover/60 hover:text-fg'
                  )}
                >
                  <span className="shrink-0 text-dim">{item.icon}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-ui font-medium text-fg">{item.label}</span>
                    {item.sub && <span className="block truncate text-caption text-dim">{item.sub}</span>}
                  </span>
                  {item.badge && (
                    <span
                      className={clsx(
                        'shrink-0 rounded-full px-2 py-0.5 text-micro font-medium',
                        item.badgeTone === 'warn' ? 'bg-warn/15 text-warn' : item.badgeTone === 'danger' ? 'bg-danger-soft text-danger-hi' : 'bg-info/15 text-info'
                      )}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              ))}
            </div>
          ))}
          {!filtered.length && <div className="px-4 py-8 text-center text-caption text-dim">No matching chats, pages, or commands.</div>}
        </div>

        <div className="flex items-center gap-3 border-t border-line px-3.5 py-2 text-caption text-dim">
          <span className="flex items-center gap-1">
            <kbd className="rounded border border-line bg-bg px-1 font-mono text-micro">↑↓</kbd> move
          </span>
          <span className="flex items-center gap-1">
            <kbd className="rounded border border-line bg-bg px-1 font-mono text-micro">↵</kbd> open
          </span>
          <span className="ml-auto flex items-center gap-1">
            <kbd className="rounded border border-line bg-bg px-1 font-mono text-micro">Ctrl+/</kbd> all shortcuts
          </span>
        </div>
      </div>
    </div>
  )
}

const SHORTCUT_GROUPS: { title: string; rows: [string, string][] }[] = [
  {
    title: 'Global',
    rows: [
      ['Ctrl + K', 'Open Command Palette'],
      ['Ctrl + B', 'Collapse / expand app sidebar'],
      ['Ctrl + /', 'Show keyboard shortcuts']
    ]
  },
  {
    title: 'Chat & Navigation',
    rows: [
      ['⌘ / Ctrl + N', 'Start a new thread'],
      ['⌘ / Ctrl + B', 'Collapse / expand sidebar'],
      ['⌘ / Ctrl + Shift + D', 'Toggle Right Inspector & Diff Review'],
      ['Ctrl + `  or  ⌘ + J', 'Toggle bottom worktree terminal & logs'],
      ['Ctrl + O', 'Cycle tool output density (Compact / Normal / Verbose)'],
      ['⌘ / Ctrl + ;', 'Toggle floating Quick Side Chat'],
      ['⌘ / Ctrl + ,', 'Open Settings & Usage'],
      ['⌘ / Ctrl + Shift + F', 'Filter threads in sidebar'],
      ['Shift + Tab', 'Toggle Agent / Plan mode'],
      ['⌘ / Ctrl + E', 'Archive active thread (outside text box)'],
      ['Alt + ↑ / ↓', 'Reorder thread in group (outside text box)']
    ]
  },
  {
    title: 'Composer & Safety',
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

/** Keyboard shortcuts reference sheet (Ctrl+/). */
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

/** Persistent notification & error log so transient toasts are never lost. */
export function NotificationLogModal() {
  const open = useApp((s) => s.notificationsOpen)
  const setOpen = useApp((s) => s.setNotificationsOpen)
  const notifications = useApp((s) => s.notifications)
  const clear = useApp((s) => s.clearNotifications)
  return (
    <Modal open={open} onClose={() => setOpen(false)} title="Notifications & errors" width={540}>
      {notifications.length ? (
        <div className="space-y-3">
          <div className="flex items-center justify-between text-caption text-dim">
            <span>Last {notifications.length} event{notifications.length === 1 ? '' : 's'} this session</span>
            <button
              type="button"
              onClick={clear}
              className="flex items-center gap-1 rounded-md px-2 py-1 text-caption text-muted transition-colors hover:bg-elev-2 hover:text-fg"
            >
              <Trash size={12} /> Clear log
            </button>
          </div>
          <div className="max-h-[52vh] divide-y divide-line overflow-y-auto rounded-[10px] border border-line bg-bg">
            {notifications.map((n) => (
              <div key={n.id} className="flex items-start gap-2.5 px-3 py-2.5 text-ui">
                <span
                  className={clsx(
                    'mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full',
                    n.kind === 'error' ? 'bg-danger' : n.kind === 'ok' ? 'bg-ok' : 'bg-info'
                  )}
                />
                <div className="min-w-0 flex-1">
                  {n.title && <div className="font-medium text-fg">{n.title}</div>}
                  <div className={clsx('selectable break-words', n.title ? 'mt-0.5 text-caption text-muted' : 'text-fg')}>{n.text}</div>
                  <div className="mt-0.5 font-mono text-micro text-dim">{new Date(n.at).toLocaleTimeString()}</div>
                  {n.actions && (
                    <div className="mt-2.5 flex flex-wrap gap-2">
                      {n.actions.map((a) => (
                        <button
                          key={a.label}
                          type="button"
                          onClick={() => {
                            a.run()
                            setOpen(false)
                          }}
                          className={clsx(
                            'h-7 rounded-md px-2.5 text-caption font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line',
                            a.primary ? 'bg-crimson text-white hover:bg-crimson-hi' : 'border border-line-strong text-muted hover:bg-elev-2 hover:text-fg'
                          )}
                        >
                          {a.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                {n.action && (
                  <button
                    type="button"
                    onClick={() => {
                      n.action!.run()
                      setOpen(false)
                    }}
                    className="shrink-0 rounded-md border border-line-strong px-2 py-1 text-caption font-medium text-fg hover:bg-elev-2"
                  >
                    {n.action.label}
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="py-10 text-center text-ui text-dim">No notifications or errors yet in this session.</div>
      )}
    </Modal>
  )
}
