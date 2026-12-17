import { type AssistantMessage, type ToolResultMessage, type UserMessage } from '@earendil-works/pi-ai'
import { type AgentMessage } from '@earendil-works/pi-agent-core'
import type { ComputerTrace, GeneratedImage, PlanProposal, QuestionRound, StageGate, WorkflowStage } from '@shared/types'
import { STAGE_OPEN } from './workflow'
import { type StrippedResult } from './strip'
import { isPermissions, legacyPermissions, permissionCaps } from '@shared/permissions'
import { normalizeEffort } from '@shared/effort'
import type { ChatSession, SubagentRun, ToolTrace, UiAttachment, UiBlock, UiMessage } from '@shared/types'
import type { SwatchTrace } from '@shared/swatches'
import { FILE_OPEN, parseFileBlock } from './attachments'
import { json } from '../core/db'
import { type ToolDetails } from './tools'
import { splitSummary, SUMMARY_OPEN } from './compaction'
import type { OpenSpecStepReport } from '@shared/types'
import type { MergeConfidence } from '@shared/merge'
import { SKILL_OPEN, AGENT_OPEN, PLAN_OPEN, JOB_BRIEF_OPEN, JOBS_OPEN, parseJobReports, hidden } from './chat-text'
import { type SessionConfig, type SessionInput, withoutCaps, type SessionRow, DEFAULT_CONFIG } from './session-config'

export function toSession(row: SessionRow): ChatSession {
  const stored = json<SessionInput>(row.config, {})
  const config: SessionConfig = { ...DEFAULT_CONFIG, ...withoutCaps(stored) }
  // Efforts saved before the four levels ('off', 'minimal') read as Light.
  config.thinking = normalizeEffort(config.thinking)
  // Chats saved before permission modes carry the old switches: they map to a mode (and keep it once saved).
  if (!isPermissions(stored.permissions)) config.permissions = legacyPermissions(stored, config)
  return { id: row.id, title: row.title, ...config, ...permissionCaps(config.permissions), ...(row.preview ? { preview: row.preview } : {}), createdAt: row.created_at, updatedAt: row.updated_at }
}

/** One line from the latest turn: the reply's opening, or what was asked when there's no reply yet. */
export function previewOf(messages: AgentMessage[]): string {
  const text = (m: AgentMessage): string => {
    const c = (m as { content?: unknown }).content
    if (typeof c === 'string') return c
    if (!Array.isArray(c)) return ''
    return c
      .filter((b) => b?.type === 'text' && !hidden(String(b.text)) && !String(b.text).startsWith(SUMMARY_OPEN))
      .map((b) => String(b.text))
      .join(' ')
  }
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]
    if (m.role !== 'assistant' && m.role !== 'user') continue
    const line = text(m)
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/[#*_`>|[\]]+/g, '')
      .replace(/\s+/g, ' ')
      .trim()
    if (line) return line.slice(0, 140)
  }
  return ''
}

/** A hand-off (`task`) as an agent run before it has reported anything: what its arguments say it is. */
export function pendingRun(args: unknown): SubagentRun {
  const a = (args ?? {}) as { description?: unknown; agent?: unknown; access?: unknown; kind?: unknown }
  const access = a.access === 'writer' || a.access === 'operator' ? a.access : 'reader'
  return {
    role: a.kind === 'check' ? 'verifier' : access === 'reader' ? 'scout' : 'worker',
    access: a.kind === 'check' ? 'operator' : access,
    ...(typeof a.agent === 'string' && a.agent ? { agent: a.agent } : {}),
    description: typeof a.description === 'string' && a.description ? a.description : 'Subagent',
    blocks: [],
    running: true
  }
}

/**
 * Collapse pi agent messages into UI turns: each user message becomes one bubble, and every
 * assistant/toolResult message until the next user message is folded into a single assistant
 * turn with interleaved thinking, text and tool traces.
 */
