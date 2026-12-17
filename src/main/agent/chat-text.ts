import { type UserMessage } from '@earendil-works/pi-ai'
import type { JobReport, Permissions, SpecWorkflow, StageGate } from '@shared/types'
import { STAGE_NAME, STAGE_OPEN } from './workflow'
import { openFix } from '@shared/types'
import type { ContextSliceKey, SubagentRun } from '@shared/types'
import { FILE_OPEN } from './attachments'

/**
 * Whether a finished stage moves on without the person: a build, and a review with nothing left that must be fixed.
 * Grilling always waits: its decisions and the spec are the person's. (An older chat's Spec stage goes on, as it did.)
 */
export function autoAdvances(gate: StageGate | undefined, flow: SpecWorkflow | null | undefined): boolean {
  if (!gate || !flow || flow.autoContinue === false) return false
  if (gate.stage === 'spec' || gate.stage === 'tickets') return true
  if (gate.stage === 'build') return true
  if (gate.stage === 'review') return !(gate.findings ?? []).some(openFix)
  return false
}

/** The notice a Spec → Ship run sends when it ends: finished, waiting for the person, or failed (null: it went on by itself). */
export function workflowReport(r: { error?: string; finished?: StageGate; onward: boolean; wrapped: boolean; slug: string | null; reply: string }): { title: string; body: string } | null {
  const what = r.slug ? ` (${r.slug})` : ''
  const clipped = (s: string) => (s.length > 180 ? `${s.slice(0, 180)}…` : s)
  if (r.wrapped && !r.error) return { title: `Spec → Ship finished${what}`, body: clipped(r.reply.replace(/\s+/g, ' ').trim()) || 'The feature is built, checked and committed.' }
  if (r.error && (r.finished || r.wrapped)) return { title: `Spec → Ship stopped${what}`, body: clipped(r.error) }
  if (!r.finished || r.onward) return null
  const open = (r.finished.findings ?? []).filter(openFix).length
  const body =
    r.finished.stage === 'review' && open
      ? `${open} finding${open === 1 ? '' : 's'} to fix before shipping still open: pick what to fix.`
      : r.finished.stage === 'grill'
        ? 'The spec is written: approve it to start building.'
        : `${STAGE_NAME[r.finished.stage]} is waiting for your OK.`
  return { title: `Spec → Ship needs you${what}`, body }
}

/** What a subagent's report says it achieved: its first `Result:` line, or undefined without one. */
export function parseOutcome(text: string): SubagentRun['outcome'] {
  const m = /^\s*\**result\**\s*:\s*\**\s*(done|partly done|partially done|blocked)/im.exec(text)
  if (!m) return undefined
  const v = m[1].toLowerCase()
  return v === 'done' ? 'done' : v === 'blocked' ? 'blocked' : 'partial'
}

export const SLICE_LABELS: Record<ContextSliceKey, string> = {
  system: 'System prompt',
  tools: 'Tool definitions',
  skills: 'Invoked skills',
  summary: 'Summary',
  user: 'Your messages',
  assistant: 'Replies & thinking',
  toolResults: 'Tool calls & results'
}

export const TITLE_SYSTEM = `You name chat conversations for a sidebar. Reply with the title only: 2 to 6 words that say specifically what the conversation is about — the project, task, file or question — in sentence case. No quotes, no trailing punctuation, no emoji, and never generic words like "Chat", "Help", "Question" or "Conversation".`

