import { useEffect, useRef, useState } from 'react'
import clsx from 'clsx'
import { AnimatePresence, LayoutGroup, MotionConfig, motion } from 'motion/react'
import { ArrowClockwise, ArrowSquareOut, Bell, ChatCircleDots, Check, Desktop, DotsThreeOutline, FlowArrow, Kanban, Plus, QrCode, SignOut, Swatches, Trash, WarningCircle, WifiSlash, type Icon } from '@phosphor-icons/react'
import { PageContent, Toasts } from '@/App'
import { PAGE_NAV } from '@/lib/nav'
import { api, useEvent } from '@/lib/api'
import { cardState, type BoardTicket } from '@shared/boards'
import type { WorkflowRunSummary } from '@shared/types'
import { attempt, useApp, type Page } from '@/lib/store'
import { attentionCountFor, useChatRuntime, useChatRuntimeBridge } from '@/lib/chatRuntime'
import { handleBack, useBackHandler } from '@/lib/back'
import { ConfirmHost } from '@/components/ConfirmDialog'
import { BottomSheet, EASE_DRAWER } from '@/components/BottomSheet'
import { ApprovalCard } from '@/components/ApprovalCard'
import { QuestionCard } from '@/components/QuestionCard'
import { useDetailOpen } from '@/components/SplitView'
import { confirmAction } from '@/components/ui'
import { useWideMobile } from '@/lib/platform'
import { forgetPairing, pairWith, reconnectNow, switchPairing, useConnection } from './bridge'
import { MobileHosts } from './Hosts'
import { canScan, exitApp, notifyLocal, onBackButton, onKeyboard, scanQr } from './native'

const TABS: { page: Page; label: string; icon: Icon }[] = [
  { page: 'chat', label: 'Chat', icon: ChatCircleDots },
  { page: 'boards', label: 'Boards', icon: Kanban },
  { page: 'swatches', label: 'Swatches', icon: Swatches }
]
const MORE = PAGE_NAV.filter((n) => !TABS.some((t) => t.page === n.page))

