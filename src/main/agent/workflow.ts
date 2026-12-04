import type { ReviewFinding, SpecWorkflow, StageGate, WorkflowStage } from '@shared/types'
import { FLOW_STAGES } from '@shared/types'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

export { FLOW_STAGES }

/*
 * Spec → Ship: a chat mode that walks a feature through grilling (which writes the spec), building and a proven
 * review. One route for every change: the main agent builds and reviews itself, and agents run only where they
 * pay for themselves (parallel tickets, two independent checks), which keeps the tokens and time down.
 * The stage instructions adapt Matt Pocock's skills (grilling, domain-modeling, to-spec, to-tickets, implement-spec,
 * tdd, code-review, diagnosing-bugs; https://github.com/mattpocock/skills, MIT licence; last compared with v1.3.2).
 * Numbered acceptance criteria, a living spec index and an ADR index follow 2026 spec-driven practice (Kiro,
 * OpenSpec, Böckeler's review of SDD tools, and the "Ask or Assume" and spec-driven test-generation papers).
 * The Review stage's proven checks, adversary, blast-radius check, fix rounds and decision log, the verification guide
 * and the repeat-findings step adapt pstack's skills (interrogate, swarm, blast-radius, create-verification-skill,
 * show-me-your-work, correct; https://github.com/cursor/plugins/tree/main/pstack, MIT licence).
 */

/** The system prompt section that carries the workflow's current stage. */
export const WORKFLOW_SECTION = 'workflow'