export function toUiMessages(messages: AgentMessage[], pending?: ReadonlySet<string>, partials?: ReadonlyMap<string, ToolDetails>, streaming?: AgentMessage): UiMessage[] {
  const out: UiMessage[] = []
  const results = new Map<string, ToolResultMessage<ToolDetails>>()
  for (const m of messages) if (m.role === 'toolResult') results.set(m.toolCallId, m as ToolResultMessage<ToolDetails>)

  let turn: UiMessage | null = null
  for (const m of messages) {
    if (m.role === 'user') {
      turn = null
      // Skill blocks from /name invocations and agent blocks from @name tags are listed; only the user's own text is shown.
      const skills: string[] = []
      const agents: string[] = []
      const parts: string[] = []
      const attachments: UiAttachment[] = []
      let summary: string | undefined
      let planApproval: UiMessage['planApproval']
      let workflowStage: UiMessage['workflowStage']
      let jobReports: UiMessage['jobReports']
      let jobFrom: string | undefined
      for (const c of typeof m.content === 'string' ? [{ type: 'text' as const, text: m.content }] : m.content) {
        if (c.type === 'image') attachments.push({ kind: 'image', mimeType: c.mimeType, data: c.data })
        else if (c.text.startsWith(JOBS_OPEN)) jobReports = parseJobReports(c.text)
        else if (c.text.startsWith(JOB_BRIEF_OPEN)) jobFrom = c.text.slice(JOB_BRIEF_OPEN.length, c.text.indexOf('"', JOB_BRIEF_OPEN.length))
        else if (c.text.startsWith(STAGE_OPEN)) workflowStage = c.text.slice(STAGE_OPEN.length, c.text.indexOf('"', STAGE_OPEN.length)) as WorkflowStage
        else if (c.text.startsWith(PLAN_OPEN)) planApproval = c.text.startsWith(`${PLAN_OPEN}manual"`) ? 'manual' : 'auto'
        else if (c.text.startsWith(FILE_OPEN)) attachments.push(parseFileBlock(c.text)!)
        else if (c.text.startsWith(SUMMARY_OPEN)) summary = splitSummary({ role: 'user', content: [c], timestamp: 0 }).summary ?? ''
        else if (c.text.startsWith(SKILL_OPEN)) skills.push(c.text.slice(SKILL_OPEN.length, c.text.indexOf('"', SKILL_OPEN.length)))
        else if (c.text.startsWith(AGENT_OPEN)) agents.push(c.text.slice(AGENT_OPEN.length, c.text.indexOf('"', AGENT_OPEN.length)).replace(/&quot;/g, '"'))
        else parts.push(c.text)
      }
      out.push({ id: `m${m.timestamp}`, role: 'user', blocks: [{ type: 'text', text: parts.join('\n') }], createdAt: m.timestamp, ...(skills.length ? { skills } : {}), ...(agents.length ? { agents } : {}), ...(attachments.length ? { attachments } : {}), ...(summary !== undefined ? { summary } : {}), ...(planApproval ? { planApproval } : {}), ...(workflowStage ? { workflowStage } : {}), ...(jobReports ? { jobReports } : {}), ...(jobFrom ? { jobFrom } : {}) })
      continue
    }
    if (m.role !== 'assistant') continue
    const a = m as AssistantMessage
    if (!turn) {
      turn = { id: `m${a.timestamp}`, role: 'assistant', blocks: [], createdAt: a.timestamp, model: a.model, usage: { input: 0, output: 0, cached: 0, cost: 0 } }
      out.push(turn)
    }
    for (const block of a.content) {
      if (block.type === 'text') {
        if (block.text) pushText(turn.blocks, 'text', block.text)
      } else if (block.type === 'thinking') {
        if (block.thinking && !block.redacted) pushText(turn.blocks, 'thinking', block.thinking)
      } else if (block.type === 'toolCall') {
        const r = results.get(block.id)
        // A call in the reply still streaming in: the model is writing it, so it's under way, not failed.
        const writing = !r && m === streaming && !pending?.has(block.id)
        const trace: ToolTrace = {
          id: block.id,
          name: block.name,
          args: block.arguments,
          status: r ? (r.isError ? 'error' : 'ok') : writing || pending?.has(block.id) || a.stopReason === 'toolUse' ? 'running' : 'error',
          ...(writing ? { writing: true } : {}),
          ...(a.timestamp ? { startedAt: a.timestamp } : {}),
          ...(r?.timestamp ? { endedAt: r.timestamp } : {}),
          // A stripped result shows its original output; only the model sees the note.
          result: r ? ((r as StrippedResult).stripped ?? r.content).map((c) => (c.type === 'text' ? c.text : '[image]')).join('\n') : '',
          durationMs: r?.details?.durationMs ?? null,
          references: r?.details?.references ?? [],
          ...(r?.details?.changes?.length ? { changes: r.details.changes } : {}),
          ...((r?.details?.subagent ?? partials?.get(block.id)?.subagent)
            ? { subagent: (r?.details?.subagent ?? partials?.get(block.id)?.subagent) as unknown as SubagentRun }
            : block.name === 'task' && !r && (writing || pending?.has(block.id))
              ? // A hand-off still running with nothing reported yet (it just started, or the window reloaded): an agent run from its own arguments.
                { subagent: pendingRun(block.arguments) }
              : {}),
          ...(block.name === 'generate_image' ? { image: imageTrace(block.arguments, r, partials?.get(block.id)) } : {}),
          ...((block.name === 'publish_swatch' || block.name === 'publish_mockup') && r?.details?.swatch ? { swatch: r.details.swatch as unknown as SwatchTrace } : {}),
          ...(block.name === 'computer' && (r?.details as { action?: unknown } | undefined)?.action ? { computer: r!.details as unknown as ComputerTrace } : {}),
          ...(block.name === 'present_plan' && r?.details?.plan ? { plan: r.details.plan as unknown as PlanProposal } : {}),
          ...(block.name === 'ask_questions' && r?.details?.questions ? { questions: r.details.questions as unknown as QuestionRound } : {}),
          ...(block.name === 'finish_stage' && r?.details?.stageGate ? { stageGate: r.details.stageGate as unknown as StageGate } : {}),
          ...(block.name === 'openspec_step' && r?.details?.openspecStep ? { openspecStep: r.details.openspecStep as unknown as OpenSpecStepReport } : {}),
          ...(block.name === 'merge_confidence' && Array.isArray((r?.details as { signals?: unknown } | undefined)?.signals) ? { merge: r!.details as unknown as MergeConfidence } : {})
        }
        if (!r && a.stopReason !== 'toolUse' && !pending?.has(block.id)) trace.result = 'Interrupted before the tool ran'
        turn.blocks.push({ type: 'tool', trace })
      }
    }
    if (a.usage) {
      // Tokens written to the provider's cache are new input too: providers report them apart from `input`.
      turn.usage!.input += a.usage.input + (a.usage.cacheWrite ?? 0)
      turn.usage!.output += a.usage.output
      turn.usage!.cached = (turn.usage!.cached ?? 0) + (a.usage.cacheRead ?? 0)
      turn.usage!.cost += a.usage.cost?.total ?? 0
      // Only steps that were timed and streamed for a while count toward the speed (a reply sent in one piece has no rate).
      const genMs = (a as AssistantMessage & { genMs?: number }).genMs
      if (genMs && genMs >= 250 && a.usage.output > 0) {
        turn.usage!.genMs = (turn.usage!.genMs ?? 0) + genMs
        turn.usage!.genOutput = (turn.usage!.genOutput ?? 0) + a.usage.output
      }
    }
    if (a.stopReason === 'error') turn.error = a.errorMessage || 'The model returned an error'
    if (a.stopReason === 'aborted') turn.error = 'Stopped'
  }
  return out
}

/** The image card's state: final details, live progress, or an error built from the call. */
function imageTrace(args: unknown, r: ToolResultMessage<ToolDetails> | undefined, partial: ToolDetails | undefined): GeneratedImage {
  const a = (args ?? {}) as { prompt?: string; size?: string }
  const done = r?.details?.image as unknown as GeneratedImage | undefined
  if (done) return done
  if (r?.isError) return { status: 'error', prompt: a.prompt ?? '', size: a.size ?? 'auto', error: r.content.map((c) => (c.type === 'text' ? c.text : '')).join(' ') }
  return (partial?.image as unknown as GeneratedImage | undefined) ?? { status: 'queued', prompt: a.prompt ?? '', size: a.size ?? 'auto' }
}

export function contentChars(m: UserMessage): number {
  if (typeof m.content === 'string') return m.content.length
  return m.content.reduce((n, c) => n + (c.type === 'text' ? c.text.length : 4800), 0)
}

function pushText(blocks: UiBlock[], type: 'text' | 'thinking', text: string): void {
  const last = blocks.at(-1)
  if (last && last.type === type) last.text += `\n\n${text}`
  else blocks.push({ type, text })
}