/** A model's reply turned into a sidebar title (or '' when it gave nothing usable). */
export function cleanTitle(raw: string): string {
  const line =
    raw
      .replace(/<think>[\s\S]*?<\/think>/gi, '')
      .split('\n')
      .map((l) => l.trim())
      .find(Boolean) ?? ''
  let t = line
    .replace(/[*_`#]+/g, '')
    .replace(/^(title|chat title)\s*[:\-–]\s*/i, '')
    .replace(/^["'“”‘’]+|["'“”‘’]+$/g, '')
    .replace(/[.!?:;,]+$/, '')
    .trim()
  if (t.length > 60) t = t.slice(0, 60).replace(/\s+\S*$/, '')
  return t
}

/** Sent when an unattended agent reaches its step limit. */
export const OUT_OF_STEPS = "You've reached your step limit. Don't call any more tools: finish now with your final answer in the format your instructions ask for, saying what's done and what's left."
export const SKILL_OPEN = '<skill-invocation name="'
export const SKILL_CLOSE = '</skill-invocation>'
export const AGENT_OPEN = '<agent-mention name="'
export const AGENT_CLOSE = '</agent-mention>'
export const PLAN_OPEN = '<plan-approval mode="'
export const PLAN_CLOSE = '</plan-approval>'
/** What the user sees for the message that approves a plan. */
export const PLAN_APPROVED_TEXT = 'Approved the plan'
/** A background job's brief starts with this block (naming the chat that started it). */
export const JOB_BRIEF_OPEN = '<job-brief from="'
export const JOB_BRIEF_CLOSE = '</job-brief>'
/** The message that brings background jobs' reports back: which jobs (as JSON), then the reports. */
export const JOBS_OPEN = '<job-reports jobs="'
const JOBS_CLOSE = '</job-reports>'
/** The most of the reports one message carries; a longer one is cut, and stays whole in its job's chat. */
const JOB_REPORTS_CHARS = 24_000

/** A finished job's report on its way back, with its text for the model. */
export type PendingJobReport = JobReport & { text: string }

/** The message that hands finished background jobs' reports to the agent that started them. */
export function jobReportMessage(reports: PendingJobReport[], now = Date.now()): UserMessage {
  const each = Math.floor(JOB_REPORTS_CHARS / Math.max(1, reports.length))
  const said = { done: 'finished', failed: 'failed', stopped: 'was stopped' } as const
  const body = reports
    .map((r) => {
      const text = r.text.length > each ? `${r.text.slice(0, each)}\n… (cut short here: the whole report is in the job's chat)` : r.text
      const where = r.branch ? ` Its changes are on branch ${r.branch}, in a worktree of its own: the user merges them (or opens a pull request) from its chat.` : ''
      return `Background job "${r.title}" ${said[r.status]}.${where}\n\n${text}`
    })
    .join('\n\n---\n\n')
  const meta = JSON.stringify(reports.map(({ chatId, title, status, branch }) => ({ chatId, title, status, ...(branch ? { branch } : {}) }))).replace(/"/g, '&quot;')
  const text = `${JOBS_OPEN}${meta}">\n${reports.length === 1 ? 'A background job you started has ended' : `${reports.length} background jobs you started have ended`}. Carry on with what this unblocks; when nothing is left, tell the user briefly where things stand.\n\n${body}\n${JOBS_CLOSE}`
  return { role: 'user', content: [{ type: 'text', text }], timestamp: now }
}

/** Which jobs a report message brought back (empty when its list can't be read). */
export function parseJobReports(text: string): JobReport[] {
  try {
    const list = JSON.parse(text.slice(JOBS_OPEN.length, text.indexOf('"', JOBS_OPEN.length)).replace(/&quot;/g, '"')) as JobReport[]
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}

/** Blocks the user message carries for the model only (never shown as the user's text). */
export const hidden = (text: string) => text.startsWith(SKILL_OPEN) || text.startsWith(AGENT_OPEN) || text.startsWith(FILE_OPEN) || text.startsWith(PLAN_OPEN) || text.startsWith(STAGE_OPEN) || text.startsWith(JOB_BRIEF_OPEN) || text.startsWith(JOBS_OPEN)

/** The system prompt section that says which permission mode the chat is in now. */
export const PERMISSIONS_SECTION = 'permissions'

/**
 * What the agent is told about the chat's permission mode. A chat's system prompt is fixed at its
 * first run (it lives in the history), so this goes in a named section that a later system message
 * replaces whenever the mode changes. null = nothing to say (no folder, not planning).
 */
export function permissionSection(p: Permissions, where: { workspace: string | null; container: unknown }): string | null {
  if (p === 'plan') {
    return [
      '## Permissions: Plan mode',
      'This chat is in Plan mode (this replaces anything said earlier about changing files or approvals): you can read and search, but not change files, run commands or use the computer. First explore what you need to understand the task (read the relevant files, search, look things up). Then call `present_plan` once, with a short title and concrete, ordered steps (which files change and how, what to run, how to check it), plus notes for risks or open questions (notes are Markdown and may include a ```mermaid diagram of the change), and, when the change adds or changes states (a status, a workflow, a lifecycle, a UI flow), a state diagram of them, and stop — do not write the plan out again as text. The user approves the plan (the chat then leaves Plan mode and you carry it out) or asks for changes; then revise it and call `present_plan` again. Answer plain questions directly, without a plan.'
    ].join('\n')
  }
  if (!where.workspace) return null
  if (where.container) {
    return p === 'auto'
      ? '## Permissions: Auto\nThis chat is in Auto mode (this replaces anything said earlier about approvals): changes and commands in the container run without asking; the user reviews the changes before they reach their folder.'
      : '## Permissions: Manual\nThis chat is in Manual mode (this replaces anything said earlier about approvals): changes and commands in the container run without asking (nothing in the container counts as risky); the user reviews the changes before they reach their folder.'
  }
  return p === 'auto'
    ? '## Permissions: Auto\nThis chat is in Auto mode (this replaces anything said earlier about approvals): nothing needs approval. File changes, commands and risky actions (deleting or writing outside the workspace, git push / reset --hard / clean, installing packages, downloading from the network, running elevated or changing system settings) all run without asking, and the user can undo file changes. Take risky actions only when the task needs them, and say what you did.'
    : '## Permissions: Manual\nThis chat is in Manual mode (this replaces anything said earlier about approvals): file changes and commands run without asking, and the user can undo changes. Risky actions pause until the user OKs them: deleting or writing outside the workspace, git push / reset --hard / clean, installing packages, downloading from the network, running elevated or changing system settings. Batch risky steps where you can (e.g. one install for all packages) and explain why each is needed. If one is declined, do not retry it or work around it; ask how to proceed.'
}
