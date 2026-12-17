import { memo, useMemo, useState } from 'react'
import clsx from 'clsx'
import { AnimatePresence, motion } from 'motion/react'
import { ArrowClockwise, Books, CaretLeft, CaretRight, Check, ChatCircleDots, Copy, GitFork, NotePencil, PencilSimple } from '@phosphor-icons/react'
import type { Agent, ChatSession, Project, PlanProposal, RagHit, SpecWorkflow, UiBlock, UiMessage, UiUsage } from '@shared/types'
import { useApp } from '@/lib/store'
import { copyMarkdown, joinText } from '@/lib/copy'
import { Markdown } from '@/components/Markdown'
import { ReferenceCard, ToolTraceCard } from '@/components/ToolTrace'
import { SwatchBlock } from '@/components/SwatchBlock'
import { ActivityGroup, ChangedFiles, PhaseDot, UsageNote } from '@/components/Activity'
import { useSince } from '@/lib/since'
import { AgentRunLine } from '@/components/AgentRun'
import { BackgroundJobLine, JobBriefNote } from '@/components/JobLine'
import { groupTurn, planRun } from '@/lib/activity'
import { RunCard } from '@/components/RunCard'
import { Tooltip } from '@/components/Tooltip'
import { Logo } from '@/components/Logo'
import { formatCost, formatTokens } from '@/lib/format'
import { agentCost } from '@/lib/agentCost'
import { SentAttachments } from './Attachments'
import { OpenSpecStepCard } from './OpenSpec'
import { PlanCard } from './PlanCard'
import { RoundCard, StageGateCard } from './Workflow'
import { agentSlug, invokedSkills, SkillToken } from './slash'
import { AgentFace } from '@/components/AgentFace'
import { CLOTH_LOOK } from '@shared/agent-look'
import { CITATION, ENTER } from './state'

export function Welcome({ onPick, session, project, agent, hasKnowledge }: { onPick(t: string): void; session: ChatSession; project: Project | null; agent: Agent | null; hasKnowledge: boolean }) {
  const folder = session.workspace?.split(/[\\/]/).pop()
  const writes = session.fileAccess === 'write' || !!session.container
  const prompts = folder
    ? [
        `Give me a tour of ${folder}: what it does and how it is organised`,
        writes ? `Find a bug or rough edge in ${folder} and fix it` : `Review ${folder} for bugs and risky code`,
        project ? `What should we work on next in ${project.name}?` : hasKnowledge ? 'Search my knowledge base for what relates to this project' : `Suggest three improvements for ${folder}, smallest first`
      ]
    : [
        hasKnowledge ? 'Search my knowledge base and summarise the key ideas' : 'Explain the difference between BM25 and dense retrieval',
        project ? `Help me plan the next step for ${project.name} — ask me questions first` : 'Which skills do I have, and when should I use each?',
        'Draft a TypeScript function that debounces async calls, with tests'
      ]
  return (
    <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={ENTER} className="flex flex-col items-center pt-16 text-center">
      <Logo size={40} />
      <div className="mt-5 text-title font-semibold tracking-tight [text-wrap:balance]">{agent ? agent.name : project ? project.name : folder ? `Working in ${folder}` : 'What are we building?'}</div>
      {agent?.purpose && <div className="mt-1 max-w-md text-ui text-muted [text-wrap:balance]">{agent.purpose}</div>}
      <div className="mt-8 grid w-full max-w-xl gap-2">
        {prompts.map((p, i) => (
          <motion.button
            key={p}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ ...ENTER, delay: 0.08 + i * 0.06 }}
            whileHover={{ x: 3 }}
            onClick={() => onPick(p)}
            className="flex items-center gap-2.5 rounded-[14px] border border-line bg-panel px-4 py-3 text-left text-ui text-muted transition-colors hover:border-crimson-line hover:text-fg"
          >
            <ChatCircleDots size={16} className="shrink-0 text-dim" />
            {p}
          </motion.button>
        ))}
      </div>
    </motion.div>
  )
}

