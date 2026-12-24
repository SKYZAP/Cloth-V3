import { useMemo, useRef } from 'react'
import { motion } from 'motion/react'
import { FolderPlus, MagnifyingGlass, Plus } from '@phosphor-icons/react'
import { warned } from '@shared/failures'
import { ordered } from '@shared/chat-order'
import { api } from '@/lib/api'
import { useSyncEffect, useWindowKey } from '@/lib/hooks'
import { ensureThreadsBridge, newChatHere, useThreads } from '@/lib/threads'
import { useApp } from '@/lib/store'
import { useChatRuntime } from '@/lib/chatRuntime'
import { isMobile } from '@/lib/platform'
import { Button, Empty, Input, ListPane } from '@/components/ui'
import { Logo } from '@/components/Logo'
import { SplitDetail, SplitRoot } from '@/components/SplitView'
import { ChatList } from '@/components/chats/ChatList'
import { groupOf } from '@/components/chats/drag'
import { ProjectDialogHost } from './chat/Projects'
import { ChatView } from './chat/ChatView'
import { SPRING_PRESS } from './chat/state'

export { armSpecShip } from './chat/state'

function moveInList(up: boolean): boolean {
  const { sessions, activeId, filter, saveOrder } = useThreads.getState()
  const active = sessions.find((s) => s.id === activeId)
  if (!active || active.archivedAt || active.pinnedAt || filter.trim()) return false
  const list = ordered(sessions.filter((c) => !c.archivedAt && !c.pinnedAt && c.origin?.kind !== 'job' && groupOf(c) === groupOf(active)))
  const i = list.findIndex((c) => c.id === active.id)
  const j = i + (up ? -1 : 1)
  if (i < 0 || j < 0 || j >= list.length) return true
  ;[list[i], list[j]] = [list[j], list[i]]
  void saveOrder(list.map((c) => c.id))
  return true
}

export function ChatPage() {
  const page = useApp((s) => s.page)
  const sessions = useThreads((s) => s.sessions)
  const projects = useThreads((s) => s.projects)
  const loaded = useThreads((s) => s.loaded)
  const activeId = useThreads((s) => s.activeId)
  const open = useThreads((s) => s.mobileOpen)
  const filter = useThreads((s) => s.filter)
  const load = useThreads((s) => s.load)
  const loadProjects = useThreads((s) => s.loadProjects)
  const setSessions = useThreads((s) => s.setSessions)
  const setActiveId = useThreads((s) => s.setActiveId)
  const setOpen = useThreads((s) => s.setMobileOpen)
  const setFilter = useThreads((s) => s.setFilter)
  const openProjectDialog = useThreads((s) => s.openProjectDialog)
  const create = useThreads((s) => s.create)
  const remove = useThreads((s) => s.remove)
  const archive = useThreads((s) => s.archive)
  const replaceSession = useThreads((s) => s.replaceSession)
  const prependSession = useThreads((s) => s.prependSession)
  const reconnectTick = useApp((s) => s.reconnectTick)
  const chatToOpen = useApp((s) => s.chatToOpen)
  const search = useRef<HTMLInputElement>(null)

  useSyncEffect(() => {
    ensureThreadsBridge()
    if (!useThreads.getState().loaded) void load().catch(warned('loading chats'))
    void loadProjects().catch(warned('loading projects'))
  }, [load, loadProjects])
  useSyncEffect(() => {
    if (reconnectTick > 0) void load().catch(warned('reloading chats'))
  }, [reconnectTick, load])
  useSyncEffect(() => {
    if (!chatToOpen) return
    void api.chat.list().then((list) => {
      setSessions(list)
      if (list.some((s) => s.id === chatToOpen)) setActiveId(chatToOpen, { mobileOpen: true })
      useApp.setState({ chatToOpen: null })
    }, warned('opening chat'))
  }, [chatToOpen, setSessions, setActiveId])

  const active = useMemo(() => sessions.find((s) => s.id === activeId) ?? null, [sessions, activeId])
  const running = useChatRuntime((s) => !!activeId && s.runningIds.includes(activeId))
  const wantsNew = !isMobile && loaded && page === 'chat' && !active && !chatToOpen
  useSyncEffect(() => {
    if (wantsNew) void create()
  }, [wantsNew, create])

  useWindowKey((e) => {
    if (useApp.getState().page !== 'chat') return
    const t = e.target as HTMLElement | null
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable || t.closest('.xterm'))) return
    if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      if (moveInList(e.key === 'ArrowUp')) e.preventDefault()
    } else if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'e' && active) {
      e.preventDefault()
      void archive(active.id, !active.archivedAt)
    }
  })

  return (
    <SplitRoot open={open} onBack={() => setOpen(false)}>
      {isMobile && (
        <ListPane
          frame={false}
          width={280}
          header={
            <div className="flex gap-2">
              <div className="relative flex-1">
                <MagnifyingGlass size={13} className="absolute left-2.5 top-2.5 text-dim" />
                <Input ref={search} className="pl-7" placeholder="Filter chats" aria-label="Filter chats" value={filter} onChange={(e) => setFilter(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && (setFilter(''), e.currentTarget.blur())} />
              </div>
              <motion.button
                whileTap={{ scale: 0.9 }}
                transition={SPRING_PRESS}
                onClick={() => openProjectDialog(null)}
                aria-label="New project"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line text-muted hover:border-line-strong hover:text-fg"
              >
                <FolderPlus size={16} />
              </motion.button>
              <motion.button
                whileTap={{ scale: 0.9 }}
                transition={SPRING_PRESS}
                onClick={() => void newChatHere()}
                aria-label="New chat"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-crimson text-white hover:bg-crimson-hi"
              >
                <Plus size={16} weight="bold" />
              </motion.button>
            </div>
          }
        >
          <ChatList />
        </ListPane>
      )}
      {isMobile && <ProjectDialogHost />}

      <SplitDetail>
        {active ? (
          <ChatView
            key={active.id}
            session={active}
            project={projects.find((p) => p.id === active.projectId) ?? null}
            running={running}
            onChange={replaceSession}
            projects={projects}
            onArchive={(on) => void archive(active.id, on)}
            onDelete={() => void remove(active.id)}
            chats={sessions}
            onOpen={(id) => setActiveId(id, { mobileOpen: true })}
            onNewChat={(pid) => void create(pid)}
            onFork={prependSession}
          />
        ) : (
          loaded && (
            <Empty icon={<Logo size={22} />} title="Start a chat" action={<Button variant="primary" onClick={() => void create()}>New chat</Button>}>
              Ask a question, or give Cloth a job to do.
            </Empty>
          )
        )}
      </SplitDetail>
    </SplitRoot>
  )
}
