import { warned } from '@shared/failures'
import { useEffect, useRef, useState } from 'react'
import clsx from 'clsx'
import { AnimatePresence, LayoutGroup, MotionConfig, motion } from 'motion/react'
import { Bell, ChatCircleDots, Desktop, DotsThreeOutline, Kanban, WifiSlash, type Icon } from '@phosphor-icons/react'
import { PageContent, Toasts } from '@/App'
import { MODEL_PAGES, PAGE_NAV } from '@/lib/nav'
import { useEvent } from '@/lib/api'
import { useSyncEffect } from '@/lib/hooks'
import { recall, remember } from '@/lib/prefs'
import { useApp, type Page } from '@/lib/store'
import { attentionCountFor, useChatRuntime, useChatRuntimeBridge } from '@/lib/chatRuntime'
import { handleBack, useBackHandler } from '@/lib/back'
import { ConfirmHost } from '@/components/ConfirmDialog'
import { BottomSheet, EASE_DRAWER } from '@/components/BottomSheet'
import { SplitActiveContext, useDetailOpen } from '@/components/SplitView'
import { useWideMobile } from '@/lib/platform'
import { reconnectNow, useConnection } from './bridge'
import { desktopWord } from './compat'
import { MobileHosts } from './Hosts'
import { PhoneInbox } from './Inbox'
import { approvalAsk, approvalRisks, missedLine } from './inbox-items'
import { PhoneModels } from './Models'
import { MORE_PAGES, MoreSheet } from './MoreSheet'
import { exitApp, notifyLocal, onBackButton, onKeyboard } from './native'

const TAB_KEY = 'cloth.phone.tab'