const enterProps = (fresh: boolean) =>
  fresh ? { initial: { opacity: 0, y: 10 }, animate: { opacity: 1, y: 0 }, transition: ENTER } : { initial: false as const }

export const UserBubble = memo(
  function UserBubble({
    message,
    fresh,
    onEdit,
    onFork
  }: {
    message: UiMessage
    fresh: boolean
    onEdit?(): void
    onFork?(): void
  }) {
  const text = useMemo(() => message.blocks.map((b) => (b.type === 'text' ? b.text : '')).join(''), [message.blocks])
  const used = useMemo(() => new Set(message.skills ?? []), [message.skills])
  const agents = useMemo(() => new Map((message.agents ?? []).map((n) => [agentSlug(n), n] as const)), [message.agents])
  // Messages from before skills were written inline carry them only as a list: show those first.
  const leading = useMemo(() => (message.skills ?? []).filter((n) => !invokedSkills(text, used).includes(n)), [message.skills, text, used])
  const tags = useMemo(() => ({ skills: new Set([...used].map((n) => n.toLowerCase())), agents }), [used, agents])
  const [copied, setCopied] = useState(false)
  return (
    <motion.div {...enterProps(fresh)} className="group relative mb-9 flex flex-col items-end gap-1.5">
      {message.jobFrom && <JobBriefNote from={message.jobFrom} />}
      {message.attachments?.length ? <SentAttachments items={message.attachments} /> : null}
      {(text.trim() || leading.length > 0) && (
        // Written in Markdown like a reply (headings, lists, code, links), with the line breaks as typed.
        <div className="selectable min-w-0 max-w-[78%] mobile:max-w-[86%] rounded-[20px] rounded-br-md border border-line bg-elev-2 px-4 py-[11px] text-body leading-relaxed">
          {leading.length > 0 && (
            <div className="mb-1">
              {leading.map((n) => (
                <span key={n}>
                  <SkillToken name={n} />{' '}
                </span>
              ))}
            </div>
          )}
          <Markdown text={text} user={tags} />
        </div>
      )}
      {text.trim() && (
        <div className="absolute -bottom-8 right-0 flex items-center gap-0.5 opacity-0 transition-opacity duration-200 focus-within:opacity-100 group-hover:opacity-100 mobile:opacity-100">
          {onEdit && (
            <Tooltip content="Edit & resend">
              <button
                aria-label="Edit and resend message"
                className="flex h-7 w-7 items-center justify-center rounded-lg text-dim transition-colors hover:bg-elev-2 hover:text-fg"
                onClick={onEdit}
              >
                <PencilSimple size={15} />
              </button>
            </Tooltip>
          )}
          {onFork && (
            <Tooltip content="Fork from here">
              <button
                aria-label="Fork chat from this message"
                className="flex h-7 w-7 items-center justify-center rounded-lg text-dim transition-colors hover:bg-elev-2 hover:text-fg"
                onClick={onFork}
              >
                <GitFork size={15} />
              </button>
            </Tooltip>
          )}
          <Tooltip content={copied ? 'Copied' : 'Copy'}>
            <button
              aria-label="Copy message"
              className="flex h-7 w-7 items-center justify-center rounded-lg text-dim transition-colors hover:bg-elev-2 hover:text-fg"
              onClick={() => {
                void copyMarkdown(text)
                setCopied(true)
                setTimeout(() => setCopied(false), 1200)
              }}
            >
              {copied ? <Check size={15} className="text-ok" /> : <Copy size={15} />}
            </button>
          </Tooltip>
        </div>
      )}
    </motion.div>
  )
},
  (a, b) => a.message === b.message && a.fresh === b.fresh && !!a.onEdit === !!b.onEdit && !!a.onFork === !!b.onFork
)

/**
 * A turn re-renders only when what it shows changes: its handlers come from the chat's stable turn actions (onRegenerate
 * is a fresh arrow each time, but always for the same message), so they are left out of the comparison.
 */
