import type { QuestionRound, ReviewFinding, SpecWorkflow, StageGate, UiMessage, WorkflowStage } from '@shared/types'
import { FLOW_STAGES } from '@shared/types'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { absent } from '@shared/failures'
import { verificationSkill } from './specs'

export { FLOW_STAGES }

export const WORKFLOW_SECTION = 'workflow'

export function isDocPath(rel: string): boolean {
  const p = rel.replace(/\\/g, '/').replace(/^\.\//, '')
  return p === 'GLOSSARY.md' || p === 'GLOSSARY-MAP.md' || (p.startsWith('docs/') && !p.includes('..'))
}

export function docsOnly(w: SpecWorkflow | null | undefined): boolean {
  return !!w && (w.stage === 'grill' || w.stage === 'spec' || w.stage === 'tickets')
}

export const SPECS_HOME = '~/.cloth/<project>/specs'
const at = (text: string, specs: string) => text.replaceAll('{specs}', specs)

export const DOCS_ONLY_REFUSAL =
  'This chat is in the Spec → Ship workflow and still writing documents: until the Build stage it may only write the spec folder, GLOSSARY.md and files under docs/, and run no commands. Record the decision in the spec or a ticket instead.'

export const NO_COMMITS_REFUSAL =
  "Build doesn't commit, push or change anything on GitHub: the changes stay uncommitted in the folder, and the person commits them after looking. Leave them there and carry on."

export function flowLimits(scope: StageHooks & { workflow?: () => SpecWorkflow | null }): { docsOnly(): boolean; noCommits(): boolean } {
  const stage = () => scope.workflow?.()?.stage
  return { docsOnly: () => docsOnly(scope.workflow?.()), noCommits: () => stage() === 'build' || stage() === 'review' || !!scope.wrappingUp?.() }
}

export function diagramIn(spec: string): string | null {
  for (const m of spec.matchAll(/```mermaid\s*\n([\s\S]*?)```/g)) if (/^\s*stateDiagram/m.test(m[1])) return m[1].trim()
  return null
}

export async function specGap(specs: string, slug: string): Promise<string | null> {
  const spec = await readFile(join(specs, slug, 'spec.md'), 'utf8').catch(absent(''))
  if (!spec.trim()) return `There is no ${specs}/${slug}/spec.md. Write the spec there, then call \`finish_stage\` again.`
  return diagramIn(spec) ? null : 'The spec has no state machine. Add a "## State machine" section with one ```mermaid block holding a stateDiagram-v2, then call `finish_stage` again.'
}

export async function proofGap(specs: string, slug: string, workspace: string): Promise<string | null> {
  const proof = await readFile(join(specs, slug, 'proof.md'), 'utf8').catch(absent(''))
  if (!proof.trim()) return `Nothing shows the change works yet. Load the \`principle-prove-it-works\` skill, use the change through its real entry point, write what you ran and saw to ${specs}/${slug}/proof.md, then call \`finish_stage\` again.`
  if ((await verificationSkill(workspace)) || /^no verification skill:\s*\S/im.test(proof)) return null
  return `This project has no verification skill. Load the \`create-verification-skill\` skill, write one for this project and run it once, then call \`finish_stage\` again. If the project has nothing to run, add the line "No verification skill: <why>" to ${specs}/${slug}/proof.md instead.`
}

export function nextStage(stage: WorkflowStage): WorkflowStage {
  if (stage === 'spec' || stage === 'tickets') return 'build'
  const i = FLOW_STAGES.indexOf(stage as (typeof FLOW_STAGES)[number])
  return i < 0 || i === FLOW_STAGES.length - 1 ? 'done' : FLOW_STAGES[i + 1]
}

export const STAGE_NAME: Record<WorkflowStage, string> = { grill: 'Grill', spec: 'Spec', tickets: 'Tickets', build: 'Build', review: 'Review', done: 'Done' }

const COMMON = [
  'This chat runs Spec → Ship: Grill (settle the decisions and write the spec) → Build → Review → Done. Each stage ends with `finish_stage`; Cloth starts the next one (Build once the person approves the spec; Review, and Done when nothing must be fixed, on its own). Never start a stage yourself.',
  'Work on your own. Ask the person (`ask_user`, one specific question with your recommendation) only for a product call that changes the result, or before something irreversible. Never commit, push or open a pull request: the changes stay uncommitted in the folder, and the person commits them after looking.',
  'Each stage starts fresh from the handover at the top of its first message: trust it, open documents only for the part you need, and don\'t re-read code unless you are about to change it. Keep command output small (quiet test reporters, filter long output).',
  'Documents: {specs}/<slug>/spec.md (the spec; <slug> is a new kebab-case name, never an earlier spec\'s). That folder is outside the project on purpose, so specs never end up in a commit: read and write it by its full path, and never put a copy in the project. Beside spec.md: tickets/NN-slug.md when there are any, mockup.html when the UI changes, as-built.md (how the finished feature works) and proof.md (what showed it works), both written at the end of Build, and log.md, the decision log (append `| stage | decision | why | evidence |` for real decisions only: an approach, a pivot, a blocker, a failed check). In the project: GLOSSARY.md, decision records in docs/adr/NNNN-slug.md listed in docs/adr/README.md, and the verification skill verify-<app> (how to launch, drive and check it). {specs}/README.md lists every spec (Cloth adds this one\'s line at Done).',
  'Every `finish_stage` summary ends with "Assumed: …" (what you settled without the person, or "nothing") and "Unverified: …" (what you could not check and why, or "nothing").'
].join('\n')

const STAGES: Record<(typeof FLOW_STAGES)[number], string> = {
  grill: [
    '### Stage: Grill (documents only: write {specs}/<slug>/**, GLOSSARY.md and docs/**, run no commands)',
    'Find the facts yourself: read {specs}/README.md, docs/adr/README.md and the glossary when they exist, then only what this request touches. Read the files it touches yourself, together in one call (read with `paths`); send read-only scouts (`task`, access reader), in parallel, only for large areas whose files you can\'t name. If the request conflicts with an accepted decision record, ask whether to follow or replace it.',
    'Then ask, in rounds, with `ask_questions`: only decisions that change the result and that neither the request nor the code settles, each with your recommendation worded so "yes" accepts it; a question that depends on an open one waits for the next round. A fully specified request needs no round: go straight to the spec and list your choices under "Assumed". Before writing the spec, check each of these is settled where it applies: what others see (exact names, inputs, outputs, texts), how each failure surfaces, valid input and edge cases, where state lives, what must keep working.',
    'Glossary: only this project\'s own terms, as a bold term, a one-sentence definition and an "_Avoid_:" line. Decision record: only when it is hard to reverse, surprising and a real trade-off; one to three sentences ending with the line "Spec: <slug>", listed in docs/adr/README.md and linked from this spec\'s Decisions. When the UI changes, write mockup.html first: one self-contained page (inline CSS, no scripts) with the main screens and their states, in the app\'s own style.',
    'Write {specs}/<slug>/spec.md, about a page; every line is something the build or a test needs, with no code or file paths:',
    '- Problem and Solution, a few sentences each.',
    '- Acceptance criteria AC-1, AC-2, …: "Given <state>, when <action>, then <exact result>". Copy every exact name, option, text, path and limit from the request word for word. Where this change touches existing behaviour that must keep working, give that behaviour criteria too: Build pins it with tests first. For a bug: the symptom, how to trigger it, and the corrected behaviour as a criterion with a regression test; don\'t guess the cause.',
    '- State machine: "## State machine" with one ```mermaid block holding a stateDiagram-v2, so the person sees the change at a glance. Model the thing being built as one machine: every state it can be in under a short plain name, what moves it from one to the next on every arrow, failures and the way back included, and no state nothing leads to. States that can\'t happen together are one state each, not flags beside it. Include the states that stay as they are, and mark the ones this change adds or alters with `classDef changed stroke:#e5484d,stroke-width:3px` and `class A,B changed`. When there is little state, draw the steps of the task a person goes through.',
    '- Changes to earlier specs (when it alters what one states), Decisions (only real ones: interfaces, schemas), Testing (the seam: the highest one, ideally one, and existing tests to follow), Out of scope.',
    '- Checklist: `- [ ] AC-n` for every criterion, ticked during Build.',
    'Tickets only when the work splits into parts that touch different files and each is real work: one file per part, tickets/NN-slug.md in dependency order, with "# NN: Title", what to build, "Covers: AC-…", "Blocked by", and its checklist. They build in parallel. Otherwise write none.',
    'Call `finish_stage` with the slug, the files and a short summary: the criteria, the seam, what is out of scope, and the tickets if any.'
  ].join('\n'),
  build: [
    '### Stage: Build',
    'Build it yourself, test first, one criterion at a time: a failing test at the agreed seam named after the criterion, then just enough code to pass. Tests go through the public interface with expected values taken from the spec, never recomputed the way the code computes them. Criteria that pin existing behaviour come first and pass on the unchanged code before anything changes. Note the project\'s checks (types, lint) first and leave them no worse.',
    'With tickets, put one todo item per ticket ("Ticket 01: …") and start every ticket whose blockers are done at once, each as a worker (`task`, access operator, job named "Ticket NN: …"): each gets its own git copy, and its changes come back into the folder, uncommitted, when it finishes. Brief it with its ticket, the spec and the seam, not their text. Check each report from its diff stat and tests; resolve a merge conflict yourself or send the ticket back; continue a worker that stopped early with continueFrom. Without tickets, use no workers.',
    'A bug fix starts with one command that fails on the exact symptom (a test at a seam that reaches it). Shrink it, list two or three likely causes with what would confirm each, test them one at a time (tag debug logs, e.g. [DEBUG-a4f2], and remove them after), then write the regression test, then the fix. Name the cause in the summary.',
    'Run the tests you touch as you go and the full suite once at the end. Tick each checklist item (spec or ticket) as soon as it is met and checked; leave unmet ones unticked.',
    'When the change is finished, prove it works. Load the skill `principle-prove-it-works` (`skill_use`) and use the change as its user would, through the real entry point, with the project\'s verification skill. No verification skill yet: load `create-verification-skill`, write one for this project and run it once. Changed how something is reached or driven: update its file there. Then write {specs}/<slug>/proof.md: one line per criterion with what you ran and what you saw, screenshots and output saved beside it in proof/, and what you could not prove. Tests passing is not proof.',
    'Last, write {specs}/<slug>/as-built.md from the code as it now is, for someone who will maintain it without this chat; about a page, no diff: how it works (the path a call or request takes through the code, in order); the files, types and functions it added or changed, one line each on what they do; a table `| AC | implemented in | tested by |` with file and symbol names; and anything that differs from the spec, with why.',
    'Call `finish_stage` with what was built, the test and check results, and any ticket left partly done in `unfinished`.'
  ].join('\n'),
  review: [
    '### Stage: Review',
    'Prove the change works, try to break it, fix what that proves, and report, without stopping for the person. First read the spec and the change (`git diff` from the base in the handover) yourself. Build\'s test results are in the handover: don\'t rerun them unless something changed.',
    'Then start two checks in one turn (`task`, kind check; each runs in its own throwaway copy and must prove what it reports with a command and its output). Brief each with the base commit, the spec folder, the verification skill, proof.md and its one job:',
    '- Spec: drive every criterion through the real entry point and report, by number, any that is missing, different from the spec, or untested. With more than about ten criteria, split them over two checks.',
    '- Break: break it with inputs, states and sequences the criteria don\'t cover, and check what depends on what changed (callers, stored data, file and wire formats). Only what a real caller can reach counts. For a bug fix it also undoes the fix and confirms the regression test then fails.',
    'While they run, review the diff yourself against the repo\'s documented standards (CLAUDE.md, CONTRIBUTING.md, linter configs) and the checks Build noted, and look for duplicated logic, unclear names, work nobody asked for, and code that disagrees with the spec. These are judgement calls: optional unless they change behaviour.',
    'Keep only findings whose command shows a failure a real caller can reach; drop the rest, naming them under "Unverified" when they matter. A check Cloth calls incomplete gets one rerun; a second miss is a gap under "Unverified". Merge findings that share a cause.',
    'Fix each proven finding that breaks a criterion or working behaviour yourself: first a regression test that fails, then the fix, within Build\'s bounds (the libraries\' public APIs, the project\'s conventions, no edits to existing test helpers or mocks to make it pass). Hand a large fix to a worker, independent ones in parallel. Then rerun those findings\' commands and the full suite yourself. At most two rounds; what still fails stays open for the person. Leave optional findings alone. When a fix changes what as-built.md describes, update it.',
    'Call `finish_stage` with every finding (axis spec, break or standards; whether it must be fixed before shipping; what and where; its proof: command, observed, expected; status "fixed" once its command passes), `rounds`, `attention` (weak evidence or gaps a reader should know, one line each; empty when none) and a summary: what was checked and passed, with the commands, what was fixed, and what is open.'
  ].join('\n')
}

const ON_ITS_OWN = [
  '### Nobody stops to approve',
  'The person switched "Stop for approvals" off, so this runs from the request to Done without them. This replaces anything else here about asking or waiting for them: there is no `ask_user` and no `ask_questions`. Settle every open decision with the answer you would have recommended (the easier one to change later when it is close), and list each one under "Assumed". When something can\'t be done at all (a missing login, a service you can\'t reach), do the rest and say so under "Unverified". What still fails after your rounds of fixes is reported, not asked about.'
].join('\n')

export function workflowSection(w: SpecWorkflow | null | undefined, specs = SPECS_HOME): string | null {
  if (!w) return null
  if (w.stage === 'done') return `## Workflow: Spec → Ship (done)\nThe Spec → Ship workflow for this feature is finished. Carry on as a normal chat; the spec and its documents stay in ${specs}${w.slug ? `/${w.slug}` : ''} for reference, outside the project. Never copy them into it.`
  const stage = w.stage === 'spec' || w.stage === 'tickets' ? 'grill' : w.stage
  return at([`## Workflow: Spec → Ship${w.slug ? ` ({specs}/${w.slug})` : ''}`, COMMON, STAGES[stage], ...(w.autonomous ? [ON_ITS_OWN] : [])].join('\n\n'), specs)
}

export async function openTickets(dir: string): Promise<string[]> {
  const names = await readdir(dir).catch(absent<string[]>([]))
  const out: string[] = []
  for (const name of names.filter((n) => n.endsWith('.md')).sort()) {
    const text = await readFile(join(dir, name), 'utf8').catch(absent(''))
    if (/^\s*[-*]\s*\[ \]/m.test(text)) out.push((/^(\d+)/.exec(name)?.[1] ?? name.replace(/\.md$/, '')).padStart(2, '0'))
  }
  return out
}

export function finishedAnyway(stage: WorkflowStage, problems: string[], alone = false): string {
  const what = problems.map((p) => p.split('\n')[0].replace(/\|/g, '\\|')).join('; ')
  return `| ${stage === 'build' ? 'Build' : 'Review'} | Finished anyway with ${problems.length} ${problems.length === 1 ? 'problem' : 'problems'} the Done gate found | ${alone ? 'Stop for approvals was off' : 'The person chose to'} | ${what} |`
}

export function stageGates(ui: UiMessage[]): StageGate[] {
  const start = Math.max(0, ui.findLastIndex((m) => m.workflowStage === 'grill'))
  const latest = new Map<string, StageGate>()
  for (const m of ui.slice(start)) for (const b of m.blocks) if (b.type === 'tool' && b.trace.stageGate && b.trace.status !== 'error') latest.set(b.trace.stageGate.stage, b.trace.stageGate)
  return [...latest.values()]
}

const NO_IDEA = new Set(['Started Spec → Ship', 'Started a Build'])

export function workflowSaid(ui: UiMessage[]): string[] {
  const start = Math.max(0, ui.findLastIndex((m) => m.workflowStage === 'grill'))
  const text = (m: UiMessage) => m.blocks.map((b) => (b.type === 'text' ? b.text : '')).join('\n').trim()
  return ui
    .slice(start)
    .filter((m) => m.role === 'user' && !m.planApproval && (!m.workflowStage || (m.workflowStage === 'grill' && !NO_IDEA.has(text(m)))))
    .map(text)
    .filter(Boolean)
}

export const STAGE_OPEN = '<workflow-stage name="'
export const STAGE_CLOSE = '</workflow-stage>'

export interface StageHooks {
  stageFinished?: (gate: StageGate) => void
  roundAsked?: (round: QuestionRound) => void
  unattended?: () => boolean
  wrappingUp?: () => boolean
}

export function stageNote(stage: WorkflowStage, slug: string | null, alone = false, specs = SPECS_HOME): string {
  const what: Record<WorkflowStage, string> = {
    grill: 'Start grilling: read the docs and the code this touches, then ask the first round, or write the spec when nothing is left to decide.',
    spec: 'The grilling is approved. Write the spec now.',
    tickets: 'The grilling is approved. Write the spec now.',
    build: 'The spec is approved. Build it now.',
    review: 'The build is finished. Review it now: check it, try to break it, fix what that proves, and report.',
    done: [
      'The review is accepted. Wrap up from the handover alone (don\'t explore the code); Cloth has already listed this spec in {specs}/README.md and its findings in {specs}/FINDINGS.md. Skip any step that doesn\'t apply:',
      '1. Where this change altered what an earlier spec states, or the review found code and spec disagree, update that spec\'s criteria (or mark them replaced, linking here).',
      `2. If a decision made while building or reviewing meets the decision-record bar and isn't recorded, ${alone ? 'record it' : 'ask with one `ask_user` question which to record, then write those'}.`,
      `3. If a kind of mistake this review found also shows up in {specs}/FINDINGS.md for an earlier spec, ${alone ? 'name in the report' : 'propose with one `ask_user` question'} the highest-level way to make it impossible (a type or structure, then a lint, then a test, a written rule last)${alone ? '' : ', and do it if they agree'}.`,
      '4. Report in a short message: what shipped, how it was checked, what the review found and fixed, what is open or unverified, and the spec folder with its as-built.md and proof.md. Say that nothing is committed.'
    ].join('\n')
  }
  return [`${STAGE_OPEN}${stage}">`, at(`${what[stage]}${slug ? ` The feature's folder is {specs}/${slug}.` : ''}`, specs), STAGE_CLOSE].join('\n')
}

export function stageText(stage: WorkflowStage, alone = false): string {
  if (alone && stage !== 'grill') return stage === 'done' ? 'Finished the review' : stage === 'review' ? 'Finished the build' : 'Finished the spec'
  const text: Record<WorkflowStage, string> = {
    grill: 'Started a Build',
    spec: 'Answered the questions',
    tickets: 'Answered the questions',
    build: 'Approved the spec',
    review: 'Approved the build',
    done: 'Accepted the review'
  }
  return text[stage]
}

export interface Handover {
  slug: string | null
  gates: StageGate[]
  said: string[]
  base?: string
  changed?: string[]
  verify?: string | null
  specs?: string
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s)
const REQUEST_MAX = 16_000
const SAID_MAX = 16_000
const SAID_FLOOR = 240

export function handoverText(h: Handover): string {
  const specs = h.specs ?? SPECS_HOME
  const docs = h.slug ? `${specs}/${h.slug}/ (spec.md, as-built.md, proof.md, tickets/, mockup.html when there is one)` : 'not chosen yet'
  const lines = [
    'Spec → Ship handover. The earlier stages were moved out of this conversation to save context (the person still sees them); their results are below and in the documents.',
    `Feature folder: ${docs}. Glossary: GLOSSARY.md. Decision records: docs/adr/README.md.`
  ]
  for (const g of h.gates) {
    lines.push('', `${STAGE_NAME[g.stage]} reported:`, ...g.summary.map((l) => `- ${l}`))
    if (g.files?.length) lines.push(`- Files: ${g.files.join(', ')}`)
    for (const f of g.findings ?? [])
      lines.push(`- Finding (${f.axis}, ${f.fix ? 'fix before shipping' : 'optional'}${f.status === 'fixed' ? ', fixed' : ''}): ${f.title}${f.where ? ` (${f.where})` : ''}${f.proof ? `; shown by \`${clip(f.proof.command, 200)}\`` : ''}`)
    for (const a of g.attention ?? []) lines.push(`- Attention: ${a}`)
  }
  if (h.verify !== undefined)
    lines.push('', h.verify ? `Verification skill: ${h.verify} (read it and use it to launch and drive the project).` : 'Verification skill: none yet (Build makes one with the `create-verification-skill` skill).')
  const [request, ...later] = h.said
  if (request) {
    lines.push('', 'The person\'s request, as they wrote it (copy its exact names, texts, paths and limits; later answers override it where they differ):', ...clip(request.trim(), REQUEST_MAX).split(/\r?\n/).map((l) => `> ${l}`.trimEnd()))
  }
  if (later.length) {
    const kept: string[] = []
    let room = SAID_MAX
    for (const said of [...later].reverse()) {
      const text = said.trim()
      const cut = clip(text, Math.max(room, SAID_FLOOR))
      room = Math.max(0, room - cut.length)
      kept.unshift(cut.split(/\r?\n/).map((l, i) => `${i ? '  ' : '- '}${l}`.trimEnd()).join('\n'))
    }
    lines.push('', 'What the person said after that (their answers and change requests, oldest first):', ...kept)
  }
  if (h.base) {
    const files = h.changed ?? []
    lines.push('', `The change: \`git diff ${h.base}\`, ${files.length} file${files.length === 1 ? '' : 's'}${files.length ? `: ${files.slice(0, 60).join(', ')}${files.length > 60 ? ', …' : ''}` : ''}.`)
  }
  return lines.join('\n')
}

export function specIndexLine(readme: string, slug: string, spec: string): string | null {
  if (readme.includes(`(${slug}/`) || readme.includes(`${slug}/spec.md`)) return null
  const title = /^#\s+(.+?)\s*$/m.exec(spec)?.[1]?.replace(/^spec:\s*/i, '') ?? slug
  return `- [${slug}](${slug}/spec.md): ${title}`
}

export const FINDINGS_HEAD = [
  '# Review findings',
  '',
  'What each Spec → Ship review found, newest last. A kind of mistake that shows up for more than one spec should be made impossible (a type, a lint or a test), not just fixed again.',
  ''
].join('\n')

export function findingsLogLines(slug: string, date: string, findings: ReviewFinding[]): string[] {
  return findings.map(
    (f) => `- ${date} ${slug}: [${f.axis}, ${f.fix ? 'must fix' : 'optional'}${f.fix ? (f.status === 'fixed' ? ', fixed' : ', open') : ''}${f.proof ? ', proven' : ''}] ${f.title.replace(/\s+/g, ' ').trim()}${f.where ? ` (${f.where})` : ''}`
  )
}

export function nextFeatureNote(slug: string | null, said: string[], specs = SPECS_HOME): string {
  const lines = [
    `Spec → Ship handover. This chat already took a feature through Spec → Ship${slug ? ` (${specs}/${slug}/)` : ''}; that conversation was moved out of this one to save context (the person still sees it).`,
    `This is a new feature with its own spec folder. Read the earlier spec only where this request builds on or changes it${slug ? ', and then name it under "Changes to earlier specs"' : ''}.`
  ]
  if (said.length) lines.push('', 'What the person said since then:', ...said.slice(-10).map((t) => `- ${clip(t.replace(/\s+/g, ' ').trim(), 600)}`))
  return lines.join('\n')
}

export async function indexSpec(dir: string, slug: string): Promise<void> {
  const readme = await readFile(join(dir, 'README.md'), 'utf8').catch(absent(null))
  const line = specIndexLine(readme ?? '', slug, await readFile(join(dir, slug, 'spec.md'), 'utf8').catch(absent('')))
  if (!line) return
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'README.md'), readme === null ? `# Specs\n\n${line}\n` : `${readme.replace(/\s*$/, '')}\n${line}\n`)
}

export async function logFindings(dir: string, slug: string, findings: ReviewFinding[]): Promise<void> {
  const lines = findingsLogLines(slug, new Date().toISOString().slice(0, 10), findings)
  if (!lines.length) return
  const file = join(dir, 'FINDINGS.md')
  const cur = await readFile(file, 'utf8').catch(absent(null))
  await mkdir(dir, { recursive: true })
  await writeFile(file, `${(cur ?? FINDINGS_HEAD).replace(/\s*$/, '')}\n${lines.join('\n')}\n`)
}

export async function earlierSpec(specs: string, slug: string): Promise<boolean> {
  const index = await readFile(join(specs, 'README.md'), 'utf8').catch(absent(''))
  return index.includes(`(${slug}/`) || index.includes(`${slug}/spec.md`)
}