export function MobileShell() {
  const page = useApp((s) => s.page)
  const setPage = useApp((s) => s.setPage)
  const loadProviders = useApp((s) => s.loadProviders)
  const loadCollections = useApp((s) => s.loadCollections)
  const loadSettings = useApp((s) => s.loadSettings)
  const bumpReconnect = useApp((s) => s.bumpReconnect)
  const generation = useConnection((s) => s.generation)
  const [more, setMore] = useState(false)
  const [inbox, setInboxState] = useState(() => recall(TAB_KEY) !== 'page')
  const [chatMounted, setChatMounted] = useState(page === 'chat' && !inbox)
  const [typing, setTyping] = useState(false)
  const word = useConnection((s) => desktopWord(s.info?.platform))
  const inDetail = useDetailOpen((s) => s.count > 0) && !inbox
  const wide = useWideMobile()
  const approvals = useChatRuntime((s) => s.approvals)
  const questions = useChatRuntime((s) => s.questions)
  const attention = attentionCountFor(approvals, questions)
  useChatRuntimeBridge(generation)
  useEvent('chat', (e) => {
    if (document.visibilityState === 'visible') return
    if (e.type === 'approval') void notifyLocal('Cloth needs your approval', approvalRisks(e.approval).map((r) => r.title).join(', ') || approvalAsk(e.approval))
    else if (e.type === 'question') void notifyLocal('Cloth has a question', e.question.question)
    else if (e.type === 'report') void notifyLocal(e.title, e.body)
  })
  useEvent('workflow', (e) => {
    if (document.visibilityState === 'visible') return
    if (e.type === 'automation' && e.notify) void notifyLocal(e.ok ? e.title || e.name : `${e.name} failed`, e.summary || 'Open Cloth to see why.')
    if (e.type === 'missed' && e.notify && e.missed[0]) void notifyLocal(`${e.missed[0].name} was missed`, missedLine(e.missed[0], Date.now(), word))
  })
  useEffect(() => onKeyboard(setTyping), [])
  const showInbox = (on: boolean) => {
    setInboxState(on)
    remember(TAB_KEY, on ? 'inbox' : 'page')
  }
  const showInboxRef = useRef(showInbox)
  showInboxRef.current = showInbox
  useEffect(() => {
    if (page === 'chat' && !inbox) setChatMounted(true)
  }, [page, inbox])
  useSyncEffect(
    () =>
      useApp.subscribe((s, prev) => {
        if (s.page !== prev.page || (s.chatToOpen && s.chatToOpen !== prev.chatToOpen)) showInboxRef.current(false)
      }),
    []
  )

  const firstGen = useRef(true)
  useEffect(() => {
    void loadProviders().catch(warned('loading the providers'))
    void loadCollections().catch(warned('loading the collections'))
    void loadSettings().catch(warned('loading the settings'))
    if (firstGen.current) {
      firstGen.current = false
    } else {
      bumpReconnect()
      useApp.getState().toast(`Reconnected to your ${desktopWord(useConnection.getState().info?.platform)}`, 'info')
    }
  }, [generation, loadProviders, loadCollections, loadSettings, bumpReconnect])

  useEffect(
    () =>
      onBackButton(() => {
        if (handleBack()) return
        showInboxRef.current(true)
      }),
    []
  )
  useBackHandler(inbox, exitApp)
  useBackHandler(more, () => setMore(false))

  const go = (p: Page) => {
    setMore(false)
    showInbox(false)
    setPage(p === 'providers' ? 'run' : p)
  }
  const openInbox = () => {
    setMore(false)
    showInbox(true)
  }
  const onPage = !inbox && !more
  const inMore = !inbox && MORE_PAGES.some((m) => m.matches.includes(page))

  return (
    <MotionConfig reducedMotion="user">
      <div className="relative flex h-full flex-col bg-bg pt-[var(--safe-top)]">
        <ConnectionBanner />
        <div className="flex min-h-0 flex-1">
          {wide && <Rail page={inbox ? null : page} word={word} attention={attention} onGo={go} onInbox={openInbox} onPc={() => setMore(true)} />}
          <main className="relative min-w-0 flex-1">
            {chatMounted && (
              <SplitActiveContext.Provider value={!inbox && page === 'chat'}>
                <div className={clsx('h-full', (inbox || page !== 'chat') && 'hidden')} aria-hidden={inbox || page !== 'chat'}>
                  <PageContent page="chat" />
                </div>
              </SplitActiveContext.Provider>
            )}
            {inbox ? <PhoneInbox onOpenPage={go} /> : MODEL_PAGES.includes(page) ? <PhoneModels page={page} /> : page !== 'chat' && <PageContent page={page} />}
          </main>
        </div>

        <motion.nav
          initial={false}
          animate={{ height: inDetail || wide ? 0 : 'auto', opacity: inDetail || wide ? 0 : 1 }}
          transition={{ duration: 0.42, ease: EASE_DRAWER }}
          className={clsx('relative z-30 flex shrink-0 overflow-hidden border-t border-line bg-panel/95 pb-[var(--safe-bottom)] backdrop-blur', typing && 'hidden', (inDetail || wide) && 'border-t-0')}
        >
          <LayoutGroup id="tabs">
            <Tab icon={Bell} label="Inbox" badge={attention} active={inbox && !more} onClick={openInbox} />
            <Tab icon={ChatCircleDots} label="Chats" active={onPage && page === 'chat'} onClick={() => go('chat')} />
            <Tab icon={Kanban} label="Boards" active={onPage && page === 'boards'} onClick={() => go('boards')} />
            <Tab icon={DotsThreeOutline} label="More" active={more || inMore} onClick={() => setMore(!more)} />
          </LayoutGroup>
        </motion.nav>

        <BottomSheet open={more} onClose={() => setMore(false)} title={wide ? `Your ${word}` : 'More'} snapPoints={wide ? [0.52, 0.92] : [0.62, 0.92]}>
          <MoreSheet page={page} onGo={go} pages={!wide} />
        </BottomSheet>

        <MobileHosts />
        <Toasts />
        <ConfirmHost />
      </div>
    </MotionConfig>
  )
}