/** The phone's frame around the shared pages: bottom tabs, Attention Inbox, "More" sheet, and non-destructive reconnects. */
export function MobileShell() {
  const page = useApp((s) => s.page)
  const setPage = useApp((s) => s.setPage)
  const loadProviders = useApp((s) => s.loadProviders)
  const loadCollections = useApp((s) => s.loadCollections)
  const loadSettings = useApp((s) => s.loadSettings)
  const bumpReconnect = useApp((s) => s.bumpReconnect)
  const generation = useConnection((s) => s.generation)
  const [more, setMore] = useState(false)
  const [inbox, setInbox] = useState(false)
  const [chatMounted, setChatMounted] = useState(page === 'chat')
  const [typing, setTyping] = useState(false)
  const inDetail = useDetailOpen((s) => s.count > 0)
  const wide = useWideMobile()
  const approvals = useChatRuntime((s) => s.approvals)
  const questions = useChatRuntime((s) => s.questions)
  const attention = attentionCountFor(approvals, questions)
  useChatRuntimeBridge(generation)
  // Trigger local phone alerts when backgrounded and an approval, question, report, or automation needs attention.
  useEvent('chat', (e) => {
    if (document.visibilityState === 'visible') return
    if (e.type === 'approval') void notifyLocal('Cloth needs your approval', e.approval.command || `${e.approval.kind} ${e.approval.path}`)
    else if (e.type === 'question') void notifyLocal('Cloth has a question', e.question.question)
    else if (e.type === 'report') void notifyLocal(e.title, e.body)
  })
  useEvent('workflow', (e) => {
    if (document.visibilityState === 'visible') return
    if (e.type === 'automation' && e.notify) void notifyLocal(e.ok ? e.title || e.name : `${e.name} failed`, e.summary || 'Open Cloth to inspect.')
  })
  useEffect(() => onKeyboard(setTyping), [])
  useEffect(() => {
    if (page === 'chat') setChatMounted(true)
  }, [page])

  // Reload shared data on start and quietly after every reconnect (never remounting Chat or losing drafts).
  const firstGen = useRef(true)
  useEffect(() => {
    void loadProviders().catch(() => undefined)
    void loadCollections().catch(() => undefined)
    void loadSettings().catch(() => undefined)
    if (firstGen.current) {
      firstGen.current = false
    } else {
      bumpReconnect()
      useApp.getState().toast('Reconnected to your PC', 'info')
    }
  }, [generation, loadProviders, loadCollections, loadSettings, bumpReconnect])

  useEffect(
    () =>
      onBackButton(() => {
        if (handleBack()) return
        if (useApp.getState().page !== 'chat') useApp.getState().setPage('chat')
        else exitApp()
      }),
    []
  )
  useBackHandler(more, () => setMore(false))
  useBackHandler(inbox, () => setInbox(false))

  const go = (p: Page) => {
    setMore(false)
    setInbox(false)
    setPage(p)
  }
  const inMore = MORE.some((m) => m.matches.includes(page))

  return (
    <MotionConfig reducedMotion="user">
      <div className="relative flex h-full flex-col bg-bg pt-[var(--safe-top)]">
        <ConnectionBanner />
        {/* Wide screens (an unfolded foldable, a tablet) get a side rail with every page instead of tabs.
            Chat stays mounted so switching tabs or reconnecting never discards unsent drafts. */}
        <div className="flex min-h-0 flex-1">
          {wide && <Rail page={page} attention={attention} onGo={go} onInbox={() => setInbox(true)} onPc={() => setMore(true)} />}
          <main className="relative min-w-0 flex-1">
            {chatMounted && (
              <div className={clsx('h-full', page !== 'chat' && 'hidden')} aria-hidden={page !== 'chat'}>
                <PageContent page="chat" />
              </div>
            )}
            {page !== 'chat' && <PageContent page={page} />}
          </main>
        </div>

        {/* Steps aside while typing and inside a chat, flow or other detail screen. */}
        <motion.nav
          initial={false}
          animate={{ height: inDetail || wide ? 0 : 'auto', opacity: inDetail || wide ? 0 : 1 }}
          transition={{ duration: 0.42, ease: EASE_DRAWER }}
          className={clsx('relative z-30 flex shrink-0 overflow-hidden border-t border-line bg-panel/95 pb-[var(--safe-bottom)] backdrop-blur', typing && 'hidden', (inDetail || wide) && 'border-t-0')}
        >
          <LayoutGroup id="tabs">
            <Tab icon={ChatCircleDots} label="Chat" active={page === 'chat' && !more && !inbox} onClick={() => go('chat')} />
            <Tab icon={Kanban} label="Boards" active={page === 'boards' && !more && !inbox} onClick={() => go('boards')} />
            <Tab icon={Bell} label="Inbox" badge={attention} active={inbox} onClick={() => (setMore(false), setInbox(!inbox))} />
            <Tab icon={Swatches} label="Swatches" active={page === 'swatches' && !more && !inbox} onClick={() => go('swatches')} />
            <Tab icon={DotsThreeOutline} label="More" active={more || (inMore && !inbox)} onClick={() => (setInbox(false), setMore(!more))} />
          </LayoutGroup>
        </motion.nav>

        <BottomSheet open={inbox} onClose={() => setInbox(false)} title="Attention inbox" snapPoints={[0.72]}>
          <AttentionInbox onClose={() => setInbox(false)} />
        </BottomSheet>

        <BottomSheet open={more} onClose={() => setMore(false)} title={wide ? 'Your PC' : 'More'} snapPoints={[wide ? 0.52 : 0.62]}>
          <MoreSheet page={page} onGo={go} pages={!wide} />
        </BottomSheet>

        <MobileHosts />
        <Toasts />
        <ConfirmHost />
      </div>
    </MotionConfig>
  )
}