export const AssistantTurn = memo(
  AssistantTurnView,
  (a, b) =>
    a.message === b.message &&
    a.fresh === b.fresh &&
    a.streaming === b.streaming &&
    a.invoked === b.invoked &&
    a.tagged === b.tagged &&
    a.awaiting === b.awaiting &&
    !!a.onUndo === !!b.onUndo &&
    a.plan?.actionable === b.plan?.actionable &&
    a.workflow?.actionable === b.workflow?.actionable &&
    a.workflow?.flow === b.workflow?.flow &&
    a.workflow?.docs === b.workflow?.docs &&
    a.version?.index === b.version?.index &&
    a.version?.total === b.version?.total
)

function AssistantTurnView({
  message,
  invoked,
  tagged,
  streaming,
  fresh,
  onRegenerate,
  awaiting,
  onUndo,
  version,
  plan,
  workflow
}: {
  message: UiMessage
  /** Skills the user's message invoked with /name. */
  invoked?: string[]
  /** Saved agents the user's message tagged with @name. */
  tagged?: string[]
  streaming: boolean
  fresh: boolean
  onRegenerate(): void
  awaiting: Set<string>
  onUndo?(toolCallId: string): Promise<void>
  /** Alternative regenerated replies for this turn. */
  version?: { index: number; total: number; onSelect(i: number): void }
  /** A plan this turn presented: whether it can still be approved, and what its buttons do. */
  plan?: { actionable: boolean; onApprove(mode: 'auto' | 'manual'): Promise<void>; onRevise(): void }
  /** Spec → Ship: whether this turn's latest round or gate can still be answered, and what its buttons do. */
  workflow?: { actionable: boolean; onAnswer(text: string): Promise<void>; onApprove(): Promise<void>; onRevise(): void; onFix?(text: string): Promise<void>; flow?: SpecWorkflow | null; onAutoContinue?(on: boolean): void; docs?: { sessionId: string; slug: string | null; version: number; active: ReadonlySet<string>; finished: ReadonlySet<string> } }
}) {
  const [showSources, setShowSources] = useState(false)
  const [copied, setCopied] = useState(false)
  const all = useMemo<UiBlock[]>(
    () => [
      ...(invoked ?? []).map((name): UiBlock => ({ type: 'tool', trace: { id: `${message.id}:skill:${name}`, name: 'skill_use', args: { name }, status: 'ok', result: `Loaded with /${name} for this message.`, durationMs: null, references: [] } })),
      ...(tagged ?? []).map((name): UiBlock => ({ type: 'tool', trace: { id: `${message.id}:agent:${name}`, name: 'agent_mention', args: { name }, status: 'ok', result: `Tagged with @${agentSlug(name)}: this message is handed to the ${name} agent.`, durationMs: null, references: [] } })),
      ...message.blocks
    ],
    [invoked, tagged, message.blocks, message.id]
  )
  // Citations [n] refer to the most recent search before each text block.
  const blocks = useMemo(() => {
    let refs: RagHit[] = []
    return all.map((b) => {
      if (b.type === 'tool' && b.trace.references.length) refs = b.trace.references
      return { block: b, refs }
    })
  }, [all])
  // Sources: only the results the reply cites as [n] (each [n] means the nth hit of the search before that text), in citation order.
  const cited = useMemo(() => {
    const seen = new Map<string, { hit: RagHit; n: number }>()
    for (const { block, refs } of blocks) {
      if (block.type !== 'text' || !refs.length) continue
      for (const m of block.text.matchAll(CITATION)) {
        const n = Number(m[1])
        const hit = refs[n - 1]
        if (hit && !seen.has(hit.chunkId)) seen.set(hit.chunkId, { hit, n })
      }
    }
    return [...seen.values()]
  }, [blocks])
  const text = joinText(message.blocks)
  const lastTextIdx = all.map((b) => b.type).lastIndexOf('text')
  const lastTodoIdx = all.map((b) => (b.type === 'tool' && b.trace.name === 'todo_write' ? 't' : '')).lastIndexOf('t')
  // Only the latest plan in a turn can be approved.
  const lastPlanIdx = all.map((b) => (b.type === 'tool' && b.trace.plan ? 'p' : '')).lastIndexOf('p')
  // Likewise only the latest grilling round or stage gate.
  const lastFlowIdx = all.map((b) => (b.type === 'tool' && (b.trace.questions || b.trace.stageGate) ? 'f' : '')).lastIndexOf('f')
  // Thinking and tool calls between pieces of the reply fold into one activity line. Plan updates other
  // than the latest are dropped (the plan panel shows the plan); images and questions keep their own cards; subagent runs show as agent lines.
  // A turn that keeps a todo list shows as its plan, with the work done for each step under it (RunCard).
  const run = useMemo(() => planRun(all, lastTodoIdx), [all, lastTodoIdx])
  const items = useMemo(() => groupTurn(all, lastTodoIdx, run), [all, lastTodoIdx, run])
  const traces = useMemo(() => all.flatMap((b) => (b.type === 'tool' ? [b.trace] : [])), [all])

  const own = message.usage?.cost ?? 0
  const agents = useMemo(() => agentCost(message), [message])

  return (
    <motion.div {...enterProps(fresh)} className="group mb-9 grid grid-cols-[28px_1fr] gap-4 mobile:mb-7 mobile:grid-cols-1">
      <div className="mt-0.5 mobile:hidden">
        <AgentFace look={CLOTH_LOOK} size={28} mood={streaming ? 'working' : 'idle'} />
      </div>
      <div className="min-w-0">
        {items.map((item, n) => {
          if (item.kind === 'group')
            return <ActivityGroup key={item.key} blocks={item.indices.map((j) => all[j])} live={streaming && n === items.length - 1} fresh={fresh} awaiting={awaiting} onUndo={onUndo} />
          if (item.kind === 'run') return <RunCard key={item.key} plan={item.plan} blocks={all} live={streaming} fresh={fresh} awaiting={awaiting} onUndo={onUndo} />
          const i = item.i
          const { block, refs } = blocks[i]
          if (block.type === 'thinking') return null
          if (block.type === 'tool' && block.trace.plan) {
            const p: PlanProposal = block.trace.plan
            return <PlanCard key={block.trace.id} plan={p} actionable={!!plan?.actionable && i === lastPlanIdx} onApprove={(mode) => plan?.onApprove(mode) ?? Promise.resolve()} onRevise={() => plan?.onRevise()} />
          }
          if (block.type === 'tool' && block.trace.questions)
            return <RoundCard key={block.trace.id} round={block.trace.questions} actionable={!!workflow?.actionable && i === lastFlowIdx} onAnswer={(t) => workflow?.onAnswer(t) ?? Promise.resolve()} />
          if (block.type === 'tool' && block.trace.stageGate)
            return <StageGateCard key={block.trace.id} gate={block.trace.stageGate} actionable={!!workflow?.actionable && i === lastFlowIdx} onApprove={() => workflow?.onApprove() ?? Promise.resolve()} onRevise={() => workflow?.onRevise()} onFix={workflow?.onFix} flow={workflow?.flow} onAutoContinue={workflow?.onAutoContinue} docs={workflow?.docs} />
          if (block.type === 'tool' && block.trace.openspecStep) return <OpenSpecStepCard key={block.trace.id} trace={block.trace} fresh={fresh} />
          // A published swatch shows as itself (the tool row stays while it runs, or if it failed).
          if (block.type === 'tool' && block.trace.swatch && block.trace.status !== 'error') return <SwatchBlock key={block.trace.id} swatch={block.trace.swatch} />
          if (block.type === 'tool' && block.trace.subagent) return block.trace.subagent.chatId ? <BackgroundJobLine key={block.trace.id} trace={block.trace} fresh={fresh} /> : <AgentRunLine key={block.trace.id} trace={block.trace} fresh={fresh} awaiting={awaiting} onUndo={onUndo} />
          if (block.type === 'tool') return <ToolTraceCard key={block.trace.id} trace={block.trace} fresh={fresh} awaiting={awaiting.has(block.trace.id)} onUndo={onUndo} superseded={block.trace.name === 'todo_write' && i !== lastTodoIdx} />
          return <Markdown key={i} text={block.text} references={refs} streaming={streaming && i === lastTextIdx && i === all.length - 1} className="mb-1" />
        })}
        {!streaming && <ChangedFiles traces={traces} onUndo={onUndo} />}
        {message.error && (
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-danger-line bg-danger-soft px-3 py-2 text-caption text-danger-hi">
            <span className="min-w-0 flex-1 break-words">{message.error}</span>
            {!streaming && (
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={onRegenerate}
                  className="flex items-center gap-1 rounded-md border border-danger-line bg-bg/40 px-2 py-0.5 text-caption font-medium text-danger-hi transition-colors hover:bg-bg/70"
                >
                  <ArrowClockwise size={12} /> Retry
                </button>
                <button
                  type="button"
                  onClick={() => useApp.getState().setPaletteOpen(true, 'Switch model: ')}
                  className="rounded-md border border-line bg-bg/40 px-2 py-0.5 text-caption font-medium text-fg transition-colors hover:bg-bg/70"
                >
                  Switch model
                </button>
                <button
                  type="button"
                  onClick={() => useApp.getState().setPage('providers')}
                  className="rounded-md px-2 py-0.5 text-caption text-muted transition-colors hover:bg-bg/40 hover:text-fg"
                >
                  Models
                </button>
              </div>
            )}
          </div>
        )}
        {!streaming && (
          <motion.div initial={fresh ? { opacity: 0 } : false} animate={{ opacity: 1 }} transition={{ duration: 0.4 }} className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-caption text-dim [&>*]:whitespace-nowrap">
            {version && version.total > 1 && (
              <span className="inline-flex items-center gap-0.5 rounded-md border border-line bg-elev px-1 py-0.5 font-mono text-micro tabular-nums text-muted">
                <button
                  type="button"
                  disabled={version.index <= 0}
                  onClick={() => version.onSelect(version.index - 1)}
                  aria-label="Previous reply version"
                  className="flex h-4 w-4 items-center justify-center rounded hover:bg-elev-2 hover:text-fg disabled:opacity-35"
                >
                  <CaretLeft size={10} />
                </button>
                <span className="px-0.5">
                  {version.index + 1}/{version.total}
                </span>
                <button
                  type="button"
                  disabled={version.index >= version.total - 1}
                  onClick={() => version.onSelect(version.index + 1)}
                  aria-label="Next reply version"
                  className="flex h-4 w-4 items-center justify-center rounded hover:bg-elev-2 hover:text-fg disabled:opacity-35"
                >
                  <CaretRight size={10} />
                </button>
              </span>
            )}
            {message.model && <span className="min-w-0 max-w-full truncate">{message.model}</span>}
            {message.usage && message.usage.input + message.usage.output > 0 && <TokenCounts usage={message.usage} />}
            {own + agents > 0 && (
              <span title={agents > 0 ? `This reply ${formatCost(own)}, plus ${formatCost(agents)} for agents it handed work to` : 'Cost of this reply'}>{formatCost(own + agents)}</span>
            )}
            {cited.length > 0 && (
              <button onClick={() => setShowSources(!showSources)} className="flex items-center gap-1 text-muted transition-colors hover:text-fg">
                <Books size={13} /> {cited.length} source{cited.length === 1 ? '' : 's'}
                <motion.span animate={{ rotate: showSources ? 90 : 0 }} className="flex">
                  <CaretRight size={11} />
                </motion.span>
              </button>
            )}
            <div className="ml-auto flex gap-0.5 opacity-0 transition-opacity duration-200 focus-within:opacity-100 group-hover:opacity-100 mobile:opacity-100">
              <Tooltip content={copied ? 'Copied' : 'Copy'}>
                <button
                  aria-label={copied ? 'Copied' : 'Copy reply'}
                  className="flex h-7 w-7 items-center justify-center rounded-lg text-dim transition-colors hover:bg-elev-2 hover:text-fg"
                  onClick={() => {
                    void copyMarkdown(text)
                    setCopied(true)
                    setTimeout(() => setCopied(false), 1200)
                  }}
                >
                  {copied ? <Check size={15} className="text-ok" /> : <Copy size={15} />}
                </button>
              </Tooltip>
              <Tooltip content="Regenerate">
                <button aria-label="Regenerate reply" className="flex h-7 w-7 items-center justify-center rounded-lg text-dim transition-colors hover:bg-elev-2 hover:text-fg" onClick={onRegenerate}>
                  <ArrowClockwise size={15} />
                </button>
              </Tooltip>
            </div>
          </motion.div>
        )}
        <AnimatePresence initial={false}>
          {showSources && (
            <motion.div key="sources" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ type: 'spring', stiffness: 260, damping: 30 }} className="overflow-hidden">
              <div className="grid gap-1.5 pt-2">
                {cited.map(({ hit, n }) => (
                  <ReferenceCard key={hit.chunkId} hit={hit} n={n} />
                ))}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </motion.div>
  )
}

