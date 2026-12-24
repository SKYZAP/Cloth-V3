import { useRef, type ReactNode, type RefObject } from 'react'
import clsx from 'clsx'
import { AnimatePresence } from 'motion/react'
import { ClockCountdown, X } from '@phosphor-icons/react'
import type { PendingNudge } from '@shared/types'
import { markdownFromPaste } from '@/lib/copy'
import { cyclesPermission } from '@/lib/permissions'
import { isMobile } from '@/lib/platform'
import type { QueuedMessage } from '@/lib/queue'
import type { StripTone } from '@/lib/strip'
import { useApp } from '@/lib/store'
import { PendingAttachments } from './Attachments'
import { AgentMenu, SlashMenu } from './Menus'
import { Pulse, TONE_EDGE } from './Pulse'
import { NudgeList, QueuedList } from './SendControls'
import { SkillText } from './slash'
import type { DraftState } from './useDraft'
import type { SuggestState } from './useSuggest'

export interface Chip {
  text: string
  label: string
  leave(): void
}

export function Composer({
  outer,
  box,
  suggest,
  tone,
  pulseRun,
  top,
  bar,
  line,
  chip,
  notice,
  placeholder,
  running,
  addLabel,
  waitingForYou,
  hasFolder,
  noVision,
  nudges,
  queued,
  onSend,
  onStop,
  onCycleMode,
  onRemoveNudge,
  onSendNow,
  onEditQueued,
  onRemoveQueued
}: {
  outer: RefObject<HTMLDivElement | null>
  box: DraftState
  suggest: SuggestState
  tone: StripTone
  pulseRun: string
  top: ReactNode
  bar: ReactNode
  line: ReactNode
  chip: Chip | null
  notice: ReactNode
  placeholder: string
  running: boolean
  addLabel: string
  waitingForYou: boolean
  hasFolder: boolean
  noVision: boolean
  nudges: PendingNudge[]
  queued: QueuedMessage[]
  onSend(later: boolean): void
  onStop(): void
  onCycleMode(): void
  onRemoveNudge(n: PendingNudge): void
  onSendNow(m: QueuedMessage): void
  onEditQueued(m: QueuedMessage): void
  onRemoveQueued(m: QueuedMessage): void
}) {
  const mirror = useRef<HTMLDivElement>(null)
  const lastEsc = useRef(0)
  const { draft, textarea } = box
  const pad = chip ? 'pl-2 pr-3.5' : 'px-3.5'
  const typed = !!draft.trim() || box.attachments.length > 0
  return (
    <div ref={outer} className="pointer-events-none absolute inset-x-0 bottom-0 z-20 bg-gradient-to-b from-transparent via-bg/90 via-30% to-bg pb-3 pt-10 has-[[role=dialog]]:z-40 has-[[role=listbox]]:z-40 has-[[role=menu]]:z-40 mobile:pb-1.5 mobile:pt-8">
      <div className="pointer-events-auto mx-auto w-[min(780px,var(--chat-col),calc(100%-48px))] mobile:w-[calc(100%-20px)]">
        {top}
        <div className={clsx('relative rounded-xl border bg-elev transition-colors duration-300', tone === 'idle' ? 'border-line-strong focus-within:border-tint/30' : TONE_EDGE[tone])}>
          <Pulse tone={tone} part="box" run={pulseRun} />
          <AnimatePresence>
            {suggest.slash && <SlashMenu key="slash" items={suggest.slashItems} index={suggest.slashIndex} query={suggest.slash.query} onPick={suggest.pickSlash} onHover={suggest.setSlashIndex} />}
            {suggest.mention && <AgentMenu key="mention" items={suggest.mentionItems} totalAgents={suggest.taggable.length} hasWorkspace={hasFolder} index={suggest.mentionIndex} query={suggest.mention.query} onPick={suggest.pickMention} onHover={suggest.setMentionIndex} />}
          </AnimatePresence>
          <NudgeList items={nudges} approving={waitingForYou} onRemove={onRemoveNudge} />
          <QueuedList items={queued} running={running} onSendNow={onSendNow} onEdit={onEditQueued} onRemove={onRemoveQueued} />
          <PendingAttachments items={box.attachments} onRemove={box.unattach} noVision={noVision} />
          {notice}
          <div className="flex items-start">
            {chip && (
              <span className="ml-3 mt-2.5 flex h-6 shrink-0 items-center gap-1 rounded-md border border-crimson-line bg-crimson-soft pl-2 pr-0.5 font-mono text-caption text-crimson-text">
                {chip.text}
                <button type="button" onClick={chip.leave} aria-label={chip.label} title={chip.label} className="flex h-5 w-5 items-center justify-center rounded outline-none hover:bg-tint/[0.08] focus-visible:ring-2 focus-visible:ring-crimson-line mobile:h-6 mobile:w-6">
                  <X size={11} />
                </button>
              </span>
            )}
            <div className="relative min-w-0 flex-1">
              {suggest.marked && (
                <div ref={mirror} aria-hidden="true" className={clsx('pointer-events-none absolute inset-0 overflow-hidden whitespace-pre-wrap break-words pb-2.5 pt-3 text-body leading-relaxed text-fg [scrollbar-gutter:stable]', pad)}>
                  <SkillText text={`${draft}\u200b`} known={suggest.known} agents={suggest.agentsBySlug} />
                </div>
              )}
              <textarea
                ref={textarea}
                rows={1}
                aria-label="Ask anything"
                value={draft}
                placeholder={placeholder}
                onScroll={(e) => mirror.current && (mirror.current.scrollTop = e.currentTarget.scrollTop)}
                onPaste={(e) => {
                  const files = [...e.clipboardData.files]
                  if (files.length) {
                    e.preventDefault()
                    void box.attach(files)
                    return
                  }
                  const markdown = markdownFromPaste(e.clipboardData.getData('text/plain'), e.clipboardData.getData('text/html'))
                  if (!markdown) return
                  e.preventDefault()
                  document.execCommand('insertText', false, markdown)
                }}
                onChange={(e) => {
                  box.setDraft(e.target.value)
                  suggest.detect(e.target.value, e.target.selectionStart)
                }}
                onSelect={(e) => suggest.onSelect(e.currentTarget)}
                onBlur={() => setTimeout(suggest.close, 120)}
                onKeyDown={(e) => {
                  if (suggest.onKey(e)) return
                  if (e.key === 'Escape' && running) {
                    const now = Date.now()
                    const twice = now - lastEsc.current < 450
                    lastEsc.current = twice ? 0 : now
                    if (!twice) return useApp.getState().toast('Press Esc again to stop', 'info')
                    e.preventDefault()
                    return onStop()
                  }
                  if (cyclesPermission(e, 'composer')) {
                    e.preventDefault()
                    return onCycleMode()
                  }
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && !isMobile) {
                    e.preventDefault()
                    onSend(e.altKey)
                  }
                }}
                className={clsx(
                  'relative block max-h-[220px] w-full resize-none bg-transparent pb-2.5 pt-3 text-body leading-relaxed text-fg outline-none [scrollbar-gutter:stable] placeholder:text-dim focus-visible:outline-none',
                  pad,
                  suggest.marked && 'text-transparent caret-fg'
                )}
              />
            </div>
          </div>
          {suggest.unknown.length > 0 && (
            <div className="truncate px-3.5 pb-1.5 text-caption text-dim" role="status">
              No skill called {suggest.unknown.join(', ')}. It will be sent as text.
            </div>
          )}
          {running && typed && (
            <div className="flex items-center gap-1 px-2.5 pb-1.5 text-caption">
              <button type="button" onClick={() => onSend(false)} className="rounded-md px-1.5 py-1 font-medium text-fg outline-none hover:bg-tint/[0.06] focus-visible:ring-2 focus-visible:ring-crimson-line mobile:min-h-9">
                {addLabel}
              </button>
              <button type="button" onClick={() => onSend(true)} title={isMobile ? undefined : 'Alt+Enter'} className="flex items-center gap-1 rounded-md px-1.5 py-1 text-muted outline-none hover:bg-tint/[0.06] hover:text-fg focus-visible:ring-2 focus-visible:ring-crimson-line mobile:min-h-9">
                <ClockCountdown size={13} /> Send when done
              </button>
            </div>
          )}
          <input
            ref={box.fileInput}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              void box.attach([...(e.target.files ?? [])])
              e.target.value = ''
            }}
          />
          {bar}
        </div>
        {line}
      </div>
    </div>
  )
}
