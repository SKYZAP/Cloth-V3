import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { TicketDocs } from '@shared/boards'
import { absent } from '@shared/failures'
import type { ModelRef, QuestionRound, SpecWorkflow, StageGate, ThinkingLevel } from '@shared/types'
import type { AgentRuntime, RunProgress } from '../agent/runtime'
import type { ToolScope } from '../agent/tools'
import { diagramIn, handoverText, stageNote, workflowSection } from '../agent/workflow'
import { verificationSkill } from '../agent/specs'
import { git, repoRoot } from '../panel/git'

export type ShipStage = 'grill' | 'build' | 'review'

const TRIES = 3
const TURNS: Record<ShipStage, number> = { grill: 60, build: 150, review: 100 }
const OFF = ['finish_stage', 'ask_questions']

export const TICKET_NOTE = `## This is a board ticket
The workflow runs for one ticket on a board, in a separate copy of the project, and nobody is watching. Where it says "chat", read "ticket".
- Don't commit, push, make branches or open a pull request: Cloth does what the board is set to when Review is finished.
- Add a package with the project's package manager (\`npm install name@version\` or the like), so the lockfile updates too.
- Only package scripts run here, not bare \`node\`: give the verification skill's own scripts a package script (\`npm run verify\` or the like) and run them through it.`

const ANSWERS_NOTE =
  '- There is no `ask_user`. In Grill, ask with `ask_questions`: the person answers on the ticket, and approves the spec there. In Build and Review, settle small calls yourself and list them under "Assumed".'

export function ticketSlug(key: string, title: string): string {
  const words = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  return `${key.toLowerCase()}-${words}`.slice(0, 60).replace(/-+$/, '')
}