/** Tokens read and written by one reply; read counts cached input too. */
function TokenCounts({ usage }: { usage: UiUsage }) {
  const cached = usage.cached ?? 0
  const read = usage.input + cached
  const title = `${read.toLocaleString()} tokens read${cached ? ` (${usage.input.toLocaleString()} new, ${cached.toLocaleString()} cached)` : ''} · ${usage.output.toLocaleString()} written`
  const speed = usage.genMs && usage.genOutput ? usage.genOutput / (usage.genMs / 1000) : null
  return (
    <>
      <span className="tabular-nums" title={title}>
        {formatTokens(read)} in, {formatTokens(usage.output)} out
      </span>
      {speed !== null && (
        <span className="tabular-nums" title={`${usage.genOutput!.toLocaleString()} tokens written in ${(usage.genMs! / 1000).toFixed(1)}s of generation (from the first token, across every step of this reply)`}>
          {speed >= 100 ? Math.round(speed) : speed.toFixed(1)} tok/s
        </span>
      )}
    </>
  )
}

export function SummaryDivider({ summary }: { summary: string }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="mb-8">
      <div className="flex items-center gap-3">
        <div className="h-px flex-1 bg-gradient-to-r from-transparent to-line-strong" />
        <button onClick={() => setOpen(!open)} className="flex items-center gap-1.5 rounded-full border border-line bg-panel px-3 py-1 text-caption text-muted transition-colors hover:border-line-strong hover:text-fg">
          <NotePencil size={12} className="text-muted" />
          Earlier conversation summarised
          <CaretRight size={11} className={clsx('text-dim transition-transform', open && 'rotate-90')} />
        </button>
        <div className="h-px flex-1 bg-gradient-to-l from-transparent to-line-strong" />
      </div>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
            <div className="mt-3 rounded-[14px] border border-line bg-panel px-4 py-3 text-ui">
              <Markdown text={summary} />
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

/** The reply's tokens and cost so far (its own, plus agents it handed work to), for its status line. */
export function liveUsage(tail: UiMessage | undefined, usageCost: number): { tokens: number; cost: number } {
  const tokens = tail?.role === 'assistant' && tail.usage ? tail.usage.input + tail.usage.output : 0
  const cost = (tail?.role === 'assistant' ? (tail.usage?.cost ?? 0) + agentCost(tail) : 0) || usageCost
  return { tokens, cost }
}

/**
 * The status line while the reply writes its answer: the steps before it have folded into their summary, so the
 * phase, tokens, cost and time since the reply started show here, in the same shape as the steps' live line.
 */
export function WritingLine({ tail }: { tail: UiMessage | undefined }) {
  const timer = useSince(tail?.createdAt, tail?.id ?? 'reply')
  if (tail?.role !== 'assistant' || tail.blocks.at(-1)?.type !== 'text') return null
  return (
    <div className="mb-6 ml-11 flex items-center gap-[9px] text-ui text-muted mobile:ml-0" aria-live="off">
      <PhaseDot phase="writing" />
      <span className="text-fg">Writing</span>
      <UsageNote />
      <span className="ml-auto shrink-0 font-mono text-caption text-dim">{timer}</span>
    </div>
  )
}