/** Files a chat may write before the Build stage: the glossary and anything under docs/. */
export function isDocPath(rel: string): boolean {
  const p = rel.replace(/\\/g, '/').replace(/^\.\//, '')
  return p === 'GLOSSARY.md' || p === 'GLOSSARY-MAP.md' || (p.startsWith('docs/') && !p.includes('..'))
}

/** Before Build the chat only writes documents: no code changes, no commands. */
export function docsOnly(w: SpecWorkflow | null | undefined): boolean {
  return !!w && (w.stage === 'grill' || w.stage === 'spec' || w.stage === 'tickets')
}

export const DOCS_ONLY_REFUSAL =
  'This chat is in the Spec → Ship workflow and still writing documents: until the Build stage it may only write GLOSSARY.md and files under docs/, and run no commands. Record the decision in the spec or a ticket instead.'

/** The stage after `stage` (review → done). Older chats may still sit at Spec or Tickets: those go on to Build. */
export function nextStage(stage: WorkflowStage): WorkflowStage {
  if (stage === 'spec' || stage === 'tickets') return 'build'
  const i = FLOW_STAGES.indexOf(stage as (typeof FLOW_STAGES)[number])
  return i < 0 || i === FLOW_STAGES.length - 1 ? 'done' : FLOW_STAGES[i + 1]
}

export const STAGE_NAME: Record<WorkflowStage, string> = { grill: 'Grill', spec: 'Spec', tickets: 'Tickets', build: 'Build', review: 'Review', done: 'Done' }

// Kept short on purpose: this text rides on every turn of every stage.
const COMMON = [
  'This chat runs Spec → Ship: Grill (settle the decisions and write the spec) → Build → Review → Done. Each stage ends with `finish_stage`; Cloth starts the next one (Build once the person approves the spec; Review, and Done when nothing must be fixed, on its own). Never start a stage yourself.',
  'Work on your own. Ask the person (`ask_user`, one specific question with your recommendation) only for a product call that changes the result, or before something irreversible. Never push or open a pull request unless asked in this chat.',
  'Each stage starts fresh from the handover at the top of its first message: trust it, open documents only for the part you need, and don\'t re-read code unless you are about to change it. Keep command output small (quiet test reporters, filter long output).',
  'Documents: docs/specs/<slug>/spec.md (the spec; <slug> is a new kebab-case name, never an earlier spec\'s), tickets/NN-slug.md beside it when there are any, mockup.html when the UI changes, as-built.md (how the finished feature works, written at the end of Build), and log.md, the decision log (append `| stage | decision | why | evidence |` for real decisions only: an approach, a pivot, a blocker, a failed check). Project-wide: GLOSSARY.md, decision records in docs/adr/NNNN-slug.md listed in docs/adr/README.md, the verification guide docs/verify/README.md (how to launch, drive and check the project), and docs/specs/README.md (Cloth adds this spec\'s line at Done).',
  'Every `finish_stage` summary ends with "Assumed: …" (what you settled without the person, or "nothing") and "Unverified: …" (what you could not check and why, or "nothing").'
].join('\n')

// Older chats still at Spec or Tickets follow Grill's text, which writes the spec.
const STAGES: Record<(typeof FLOW_STAGES)[number], string> = {
  grill: [
    '### Stage: Grill (documents only: write GLOSSARY.md and docs/**, run no commands)',
    'Find the facts yourself: read docs/specs/README.md, docs/adr/README.md and the glossary when they exist, then only what this request touches. Read the files it touches yourself, together in one call (read with `paths`); send read-only scouts (`task`, access reader), in parallel, only for large areas whose files you can\'t name. If the request conflicts with an accepted decision record, ask whether to follow or replace it.',
    'Then ask, in rounds, with `ask_questions`: only decisions that change the result and that neither the request nor the code settles, each with your recommendation worded so "yes" accepts it; a question that depends on an open one waits for the next round. A fully specified request needs no round: go straight to the spec and list your choices under "Assumed". Before writing the spec, check each of these is settled where it applies: what others see (exact names, inputs, outputs, texts), how each failure surfaces, valid input and edge cases, where state lives, what must keep working.',
    'Glossary: only this project\'s own terms, as a bold term, a one-sentence definition and an "_Avoid_:" line. Decision record: only when it is hard to reverse, surprising and a real trade-off; one to three sentences, listed in docs/adr/README.md. When the UI changes, write mockup.html first: one self-contained page (inline CSS, no scripts) with the main screens and their states, in the app\'s own style.',
    'Write docs/specs/<slug>/spec.md, about a page; every line is something the build or a test needs, with no code or file paths:',
    '- Problem and Solution, a few sentences each.',
    '- Acceptance criteria AC-1, AC-2, …: "Given <state>, when <action>, then <exact result>". Copy every exact name, option, text, path and limit from the request word for word. Where this change touches existing behaviour that must keep working, give that behaviour criteria too: Build pins it with tests first. For a bug: the symptom, how to trigger it, and the corrected behaviour as a criterion with a regression test; don\'t guess the cause.',
    '- Changes to earlier specs (when it alters what one states), Decisions (only real ones: interfaces, schemas), Testing (the seam: the highest one, ideally one, and existing tests to follow), Out of scope.',
    '- Checklist: `- [ ] AC-n` for every criterion, ticked during Build.',
    'Tickets only when the work splits into parts that touch different files and each is real work: one file per part, tickets/NN-slug.md in dependency order, with "# NN: Title", what to build, "Covers: AC-…", "Blocked by", and its checklist. They build in parallel. Otherwise write none.',
    'Call `finish_stage` with the slug, the files and a short summary: the criteria, the seam, what is out of scope, and the tickets if any.'
  ].join('\n'),
  build: [
    '### Stage: Build',
    'Build it yourself, test first, one criterion at a time: a failing test at the agreed seam named after the criterion, then just enough code to pass. Tests go through the public interface with expected values taken from the spec, never recomputed the way the code computes them. Criteria that pin existing behaviour come first and pass on the unchanged code before anything changes. Note the project\'s checks (types, lint) first and leave them no worse.',
    'With tickets, put one todo item per ticket ("Ticket 01: …") and start every ticket whose blockers are done at once, each as a worker (`task`, access operator, job named "Ticket NN: …"): each gets its own git copy, merged back when it finishes. Brief it with its ticket, the spec and the seam, not their text. Check each report from its diff stat and tests; resolve a merge conflict yourself or send the ticket back; continue a worker that stopped early with continueFrom. Without tickets, use no workers.',
    'A bug fix starts with one command that fails on the exact symptom (a test at a seam that reaches it). Shrink it, list two or three likely causes with what would confirm each, test them one at a time (tag debug logs, e.g. [DEBUG-a4f2], and remove them after), then write the regression test, then the fix. Name the cause in the summary.',
    'Run the tests you touch as you go and the full suite once at the end. Then use the change once as its user would, through the real entry point, as docs/verify/README.md says; when that guide is missing, add a short one from the commands you just used (launch, drive, check, clean up). Tick each checklist item (spec or ticket) as soon as it is met and checked; leave unmet ones unticked.',
    'Last, write docs/specs/<slug>/as-built.md from the code as it now is, for someone who will maintain it without this chat; about a page, no diff: how it works (the path a call or request takes through the code, in order); the files, types and functions it added or changed, one line each on what they do; a table `| AC | implemented in | tested by |` with file and symbol names; and anything that differs from the spec, with why.',
    'Call `finish_stage` with what was built, the test and check results, and any ticket left partly done in `unfinished`.'
  ].join('\n'),
  review: [
    '### Stage: Review',
    'Prove the change works, try to break it, fix what that proves, and report, without stopping for the person. First read the spec and the change (`git diff` from the base in the handover) yourself. Build\'s test results are in the handover: don\'t rerun them unless something changed.',
    'Then start two checks in one turn (`task`, kind check; each runs in its own throwaway copy and must prove what it reports with a command and its output). Brief each with the base commit, the spec folder, the verification guide and its one job:',
    '- Spec: drive every criterion through the real entry point and report, by number, any that is missing, different from the spec, or untested. With more than about ten criteria, split them over two checks.',
    '- Break: break it with inputs, states and sequences the criteria don\'t cover, and check what depends on what changed (callers, stored data, file and wire formats). Only what a real caller can reach counts. For a bug fix it also undoes the fix and confirms the regression test then fails.',
    'While they run, review the diff yourself against the repo\'s documented standards (CLAUDE.md, CONTRIBUTING.md, linter configs) and the checks Build noted, and look for duplicated logic, unclear names, work nobody asked for, and code that disagrees with the spec. These are judgement calls: optional unless they change behaviour.',
    'Keep only findings whose command shows a failure a real caller can reach; drop the rest, naming them under "Unverified" when they matter. A check Cloth calls incomplete gets one rerun; a second miss is a gap under "Unverified". Merge findings that share a cause.',
    'Fix each proven finding that breaks a criterion or working behaviour yourself: first a regression test that fails, then the fix, within Build\'s bounds (the libraries\' public APIs, the project\'s conventions, no edits to existing test helpers or mocks to make it pass). Hand a large fix to a worker, independent ones in parallel. Then rerun those findings\' commands and the full suite yourself. At most two rounds; what still fails stays open for the person. Leave optional findings alone. When a fix changes what as-built.md describes, update it.',
    'Call `finish_stage` with every finding (axis spec, break or standards; whether it must be fixed before shipping; what and where; its proof: command, observed, expected; status "fixed" once its command passes), `rounds`, `attention` (weak evidence or gaps a reader should know, one line each; empty when none) and a summary: what was checked and passed, with the commands, what was fixed, and what is open.'
  ].join('\n')
}

/** What the agent is told about the workflow now (null: the chat isn't running one, or it's done). */
export function workflowSection(w: SpecWorkflow | null | undefined): string | null {
  if (!w) return null
  if (w.stage === 'done') return '## Workflow: Spec → Ship (done)\nThe Spec → Ship workflow for this feature is finished. Carry on as a normal chat; the spec, tickets, glossary and decision records stay in docs/ for reference.'
  const stage = w.stage === 'spec' || w.stage === 'tickets' ? 'grill' : w.stage
  return [`## Workflow: Spec → Ship${w.slug ? ` (docs/specs/${w.slug})` : ''}`, COMMON, STAGES[stage]].join('\n\n')
}

/** Numbers of the tickets in this folder that still have an unticked criterion ("02"), in order. */
export async function openTickets(dir: string): Promise<string[]> {
  const names = await readdir(dir).catch(() => [] as string[])
  const out: string[] = []
  for (const name of names.filter((n) => n.endsWith('.md')).sort()) {
    const text = await readFile(join(dir, name), 'utf8').catch(() => '')
    if (/^\s*[-*]\s*\[ \]/m.test(text)) out.push((/^(\d+)/.exec(name)?.[1] ?? name.replace(/\.md$/, '')).padStart(2, '0'))
  }
  return out
}

/** The hidden note that starts a stage once the person approves the previous one. */
export const STAGE_OPEN = '<workflow-stage name="'
export const STAGE_CLOSE = '</workflow-stage>'

export function stageNote(stage: WorkflowStage, slug: string | null): string {
  const what: Record<WorkflowStage, string> = {
    grill: 'Start grilling: read the docs and the code this touches, then ask the first round, or write the spec when nothing is left to decide.',
    spec: 'The grilling is approved. Write the spec now.',
    tickets: 'The grilling is approved. Write the spec now.',
    build: 'The spec is approved. Build it now.',
    review: 'The build is finished. Review it now: check it, try to break it, fix what that proves, and report.',
    done: [
      'The review is accepted. Wrap up from the handover alone (don\'t explore the code); Cloth has already listed this spec in docs/specs/README.md and its findings in docs/specs/FINDINGS.md. Skip any step that doesn\'t apply:',
      '1. Where this change altered what an earlier spec states, or the review found code and spec disagree, update that spec\'s criteria (or mark them replaced, linking here).',
      '2. If a decision made while building or reviewing meets the decision-record bar and isn\'t recorded, ask with one `ask_user` question which to record, then write those.',
      '3. If a kind of mistake this review found also shows up in docs/specs/FINDINGS.md for an earlier spec, propose with one `ask_user` question the highest-level way to make it impossible (a type or structure, then a lint, then a test, a written rule last), and do it if they agree.',
      '4. Report in a short message: what shipped, how it was checked, what the review found and fixed, what is open or unverified, and the spec folder with its as-built.md.'
    ].join('\n')
  }
  return [`${STAGE_OPEN}${stage}">`, `${what[stage]}${slug ? ` The feature's folder is docs/specs/${slug}.` : ''}`, STAGE_CLOSE].join('\n')
}

/** The visible text of a stage's opening message. */
export function stageText(stage: WorkflowStage): string {
  const text: Record<WorkflowStage, string> = {
    grill: 'Started Spec → Ship',
    spec: 'Approved the grilling',
    tickets: 'Approved the grilling',
    build: 'Approved the spec',
    review: 'Approved the build',
    done: 'Accepted the review'
  }
  return text[stage]
}

/** What the next stage is handed instead of the earlier conversation. */
export interface Handover {
  slug: string | null
  /** Each finished stage's gate, oldest first (the latest per stage). */
  gates: StageGate[]
  /** What the person wrote since the workflow started (their request, answers and change requests), oldest first. */
  said: string[]
  /** For the review: the commit Build started from and the files changed since. */
  base?: string
  changed?: string[]
  /** For Build and Review: whether the project has its verification guide (docs/verify/README.md). */
  verifyGuide?: boolean
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s)
/** The most of the person's request a handover carries: a whole written brief, not a pasted log. */
const REQUEST_MAX = 16_000
/** The most of the person's later messages (grilling answers, change requests) a handover carries in all… */
const SAID_MAX = 16_000
/** …and the least of each one once that is used up. */
const SAID_FLOOR = 240

/** The handover at the top of a stage's first message: the earlier stages' results, in place of their conversation. */
export function handoverText(h: Handover): string {
  const docs = h.slug ? `docs/specs/${h.slug}/ (spec.md, as-built.md, tickets/, mockup.html when there is one)` : 'not chosen yet'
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
  if (h.verifyGuide !== undefined)
    lines.push('', h.verifyGuide ? 'Verification guide: docs/verify/README.md (use it to launch and drive the project).' : 'Verification guide: none yet (docs/verify/README.md doesn\'t exist).')
  const [request, ...later] = h.said
  if (request) {
    // The request is the source of every exact name, text and limit the person gave, so it is kept whole and as
    // written: clipped, a long one lost its option names and reply texts and the spec made up its own.
    lines.push('', 'The person\'s request, as they wrote it (copy its exact names, texts, paths and limits; later answers override it where they differ):', ...clip(request.trim(), REQUEST_MAX).split(/\r?\n/).map((l) => `> ${l}`.trimEnd()))
  }
  if (later.length) {
    // Grilling answers arrive one round per message, a line per question, so each is kept whole with its lines.
    // Past the limit the oldest are shortened (never dropped): the latest words override earlier ones, but the
    // first rounds settle what the rest builds on.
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

/** The line docs/specs/README.md gets for a feature once its workflow is done, or null when it is already listed. */
export function specIndexLine(readme: string, slug: string, spec: string): string | null {
  if (readme.includes(`(${slug}/`) || readme.includes(`${slug}/spec.md`)) return null
  const title = /^#\s+(.+?)\s*$/m.exec(spec)?.[1]?.replace(/^spec:\s*/i, '') ?? slug
  return `- [${slug}](${slug}/spec.md): ${title}`
}

/** The top of docs/specs/FINDINGS.md, the log of every finished review's findings. */
export const FINDINGS_HEAD = [
  '# Review findings',
  '',
  'What each Spec → Ship review found, newest last. A kind of mistake that shows up for more than one spec should be made impossible (a type, a lint or a test), not just fixed again.',
  ''
].join('\n')

/** The lines a finished review adds to docs/specs/FINDINGS.md (none when it found nothing). */
export function findingsLogLines(slug: string, date: string, findings: ReviewFinding[]): string[] {
  return findings.map(
    (f) => `- ${date} ${slug}: [${f.axis}, ${f.fix ? 'must fix' : 'optional'}${f.fix ? (f.status === 'fixed' ? ', fixed' : ', open') : ''}${f.proof ? ', proven' : ''}] ${f.title.replace(/\s+/g, ' ').trim()}${f.where ? ` (${f.where})` : ''}`
  )
}

/** The note a chat's next Spec → Ship starts from when an earlier one finished in the same chat. */
export function nextFeatureNote(slug: string | null, said: string[]): string {
  const lines = [
    `Spec → Ship handover. This chat already took a feature through Spec → Ship${slug ? ` (docs/specs/${slug}/)` : ''}; that conversation was moved out of this one to save context (the person still sees it).`,
    `This is a new feature with its own spec folder. Read the earlier spec only where this request builds on or changes it${slug ? ', and then name it under "Changes to earlier specs"' : ''}.`
  ]
  if (said.length) lines.push('', 'What the person said since then:', ...said.slice(-10).map((t) => `- ${clip(t.replace(/\s+/g, ' ').trim(), 600)}`))
  return lines.join('\n')
}