function section(spec: string, name: RegExp): string[] {
  const out: string[] = []
  let depth = 0
  for (const line of spec.split(/\r?\n/)) {
    const head = /^(#{1,6})\s+(.+?)\s*$/.exec(line)
    if (head && depth && head[1].length <= depth) break
    if (head && !depth && name.test(head[2])) depth = head[1].length
    else if (depth) out.push(line)
  }
  return out
}

export function criteriaOf(spec: string): string[] {
  const found = new Map<string, string>()
  for (const line of spec.split(/\r?\n/)) {
    const m = /^\s*(?:[-*]\s+|#{1,6}\s+)?(?:\[[ xX]\]\s*)?\**AC-(\d+)\**\s*[:.)–—-]*\**\s*(.+?)\s*$/.exec(line)
    if (m && !found.has(m[1])) found.set(m[1], m[2])
  }
  return [...found.values()]
}

export function outOfScopeOf(spec: string): string[] {
  const lines = section(spec, /^out of scope/i)
  const bullets = lines.flatMap((l) => /^\s*[-*]\s+(.+)$/.exec(l)?.[1].trim() ?? [])
  return bullets.length ? bullets : lines.map((l) => l.trim()).filter(Boolean)
}

export function movesIn(diagram: string): string[] {
  const names = new Map<string, string>()
  for (const m of diagram.matchAll(/^\s*state\s+"([^"]+)"\s+as\s+(\S+)/gm)) names.set(m[2], m[1])
  const say = (id: string, start: boolean) => (id === '[*]' ? (start ? 'Start' : 'End') : (names.get(id) ?? id))
  return [...diagram.matchAll(/^\s*(\S+)\s*-->\s*([^\s:]+)\s*(?::\s*(.+?))?\s*$/gm)].map((m) => `${say(m[1], true)} → ${say(m[2], false)}${m[3] ? `: ${m[3]}` : ''}`)
}

export function trackerText(goal: string, docs: Pick<TicketDocs, 'spec' | 'diagram'>): string {
  const spec = (docs.spec ?? '')
    .replace(/^#\s+.*\n/, '')
    .replace(/^#{2,6}\s*state machine.*$/gim, '')
    .replace(/```mermaid[\s\S]*?```/g, '')
    .replace(/^#{1,6}\s+(?=\S)/gm, '## ')
    .replace(/\*\*/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  const moves = docs.diagram ? movesIn(docs.diagram) : []
  return ['## Goal', goal.trim(), '', spec, ...(moves.length ? ['', '## State machine', ...moves.map((m) => `- ${m}`)] : []), '', 'Written by Cloth agents.'].join('\n').replace(/\n{3,}/g, '\n\n')
}

export async function readDocs(specs: string, slug: string): Promise<TicketDocs> {
  const text = (name: string) => readFile(join(specs, slug, name), 'utf8').catch(absent(null))
  const [spec, built] = await Promise.all([text('spec.md'), text('as-built.md')])
  return { spec, built, diagram: spec ? diagramIn(spec) : null }
}

export async function restoreDocs(docs: TicketDocs, folder: string): Promise<void> {
  for (const [name, text] of [['spec.md', docs.spec], ['as-built.md', docs.built]] as const) {
    if (!text || existsSync(join(folder, name))) continue
    await mkdir(folder, { recursive: true })
    await writeFile(join(folder, name), text)
  }
}

const settled = (text: string) => text && !/^(nothing|none|n\/a)\.?$/i.test(text)

export function notesIn(gates: StageGate[], label: 'Assumed' | 'Unverified'): string[] {
  const start = new RegExp(`^${label}:\\s*`, 'i')
  return gates.flatMap((g) => g.summary.filter((l) => start.test(l)).map((l) => l.replace(start, '').trim())).filter(settled)
}

const plainLines = (g: StageGate | undefined) => (g?.summary ?? []).filter((l) => !/^(Assumed|Unverified):/i.test(l))

export function builtFrom(gates: StageGate[]): { summary: string; testing: string[] } {
  const build = plainLines(gates.find((g) => g.stage === 'build'))
  const isCheck = (l: string) => /\b(tests?|tested|lint|types?check|checks?|passe[sd]|verified)\b/i.test(l)
  return { summary: build.filter((l) => !isCheck(l)).join(' ') || build.join(' '), testing: [...build.filter(isCheck), ...plainLines(gates.find((g) => g.stage === 'review'))].slice(0, 12) }
}

export function commitType(title: string): string {
  if (/\b(docs?|readme|document(ation)?|guide)\b/i.test(title)) return 'docs'
  if (/\b(tests?|coverage)\b/i.test(title)) return 'test'
  if (/\b(fix(es)?|bugs?|broken|crash(es)?|errors?|wrong)\b/i.test(title)) return 'fix'
  return 'feat'
}

export const withGate = (gates: StageGate[], gate: StageGate): StageGate[] => [...gates.filter((g) => g.stage !== gate.stage), gate]

export interface StagePrompt {
  stage: ShipStage
  slug: string
  workspace: string
  specs: string
  request: string
  said: string[]
  gates: StageGate[]
  base?: string
  extra?: string
}

export async function stagePrompt(o: StagePrompt): Promise<string> {
  const again = o.stage === 'grill' && existsSync(join(o.specs, o.slug, 'spec.md'))
  const note = again ? `Carry on with the spec: work the person's latest answers and requests into ${o.specs}/${o.slug}/spec.md, then finish the stage.` : stageNote(o.stage, o.slug, false, o.specs)
  if (o.stage === 'grill') {
    const said = o.said.length ? `\n\nWhat the person said on the ticket, oldest first:\n${o.said.map((s) => `- ${s.replace(/\n/g, '\n  ')}`).join('\n')}` : ''
    return [note, `Use "${o.slug}" as the slug.`, `The ticket:\n${o.request}${said}`, o.extra ?? ''].filter(Boolean).join('\n\n')
  }
  const root = await repoRoot(o.workspace)
  const names = async (args: string[]) => (root ? (await git(root, args)).stdout.split('\n').map((f) => f.trim()).filter(Boolean) : [])
  const changed = o.stage === 'review' && o.base ? [...(await names(['diff', '--name-only', o.base])), ...(await names(['ls-files', '--others', '--exclude-standard'])).map((f) => `${f} (new, uncommitted)`)] : undefined
  const handover = handoverText({
    slug: o.slug,
    gates: o.gates,
    said: [o.request, ...o.said],
    ...(o.stage === 'review' && o.base ? { base: o.base, changed } : {}),
    specs: o.specs,
    verify: await verificationSkill(o.workspace)
  })
  return [handover, note, o.extra ?? ''].filter(Boolean).join('\n\n')
}

export interface StageRun {
  runtime: AgentRuntime
  stage: ShipStage
  slug: string
  base?: string
  workspace: string
  specs: string
  model: ModelRef
  system: string | null
  thinking?: ThinkingLevel
  scope: ToolScope
  prompt: string
  signal: AbortSignal
  autonomous: boolean
  onEvent(progress: RunProgress): void
}

export interface StageOutcome {
  slug: string
  gate: StageGate | null
  questions: QuestionRound | null
}

async function missing(o: StageRun, out: StageOutcome): Promise<string | null> {
  if (out.questions) return null
  if (!out.gate) return `You stopped without finishing the stage. Carry on from where you are, and end by calling \`finish_stage\`${o.stage === 'grill' && !o.autonomous ? ', or `ask_questions` when the person must decide something first' : ''}.`
  if (o.stage !== 'grill' || (await readDocs(o.specs, out.slug)).spec?.trim()) return null
  return `There is no ${o.specs}/${out.slug}/spec.md. Write the spec there, then call \`finish_stage\` again.`
}

export async function runStage(o: StageRun): Promise<StageOutcome> {
  let flow: SpecWorkflow = { kind: 'spec-ship', stage: o.stage, slug: o.slug, ...(o.base ? { base: o.base } : {}), ...(o.autonomous ? { autonomous: true } : {}) }
  let refusals = 0
  const out: StageOutcome = { slug: o.slug, gate: null, questions: null }
  const scope: ToolScope = {
    ...o.scope,
    specsDir: o.specs,
    skillsEnabled: true,
    subagents: true,
    disabledTools: o.scope.disabledTools?.filter((t) => !OFF.includes(t)),
    workflow: () => flow,
    setWorkflowSlug: (slug) => {
      flow = { ...flow, slug }
      out.slug = slug
    },
    stageFinished: (gate) => void (out.gate = gate),
    roundAsked: (round) => void (out.questions = round),
    refused: () => ++refusals,
    unattended: () => o.autonomous
  }
  const systemPrompt = [o.system, workflowSection(flow, o.specs), o.autonomous ? TICKET_NOTE : `${TICKET_NOTE}\n${ANSWERS_NOTE}`].filter(Boolean).join('\n\n')
  let prompt = o.prompt
  let history: Parameters<AgentRuntime['run']>[0]['history']
  for (let go = 1; ; go++) {
    out.gate = null
    const res = await o.runtime.run({ model: o.model, prompt, systemPrompt, scope, history, thinking: o.thinking, maxTurns: TURNS[o.stage], signal: o.signal, onEvent: (_turn, progress) => o.onEvent(progress) })
    if (o.signal.aborted) return out
    history = res.messages
    const left = await missing(o, out)
    if (!left) return out
    if (go >= TRIES) throw new Error(`The agent stopped before it finished ${o.stage === 'grill' ? 'the spec' : o.stage === 'build' ? 'building' : 'its review'}. Resume to try again, or give this step a stronger model in the board's settings.`)
    prompt = left
  }
}