/** Side navigation for wide screens: every page, plus the Inbox & PC connection at the bottom. */
function Rail({ page, attention, onGo, onInbox, onPc }: { page: Page; attention: number; onGo(p: Page): void; onInbox(): void; onPc(): void }) {
  const state = useConnection((s) => s.state)
  return (
    <nav className="flex w-[76px] shrink-0 flex-col items-center gap-0.5 overflow-y-auto border-r border-line bg-panel/95 py-2">
      <LayoutGroup id="rail">
        {PAGE_NAV.map((t) => {
          const on = t.matches.includes(page)
          return (
            <button key={t.page} onClick={() => onGo(t.page)} aria-current={on ? 'page' : undefined} className="relative flex h-[58px] w-full flex-col items-center justify-center gap-1 text-micro font-medium">
              {on && <motion.span layoutId="rail-pill" transition={{ type: 'spring', stiffness: 500, damping: 38 }} className="absolute top-1.5 h-8 w-14 rounded-full bg-crimson-soft" />}
              <t.icon size={22} weight={on ? 'fill' : 'regular'} className={clsx('relative transition-colors', on ? 'text-crimson-hi' : 'text-dim')} />
              <span className={clsx('relative transition-colors', on ? 'text-fg' : 'text-dim')}>{t.label}</span>
            </button>
          )
        })}
      </LayoutGroup>
      <div className="flex-1" />
      <button onClick={onInbox} aria-label="Attention inbox" className="relative flex h-12 w-12 shrink-0 items-center justify-center rounded-[14px] text-muted active:bg-elev-2">
        <Bell size={22} />
        {attention > 0 && (
          <span className="absolute right-2 top-2 flex h-4 min-w-4 items-center justify-center rounded-full bg-warn px-1 font-mono text-[10px] font-bold text-black">
            {attention}
          </span>
        )}
      </button>
      <button onClick={onPc} aria-label="Your PC" className="relative flex h-12 w-12 shrink-0 items-center justify-center rounded-[14px] text-muted active:bg-elev-2">
        <Desktop size={22} />
        <span className={clsx('absolute right-2.5 top-2.5 h-2 w-2 rounded-full ring-2 ring-panel', state === 'online' ? 'bg-ok' : state === 'connecting' ? 'bg-warn' : 'bg-danger')} />
      </button>
    </nav>
  )
}

function Tab({ icon: I, label, badge = 0, active, onClick }: { icon: Icon; label: string; badge?: number; active: boolean; onClick(): void }) {
  return (
    <button onClick={onClick} className="relative flex h-[60px] flex-1 flex-col items-center justify-center gap-1 text-micro font-medium">
      {active && <motion.span layoutId="tab-pill" transition={{ type: 'spring', stiffness: 500, damping: 38 }} className="absolute top-2 h-8 w-14 rounded-full bg-crimson-soft" />}
      <span className="relative">
        <I size={22} weight={active ? 'fill' : 'regular'} className={clsx('transition-colors', active ? 'text-crimson-hi' : 'text-dim')} />
        {badge > 0 && (
          <span className="absolute -right-2 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-warn px-1 font-mono text-[10px] font-bold text-black">
            {badge}
          </span>
        )}
      </span>
      <span className={clsx('relative transition-colors', active ? 'text-fg' : 'text-dim')}>{label}</span>
    </button>
  )
}

