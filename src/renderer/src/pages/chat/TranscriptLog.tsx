import { useMemo, useState, type ComponentProps, type Dispatch, type MutableRefObject, type SetStateAction } from 'react'
import clsx from 'clsx'
import { AnimatePresence, motion } from 'motion/react'
import { Brain, CaretRight, NotePencil } from '@phosphor-icons/react'
import type { Agent, ApprovalDecision, ChatSession, ContextUsage, PendingApproval, PendingQuestion, Project, UiMessage } from '@shared/types'
import { CLOTH_LOOK } from '@shared/agent-look'
import { api } from '@/lib/api'
import { attempt } from '@/lib/store'
import { olderSwatchTraces } from '@/lib/activity'
import { LiveUsage } from '@/components/Activity'
import { AgentFace } from '@/components/AgentFace'
import { ApprovalCard } from '@/components/ApprovalCard'
import { DeniedNote } from '@/components/DeniedNote'
import { JobBranchPanel, JobReportsLine } from '@/components/JobLine'
import { QuestionCard } from '@/components/QuestionCard'
import { StageDivider } from './Workflow'
import { StuckCard } from './StuckCard'
import { SquadRoom } from './SquadRoom'
import { PlanApprovalLine } from './PlanCard'
import { AssistantTurn, liveUsage, OlderSwatches, SummaryDivider, UserBubble, WritingLine } from './Transcript'
import { ENTER } from './state'
import { NewChat, type NewChatActions } from './NewChat'

export interface TranscriptActions {
  regenerate(id: string): void
  editAndResend(m: UiMessage): void
  forkFrom(id: string): void
  undo(toolCallId: string): Promise<void>
  answerRound(text: string): Promise<void>
  approveStage(): Promise<void>
  reviseStage(): void
  fixFindings(text: string): Promise<void>
}

export interface TranscriptLogProps {
  session: ChatSession
  project: Project | null
  agent: Agent | null
  hasKnowledge: boolean
  running: boolean
  messages: UiMessage[]
  archived: UiMessage[]
  live: UiMessage[]
  waiting: boolean
  compacting: boolean
  approvals: PendingApproval[]
  questions: PendingQuestion[]
  awaiting: Set<string>
  usage: ContextUsage | null
  showBar: boolean
  showArchived: boolean
  setShowArchived: Dispatch<SetStateAction<boolean>>
  altVersions: Record<string, { versions: UiMessage[]; index: number }>
  setAltVersions: Dispatch<SetStateAction<Record<string, { versions: UiMessage[]; index: number }>>>
  initialIds: MutableRefObject<Set<string> | null>
  squadRoom: ComponentProps<typeof SquadRoom>['room'] | null
  specDocs: NonNullable<ComponentProps<typeof AssistantTurn>['workflow']>['docs']
  turnActions: TranscriptActions
  decide(a: PendingApproval, decision: ApprovalDecision, reason?: string): Promise<void>
  send(text: string): Promise<void>
  newChat: NewChatActions
}

