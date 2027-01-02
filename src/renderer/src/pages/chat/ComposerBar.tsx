import { useState } from 'react'
import clsx from 'clsx'
import { ArrowUp, CaretDown, Plus, Stop } from '@phosphor-icons/react'
import type { ChatSession, ContextUsage } from '@shared/types'
import { ContextMeter } from '@/components/Planning'
import { folderName } from '@/lib/folders'
import { spent } from '@/lib/format'
import { accessLevel, accessOf, chatModeInfo, type Access, type ChatMode } from '@/lib/permissions'
import { isMobile } from '@/lib/platform'
import { ACCESS_SHIELD, MODE_ICON, ModeMenu, PermissionsMenu, PlusMenu } from './BarMenus'
import { ComposerPopover } from './StatusLine'
import { STAGE_LABEL } from '@/lib/stageGate'

const CONTROL = 'flex h-[34px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border text-ui font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-crimson-line'

export function ComposerBar({
  session,
  mode,
  running,
  usage,
  compacting,
  attached,
  canSend,
  onMode,
  onUpdate,
  autonomous,
  onStopForApprovals,
  onDocs,
  onFiles,
  onFolder,
  onSkills,
  onAgents,
  onCompact,
  onStrip,
  onSend,
  onStop
}: {
  session: ChatSession
  mode: ChatMode
  running: boolean
  usage: ContextUsage | null
  compacting: boolean
  attached: number
  canSend: boolean
  onMode(m: ChatMode): void
  onUpdate(p: Partial<ChatSession>): Promise<void>
  autonomous: boolean
  onStopForApprovals(): void
  onDocs(): void
  onFiles(): void
  onFolder(): void
  onSkills(): void
  onAgents(): void
  onCompact(): void
  onStrip(): void
  onSend(): void
  onStop(): void
}) {
  const access = autonomous ? 'auto' : accessOf(session)
  const flow = session.workflow && session.workflow.stage !== 'done' ? session.workflow : null
  const ModeIcon = MODE_ICON[mode]
  const Shield = ACCESS_SHIELD[access]
  const [menu, setMenu] = useState<string | null>(null)
  const bind = (id: string) => ({ open: menu === id, onOpen: (on: boolean) => setMenu(on ? id : null) })
  const pickAccess = (next: Access) => {
    if (autonomous && next === 'manual') onStopForApprovals()
    if (next !== accessOf(session)) void onUpdate(session.permissions === 'plan' ? { access: next } : { permissions: next })
  }
  return (
    <div className="@container px-2.5 pb-2.5">
      <div className="flex items-center gap-1 @[440px]:gap-1.5">
        <ComposerPopover
          {...bind('plus')}
          width={300}
          sheetTitle="Add"
          role="menu"
          trigger={(open, toggle) => (
            <button type="button" onClick={toggle} aria-haspopup="menu" aria-expanded={open} aria-label="Add files, folders and more" title="Add files, folders and more" className={clsx(CONTROL, 'relative w-[34px] justify-center border-line-strong text-muted hover:bg-tint/[0.06] hover:text-fg', open && 'bg-tint/[0.08] text-fg')}>
              <Plus size={16} />
              {attached > 0 && <span className="absolute -right-1 -top-1 min-w-4 rounded-full bg-crimson px-1 text-center text-[10px] font-semibold leading-4 text-white">{attached}</span>}
            </button>
          )}
        >
          {(close) => {
            const run = (fn: () => void) => () => {
              close()
              fn()
            }
            return <PlusMenu folder={folderName(session.worktree?.origin ?? session.workspace)} hasFolder={!!session.workspace} onFiles={run(onFiles)} onFolder={run(onFolder)} onSkills={run(onSkills)} onAgents={run(onAgents)} />
          }}
        </ComposerPopover>

        <ComposerPopover
          {...bind('mode')}
          className="min-w-0"
          width={280}
          sheetTitle="Mode"
          role="menu"
          trigger={(open, toggle) => (
            <button type="button" onClick={toggle} aria-haspopup="menu" aria-expanded={open} aria-label={`Mode: ${chatModeInfo(mode).name}`} title={isMobile ? undefined : 'Shift+Tab switches Chat and Plan'} className={clsx(CONTROL, 'max-w-full border-crimson-text bg-crimson-soft px-2.5 text-fg hover:bg-crimson/20')}>
              <ModeIcon size={15} className="hidden shrink-0 text-crimson-text @[440px]:block" />
              <span className="min-w-0 truncate">{chatModeInfo(mode).name}</span>
              <CaretDown size={11} className="hidden shrink-0 text-muted @[440px]:block" />
            </button>
          )}
        >
          {(close) => <ModeMenu value={mode} hasFolder={!!session.workspace} stage={flow ? STAGE_LABEL[flow.stage] : null} onPick={(m) => (close(), onMode(m))} onDocs={() => (close(), onDocs())} />}
        </ComposerPopover>

        <ComposerPopover
          {...bind('permissions')}
          width={320}
          sheetTitle="Permissions"
          role="menu"
          trigger={(open, toggle) => (
            <button
              type="button"
              onClick={toggle}
              aria-haspopup="menu"
              aria-expanded={open}
              aria-label={`Permissions: ${accessLevel(access).name}${session.privateChat ? ', private chat' : ''}`}
              title={`Permissions: ${accessLevel(access).name}${session.privateChat ? ', private chat' : ''}`}
              className={clsx(CONTROL, 'px-2.5 text-fg', access === 'auto' ? 'border-ok bg-ok/10 hover:bg-ok/20' : 'border-muted bg-hover hover:border-fg')}
            >
              <Shield size={15} weight={access === 'auto' ? 'fill' : 'regular'} className={clsx('hidden shrink-0 @[440px]:block', access === 'auto' ? 'text-ok' : 'text-muted')} />
              <span>{accessLevel(access).name}</span>
              {session.privateChat && <span className="hidden text-muted @[520px]:inline">, private</span>}
              <CaretDown size={11} className="hidden shrink-0 text-muted @[440px]:block" />
            </button>
          )}
        >
          {(close) => <PermissionsMenu value={access} planning={mode === 'plan'} privateChat={!!session.privateChat} running={running} onPick={(a) => (close(), pickAccess(a))} onPrivate={(on) => void onUpdate({ privateChat: on })} />}
        </ComposerPopover>

        <div className="min-w-0 flex-1" />
        {usage && (
          <span
            data-chat-cost=""
            title={usage.cost > 0 ? 'Spent in this chat, with agents it handed work to' : 'Nothing spent in this chat, or its model has no price'}
            className="hidden shrink-0 font-mono text-caption tabular-nums text-dim @[320px]:inline"
          >
            <span className="sr-only">Spent in this chat: </span>
            {spent(usage.cost)}
          </span>
        )}
        <ContextMeter usage={usage} busy={compacting} onCompact={onCompact} onStrip={onStrip} />
        <button
          type="button"
          onClick={running ? onStop : onSend}
          disabled={!running && !canSend}
          aria-label={running ? 'Stop' : 'Send'}
          title={running ? (isMobile ? 'Stop' : 'Stop (Esc twice)') : isMobile ? 'Send' : 'Send (Enter). Shift+Enter for a new line'}
          className="flex h-[34px] w-[76px] shrink-0 items-center justify-center gap-1.5 rounded-lg bg-crimson text-ui font-semibold text-white outline-none transition-colors hover:bg-crimson-hi focus-visible:ring-2 focus-visible:ring-crimson-text focus-visible:ring-offset-2 focus-visible:ring-offset-elev disabled:bg-elev-2 disabled:text-dim"
        >
          {running ? <Stop size={12} weight="fill" /> : <ArrowUp size={14} weight="bold" />}
          {running ? 'Stop' : 'Send'}
        </button>
      </div>
    </div>
  )
}