/** Pending approvals, questions, failing Board tickets, running automations, and Desktop session handoff. */
function AttentionInbox({ onClose }: { onClose(): void }) {
  const approvals = useChatRuntime((s) => s.approvals)
  const questions = useChatRuntime((s) => s.questions)
  const [titles, setTitles] = useState<Map<string, string>>(new Map())
  const [desktopChat, setDesktopChat] = useState<{ id: string; title: string } | null>(null)
  const [tickets, setTickets] = useState<BoardTicket[]>([])
  const [runs, setRuns] = useState<{ run: WorkflowRunSummary; name: string }[]>([])

  useEffect(() => {
    let live = true
    void api.chat
      .list()
      .then((list) => live && setTitles(new Map(list.map((c) => [c.id, c.title]))))
      .catch(() => undefined)
    void api.chat
      .active()
      .then((active) => live && setDesktopChat(active))
      .catch(() => undefined)
    void api.boards
      .overview()
      .then((ov) => {
        if (!live) return
        setTickets(ov.tickets.filter((t) => cardState(t) === 'failing' || t.pipeline?.status === 'needsYou').slice(0, 6))
      })
      .catch(() => undefined)
    void Promise.all([api.workflows.list(), api.workflows.overview()])
      .then(([wfs, ov]) => {
        if (!live) return
        const byId = new Map(wfs.map((w) => [w.id, w.name]))
        setRuns(
          ov.recent
            .filter((r) => r.status === 'running' || r.status === 'error')
            .slice(0, 5)
            .map((run) => ({ run, name: byId.get(run.workflowId) ?? 'Automation' }))
        )
      })
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [approvals.length, questions.length])

  const openChat = (sessionId: string) => {
    useApp.setState({ page: 'chat', chatToOpen: sessionId })
    onClose()
  }
  const openPage = (page: Page) => {
    useApp.getState().setPage(page)
    onClose()
  }
  const items = approvals.length + questions.length + tickets.length + runs.length + (desktopChat ? 1 : 0)

  if (!items) {
    return (
      <div className="flex flex-col items-center justify-center py-12 text-center">
        <div className="flex h-11 w-11 items-center justify-center rounded-full bg-elev-2 text-dim">
          <Check size={20} />
        </div>
        <div className="mt-3 text-body font-medium text-fg">All clear</div>
        <p className="mt-1 max-w-[260px] text-caption text-dim">Approvals, questions, failing PRs, and active desktop chats appear here.</p>
      </div>
    )
  }

  return (
    <div className="space-y-4 pb-6">
      {desktopChat && (
        <div className="rounded-[14px] border border-line bg-elev p-3">
          <div className="mb-1 text-micro font-semibold uppercase tracking-wider text-dim">Open on desktop</div>
          <div className="flex items-center gap-2.5">
            <Desktop size={18} className="shrink-0 text-crimson-hi" />
            <div className="min-w-0 flex-1 truncate text-ui font-medium text-fg">{desktopChat.title}</div>
            <button
              type="button"
              onClick={() => openChat(desktopChat.id)}
              className="flex h-8 shrink-0 items-center gap-1 rounded-lg bg-crimson px-3 text-caption font-semibold text-white"
            >
              Continue <ArrowSquareOut size={12} />
            </button>
          </div>
        </div>
      )}
      {approvals.map((a) => (
        <div key={a.id} className="space-y-1">
          <div className="flex items-center justify-between px-1 text-caption text-dim">
            <span className="truncate font-medium text-muted">{titles.get(a.sessionId) ?? 'Chat'}</span>
            <button type="button" onClick={() => openChat(a.sessionId)} className="shrink-0 text-crimson-hi">
              Open chat
            </button>
          </div>
          <ApprovalCard
            approval={a}
            onDecide={(d, reason) => attempt(() => api.chat.resolveApproval(a.id, d, reason)).then(() => undefined)}
          />
        </div>
      ))}
      {questions.map((q) => (
        <div key={q.id} className="space-y-1">
          <div className="flex items-center justify-between px-1 text-caption text-dim">
            <span className="truncate font-medium text-muted">{titles.get(q.sessionId) ?? 'Chat'}</span>
            <button type="button" onClick={() => openChat(q.sessionId)} className="shrink-0 text-crimson-hi">
              Open chat
            </button>
          </div>
          <QuestionCard
            question={q}
            onAnswer={(answer) => attempt(() => api.chat.answerQuestion(q.id, answer)).then(() => undefined)}
          />
        </div>
      ))}
      {tickets.length > 0 && (
        <div className="space-y-1.5">
          <div className="px-1 text-micro font-semibold uppercase tracking-wider text-dim">Board tickets needing you</div>
          {tickets.map((t) => {
            const fail = cardState(t) === 'failing'
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => openPage('boards')}
                className="flex w-full items-center gap-2.5 rounded-[12px] border border-line bg-elev px-3 py-2.5 text-left"
              >
                <WarningCircle size={16} weight="fill" className={clsx('shrink-0', fail ? 'text-danger-hi' : 'text-warn')} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-ui font-medium text-fg">
                    <span className="font-mono text-caption text-dim">{t.key}</span> {t.title}
                  </div>
                  <div className="truncate text-caption text-dim">{fail ? 'Checks failing or pipeline error' : 'Waiting for your review'}</div>
                </div>
              </button>
            )
          })}
        </div>
      )}
      {runs.length > 0 && (
        <div className="space-y-1.5">
          <div className="px-1 text-micro font-semibold uppercase tracking-wider text-dim">Automations</div>
          {runs.map(({ run, name }) => (
            <button
              key={run.id}
              type="button"
              onClick={() => openPage('workflows')}
              className="flex w-full items-center gap-2.5 rounded-[12px] border border-line bg-elev px-3 py-2.5 text-left"
            >
              <FlowArrow size={16} className={clsx('shrink-0', run.status === 'running' ? 'animate-pulse text-info' : 'text-danger-hi')} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-ui font-medium text-fg">{name}</div>
                <div className="truncate text-caption text-dim">{run.status === 'running' ? 'Running now…' : run.error || 'Run failed'}</div>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function MoreSheet({ page, onGo, pages }: { page: Page; onGo(p: Page): void; pages: boolean }) {
  const info = useConnection((s) => s.info)
  const state = useConnection((s) => s.state)
  const pairing = useConnection((s) => s.pairing)
  const pairings = useConnection((s) => s.pairings)
  const [adding, setAdding] = useState(false)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const forget = async (id?: string, name?: string) => {
    if (
      !(await confirmAction(`This phone will stop connecting to ${name ?? 'this PC'}. To use it again, pair it from Settings → Phone on the PC.`, {
        title: `Forget ${name ?? 'this PC'}?`,
        confirmLabel: 'Forget',
        danger: true
      }))
    )
      return
    await forgetPairing(id)
  }

  const pairNew = async (raw: string) => {
    setBusy(true)
    setErr(null)
    try {
      await pairWith(raw)
      setAdding(false)
      setCode('')
      useApp.getState().toast('Paired and switched PC', 'ok')
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-5 pb-4">
      {pages && (
      <div className="grid grid-cols-3 gap-2.5">
        {MORE.map(({ page: p, label, icon: I, matches }) => {
          const on = matches.includes(page)
          return (
            <motion.button
              key={p}
              whileTap={{ scale: 0.95 }}
              onClick={() => onGo(p)}
              aria-current={on ? 'page' : undefined}
              className={clsx('flex flex-col items-center gap-2 rounded-[14px] border py-4 text-ui font-medium', on ? 'border-crimson-line bg-crimson-soft text-fg' : 'border-line bg-elev text-muted')}
            >
              <I size={24} weight={on ? 'fill' : 'regular'} className={on ? 'text-crimson-hi' : ''} />
              {label}
            </motion.button>
          )
        })}
      </div>
      )}

      <div className="rounded-[14px] border border-line bg-elev p-4">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-[10px] bg-elev-2 text-crimson-hi">
            <Desktop size={20} weight="fill" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-body font-semibold">{info?.desktop ?? pairing?.n ?? 'Your PC'}</div>
            <div className="flex items-center gap-1.5 text-caption text-dim">
              <span className={clsx('h-1.5 w-1.5 rounded-full', state === 'online' ? 'bg-ok' : state === 'connecting' ? 'bg-warn' : 'bg-danger')} />
              {state === 'online' ? `Connected · ${info?.host}` : state === 'connecting' ? 'Connecting…' : 'Offline'}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setAdding((a) => !a)}
            className="flex h-8 items-center gap-1 rounded-lg border border-line-strong px-2.5 text-caption font-medium text-muted hover:text-fg"
          >
            <Plus size={13} /> Add PC
          </button>
        </div>

        {pairings.length > 1 && (
          <div className="mt-3 space-y-1 border-t border-line pt-3">
            <div className="text-micro font-semibold uppercase tracking-wider text-dim">Saved PCs</div>
            {pairings.map((p) => {
              const active = p.id === pairing?.id
              return (
                <div key={p.id} className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-ui hover:bg-elev-2">
                  <button
                    type="button"
                    onClick={() => void switchPairing(p.id)}
                    className="flex min-w-0 flex-1 items-center gap-2 text-left"
                  >
                    <span className={clsx('h-1.5 w-1.5 shrink-0 rounded-full', active ? 'bg-crimson-hi' : 'bg-dim/40')} />
                    <span className={clsx('truncate', active ? 'font-medium text-fg' : 'text-muted')}>{p.n}</span>
                  </button>
                  {!active && (
                    <button
                      type="button"
                      aria-label={`Remove ${p.n}`}
                      onClick={() => void forget(p.id, p.n)}
                      className="flex h-7 w-7 items-center justify-center rounded-md text-dim hover:text-danger-hi"
                    >
                      <Trash size={14} />
                    </button>
                  )}
                </div>
              )
            })}
          </div>
        )}

        {adding && (
          <div className="mt-3 space-y-2 border-t border-line pt-3">
            <textarea
              value={code}
              onChange={(e) => setCode(e.target.value)}
              rows={2}
              placeholder="Paste pairing code (cloth://pair?d=…)"
              className="block w-full resize-none rounded-lg border border-line-strong bg-bg px-3 py-2 font-mono text-caption text-fg outline-none placeholder:text-dim focus:border-crimson-line"
            />
            {err && <div className="text-caption text-danger-hi">{err}</div>}
            <div className="flex gap-2">
              {canScan && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void scanQr()
                      .then((t) => {
                        if (t) void pairNew(t)
                      })
                      .catch((e) => setErr(e instanceof Error ? e.message : String(e)))
                  }
                  className="flex h-9 flex-1 items-center justify-center gap-1.5 rounded-lg border border-line-strong text-caption font-medium text-muted"
                >
                  <QrCode size={15} /> Scan QR
                </button>
              )}
              <button
                type="button"
                disabled={busy || !code.trim()}
                onClick={() => void pairNew(code)}
                className="flex h-9 flex-1 items-center justify-center rounded-lg bg-crimson text-caption font-semibold text-white disabled:bg-elev-2 disabled:text-dim"
              >
                {busy ? 'Pairing…' : 'Pair & switch'}
              </button>
            </div>
          </div>
        )}

        <div className="mt-3 flex gap-2">
          <button onClick={reconnectNow} disabled={state === 'online'} className="flex h-10 flex-1 items-center justify-center gap-1.5 rounded-[10px] border border-line-strong text-ui text-muted disabled:opacity-40">
            <ArrowClockwise size={15} /> Reconnect
          </button>
          <button onClick={() => void forget(pairing?.id, info?.desktop ?? pairing?.n)} className="flex h-10 flex-1 items-center justify-center gap-1.5 rounded-[10px] border border-danger-line text-ui text-danger-hi">
            <SignOut size={15} /> Forget PC
          </button>
        </div>
      </div>
    </div>
  )
}

/** Slides in under the status bar while the PC is unreachable. */
function ConnectionBanner() {
  const state = useConnection((s) => s.state)
  const info = useConnection((s) => s.info)
  const [shown, setShown] = useState(false)
  // Ignore blips: only show after a second of not being online.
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
              {state === 'connecting' ? `Reconnecting to ${info?.desktop ?? 'your PC'}…` : (info?.error ?? `Can't reach ${info?.desktop ?? 'your PC'}`)}
            </span>
            {state !== 'connecting' && (
              <button onClick={reconnectNow} className="shrink-0 rounded-lg px-2 py-1 font-semibold text-danger-hi active:bg-danger-line">
                Retry
              </button>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