function Rail({ page, word, attention, onGo, onInbox, onPc }: { page: Page | null; word: string; attention: number; onGo(p: Page): void; onInbox(): void; onPc(): void }) {
  const state = useConnection((s) => s.state)
  return (
    <nav className="flex w-[76px] shrink-0 flex-col items-center gap-0.5 overflow-y-auto border-r border-line bg-panel/95 py-2">
      <LayoutGroup id="rail">
        <RailTab icon={Bell} label="Inbox" badge={attention} on={page === null} onClick={onInbox} />
        {PAGE_NAV.map((t) => (
          <RailTab key={t.page} icon={t.icon} label={t.label} on={page !== null && t.matches.includes(page)} onClick={() => onGo(t.page)} />
        ))}
      </LayoutGroup>
      <div className="flex-1" />
      <button onClick={onPc} aria-label={`Your ${word}`} className="relative flex h-12 w-12 shrink-0 items-center justify-center rounded-[14px] text-muted active:bg-elev-2">
        <Desktop size={22} />
        <span className={clsx('absolute right-2.5 top-2.5 h-2 w-2 rounded-full ring-2 ring-panel', state === 'online' ? 'bg-ok' : state === 'connecting' ? 'bg-warn' : 'bg-danger')} />
      </button>
    </nav>
  )
}

function RailTab({ icon: I, label, badge = 0, on, onClick }: { icon: Icon; label: string; badge?: number; on: boolean; onClick(): void }) {
  return (
    <button type="button" onClick={onClick} aria-label={label} aria-current={on ? 'page' : undefined} className="relative flex h-[58px] w-full shrink-0 flex-col items-center justify-center gap-1 text-caption font-medium">
      {on && <motion.span layoutId="rail-pill" transition={{ type: 'spring', stiffness: 500, damping: 38 }} className="absolute top-1.5 h-8 w-14 rounded-full bg-crimson-soft" />}
      <span className="relative">
        <I size={22} weight={on ? 'fill' : 'regular'} className={clsx('transition-colors', on ? 'text-crimson-hi' : 'text-dim')} />
        <TabBadge count={badge} />
      </span>
      <span className={clsx('relative max-w-full truncate px-0.5 transition-colors', on ? 'text-fg' : 'text-dim')}>{label}</span>
    </button>
  )
}

function TabBadge({ count }: { count: number }) {
  if (count <= 0) return null
  return <span className="absolute -right-2 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-warn px-1 font-mono text-[10px] font-bold text-black">{count}</span>
}

function Tab({ icon: I, label, badge = 0, active, onClick }: { icon: Icon; label: string; badge?: number; active: boolean; onClick(): void }) {
  return (
    <button type="button" onClick={onClick} aria-label={label} aria-current={active ? 'page' : undefined} className="relative flex h-[60px] flex-1 flex-col items-center justify-center gap-1 text-caption font-medium">
      {active && <motion.span layoutId="tab-pill" transition={{ type: 'spring', stiffness: 500, damping: 38 }} className="absolute top-2 h-8 w-14 rounded-full bg-crimson-soft" />}
      <span className="relative">
        <I size={22} weight={active ? 'fill' : 'regular'} className={clsx('transition-colors', active ? 'text-crimson-hi' : 'text-dim')} />
        <TabBadge count={badge} />
      </span>
      <span className={clsx('relative transition-colors', active ? 'text-fg' : 'text-dim')}>{label}</span>
    </button>
  )
}

function ConnectionBanner() {
  const state = useConnection((s) => s.state)
  const info = useConnection((s) => s.info)
  const [shown, setShown] = useState(false)
  useEffect(() => {
    if (state === 'online') return setShown(false)
    const t = setTimeout(() => setShown(true), 1000)
    return () => clearTimeout(t)
  }, [state])
  return (
    <AnimatePresence initial={false}>
      {shown && (
        <motion.div key="banner" initial={{ height: 0 }} animate={{ height: 'auto' }} exit={{ height: 0 }} transition={{ type: 'spring', stiffness: 400, damping: 36 }} className="shrink-0 overflow-hidden">
          <div className="flex items-center gap-2.5 border-b border-danger-line bg-danger-soft px-4 py-2.5 text-ui">
            <WifiSlash size={16} className="shrink-0 text-danger-hi" />
            <span className="min-w-0 flex-1 truncate text-fg">
              {state === 'connecting' ? `Reconnecting to ${info?.desktop ?? 'your computer'}…` : (info?.error ?? `Can't reach ${info?.desktop ?? 'your computer'}`)}
            </span>
            {state !== 'connecting' && (
              <button onClick={reconnectNow} className="-my-2 min-h-11 shrink-0 rounded-lg px-3 font-semibold text-danger-hi active:bg-danger-line">
                Retry
              </button>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