export function TranscriptLog({
  session,
  agent,
  running,
  messages,
  archived,
  live,
  waiting,
  compacting,
  approvals,
  questions,
  awaiting,
  usage,
  showBar,
  showArchived,
  setShowArchived,
  altVersions,
  setAltVersions,
  initialIds,
  squadRoom,
  specDocs,
  turnActions,
  decide,
  newChat
}: TranscriptLogProps) {
  const [denied, setDenied] = useState<{ kind: PendingApproval['kind']; after: string } | null>(null)
  const lastUser = live.findLast((m) => m.role === 'user')?.id ?? ''
  const startedAt = live.findLastIndex((m) => m.workflowStage === 'grill')
  const flow = session.workflow
  const specReady = !!live.at(-1)?.blocks.some((b) => b.type === 'tool' && !!b.trace.stageGate)
  const settle = async (a: PendingApproval, d: ApprovalDecision, reason?: string) => {
    await decide(a, d, reason)
    setDenied(d === 'deny' ? { kind: a.kind, after: lastUser } : null)
  }
  const olderSwatches = useMemo(() => olderSwatchTraces([...archived, ...live]), [archived, live])
  return (
    <OlderSwatches.Provider value={olderSwatches}>
    <div
      role="log"
      aria-label="Conversation"
      aria-live="polite"
      aria-busy={running}
      className={clsx(
        'mx-auto w-[min(var(--chat-col),calc(100%-48px))] pt-6 mobile:w-[calc(100%-28px)] mobile:pt-4',
        showBar ? 'pb-[300px] mobile:pb-[240px]' : 'pb-[250px] mobile:pb-[190px]'
      )}
    >
      {squadRoom && session.workflow && <SquadRoom room={squadRoom} flow={session.workflow} />}
      {!messages.length && !running && !session.preview && <NewChat session={session} agent={agent} actions={newChat} />}
      {archived.length > 0 && (
        <div className="mb-6">
          <button
            onClick={() => setShowArchived(!showArchived)}
            className="mx-auto flex items-center gap-1.5 rounded-full border border-line px-3 py-1 text-caption text-dim transition-colors hover:border-line-strong hover:text-muted"
          >
            <CaretRight size={11} className={clsx('transition-transform', showArchived && 'rotate-90')} />
            {showArchived ? 'Hide' : 'Show'} {archived.length} earlier message{archived.length === 1 ? '' : 's'}
          </button>
          {showArchived && (
            <div className="mt-6 opacity-55">
              {archived.map((m) =>
                m.role === 'user' ? (
                  <UserBubble key={m.id} message={m} fresh={false} />
                ) : (
                  <AssistantTurn key={m.id} message={m} fresh={false} streaming={false} onRegenerate={() => undefined} awaiting={awaiting} />
                )
              )}
            </div>
          )}
        </div>
      )}
      <LiveUsage.Provider value={running ? liveUsage(live.at(-1), usage?.cost ?? 0) : null}>
        {live.map((m, i) => {
          const fresh = !!initialIds.current && !initialIds.current.has(m.id)
          const isTail = i === live.length - 1
          const offscreenOpt = !isTail && !fresh ? { contentVisibility: 'auto' as const, containIntrinsicSize: 'auto 180px' } : undefined
          return m.role === 'user' ? (
            <div key={m.id} style={offscreenOpt}>
              {m.summary !== undefined && !m.workflowStage && <SummaryDivider summary={m.summary} />}
              {m.workflowStage ? (
                <StageDivider message={m} fresh={fresh} steps={flow && i === startedAt ? { flow, running, specReady } : undefined} />
              ) : m.jobReports ? (
                <JobReportsLine message={m} fresh={fresh} />
              ) : m.planApproval ? (
                <PlanApprovalLine message={m} fresh={fresh} />
              ) : (
                <UserBubble message={m} fresh={fresh} onEdit={running ? undefined : () => turnActions.editAndResend(m)} onFork={() => turnActions.forkFrom(m.id)} />
              )}
            </div>
          ) : (
            (() => {
              const prevUser = live[i - 1]?.role === 'user' ? live[i - 1] : undefined
              const alt = prevUser ? altVersions[prevUser.id] : undefined
              const shownMsg = !running && alt && alt.versions.length > 1 ? (alt.versions[alt.index] ?? m) : m
              const version =
                !running && alt && alt.versions.length > 1 && prevUser
                  ? {
                      index: alt.index,
                      total: alt.versions.length,
                      onSelect: (nextIdx: number) =>
                        setAltVersions((prev) => {
                          const cur = prev[prevUser.id]
                          return cur ? { ...prev, [prevUser.id]: { ...cur, index: nextIdx } } : prev
                        })
                    }
                  : undefined
              return (
                <div key={m.id} style={offscreenOpt}>
                  <AssistantTurn
                    message={shownMsg}
                    invoked={prevUser?.skills}
                    tagged={prevUser?.agents}
                    fresh={fresh}
                    streaming={running && isTail}
                    onRegenerate={() => turnActions.regenerate(m.id)}
                    awaiting={awaiting}
                    model={!running && isTail ? session.model : undefined}
                    onUndo={running || m.archived ? undefined : turnActions.undo}
                    version={version}
                    workflow={{
                      actionable: !running && isTail && !!session.workflow && session.workflow.stage !== 'done',
                      onAnswer: turnActions.answerRound,
                      onApprove: turnActions.approveStage,
                      onRevise: turnActions.reviseStage,
                      onFix: turnActions.fixFindings,
                      flow: session.workflow,
                      docs: specDocs
                    }}
                  />
                </div>
              )
            })()
          )
        })}
        {session.origin?.kind === 'job' && session.worktree && <JobBranchPanel chatId={session.id} />}
        <AnimatePresence>
          {approvals.map((a) => (
            <ApprovalCard key={a.id} approval={a} permissions={session.permissions} onDecide={(d, reason) => settle(a, d, reason)} />
          ))}
          {denied && denied.after === lastUser && !approvals.length && <DeniedNote key="denied" sessionId={session.id} kind={denied.kind} onClose={() => setDenied(null)} />}
          {questions.map((q) => (
            <QuestionCard key={q.id} question={q} onAnswer={(answer) => attempt(() => api.chat.answerQuestion(q.id, answer)).then(() => undefined)} />
          ))}
        </AnimatePresence>
        <AnimatePresence>
          {compacting && (
            <motion.div key="compacting" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="mb-9 flex items-center justify-center gap-2 text-ui text-dim">
              <NotePencil size={14} />
              <span className="shimmer-text">Summarising earlier conversation</span>
            </motion.div>
          )}
        </AnimatePresence>
        <AnimatePresence>
          {waiting && (
            <motion.div key="thinking" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={ENTER} className="mb-9 grid grid-cols-[28px_1fr] gap-4">
              <AgentFace look={CLOTH_LOOK} size={28} mood="working" />
              <div className="flex items-center gap-2 pt-1 text-ui text-dim">
                <Brain size={14} />
                <span className="shimmer-text">Thinking</span>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
        {running && <WritingLine tail={live.at(-1)} />}
        <StuckCard sessionId={session.id} running={running} />
      </LiveUsage.Provider>
    </div>
    </OlderSwatches.Provider>
  )
}
