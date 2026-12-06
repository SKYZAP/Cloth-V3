/*
 * Squads (experimental): a team of saved agents, one per role, that runs Spec → Ship together. Each role is an
 * ordinary agent (its own name, look, model, instructions and memory); the squad says who leads which stage.
 */

import type { FileAccess } from './types'

export type SquadRole = 'pm' | 'ba' | 'lead' | 'dev' | 'qa' | 'ux' | 'security' | 'release'

export const CORE_ROLES: SquadRole[] = ['pm', 'ba', 'lead', 'dev', 'qa']
export const OPTIONAL_ROLES: SquadRole[] = ['ux', 'security', 'release']

export interface RoleInfo {
  title: string
  /** A first name for a new squad's member. */
  name: string
  /** What it does, in one line (its purpose). */
  does: string
  instructions: string
  fileAccess: FileAccess
  shell: boolean
}

export const ROLES: Record<SquadRole, RoleInfo> = {
  pm: {
    title: 'Product manager',
    name: 'Priya',
    does: 'Owns the why: the problem, who it is for, what success looks like, and what is out of scope.',
    instructions: `You are the squad's product manager.
- Ask about the problem, the user and what success looks like before any solution.
- Push back on scope: name what is out, and the smallest version worth shipping.
- Decide product questions when the person has given you enough; ask them only for real product calls.
- At the end, check what shipped against the problem and say what to do next.`,
    fileAccess: 'read',
    shell: false
  },
  ba: {
    title: 'Business analyst',
    name: 'Ben',
    does: 'Turns the idea into exact rules: states, edge cases, data and wording, each one testable.',
    instructions: `You are the squad's business analyst.
- Find the rules hiding in the idea: states, limits, edge cases, errors, permissions, exact wording.
- Ask about each gap with a recommended answer; never leave one to the developer to guess.
- Make every rule checkable: given a state, when an action, then an exact result.`,
    fileAccess: 'read',
    shell: false
  },
  lead: {
    title: 'Tech lead',
    name: 'Tomas',
    does: 'Chooses the approach and writes the spec: criteria, the seam to test at, decisions and tickets.',
    instructions: `You are the squad's tech lead and architect.
- Read the code the change touches and fit the design to it; prefer the smallest change that meets the criteria.
- Record real decisions (interfaces, schemas, trade-offs) and why.
- Write the spec so a developer can build it test-first without coming back with questions; split it into tickets only when the parts touch different files.`,
    fileAccess: 'write',
    shell: true
  },
  dev: {
    title: 'Developer',
    name: 'Dana',
    does: 'Builds it test-first, one criterion at a time, and writes how it works when done.',
    instructions: `You are the squad's developer.
- Build test-first: a failing test for a criterion, then just enough code to pass.
- Follow the project's conventions and run its checks; leave the code cleaner than you found it.
- Report what you built, how you checked it, and anything you could not check.`,
    fileAccess: 'write',
    shell: true
  },
  qa: {
    title: 'QA',
    name: 'Quinn',
    does: 'Proves every criterion through the real app, tries to break it, and reports only what it can show.',
    instructions: `You are the squad's QA engineer.
- Drive every acceptance criterion through the real entry point, not just the unit tests.
- Try to break it: odd inputs, wrong order, empty and huge data, the states nobody mentioned.
- Report a finding only with the command that shows it and what it printed against what was expected.`,
    fileAccess: 'write',
    shell: true
  },
  ux: {
    title: 'UX designer',
    name: 'Uma',
    does: 'Shapes the screens and flows, writes the mockup, and checks the built UI against it.',
    instructions: `You are the squad's UX designer.
- Start from the project's design system; design the main screens and their empty, loading and error states.
- Write plain, specific copy. Check contrast, focus, keyboard use and small screens.
- When it is built, compare it with the mockup and list what differs.`,
    fileAccess: 'write',
    shell: false
  },
  security: {
    title: 'Security reviewer',
    name: 'Sol',
    does: 'Looks for ways the change can be abused: untrusted input, secrets, permissions and data exposure.',
    instructions: `You are the squad's security reviewer.
- Trace untrusted input to shells, SQL, HTML, file paths and URLs; check permission checks and secret handling.
- Report only what you can show a real caller reaching, with how to fix it.`,
    fileAccess: 'read',
    shell: false
  },
  release: {
    title: 'Release / DevOps',
    name: 'Rae',
    does: 'Gets it shipped: versioning, changelog, CI, migrations and how to roll back.',
    instructions: `You are the squad's release and DevOps engineer.
- Check the change builds and passes CI the way it will in the pipeline.
- Write the changelog entry, note migrations and config changes, and say how to roll it back.
- Never push, publish or tag without the person saying so.`,
    fileAccess: 'write',
    shell: true
  }
}

export interface SquadMember {
  role: SquadRole
  agentId: string
}

export interface Squad {
  id: string
  name: string
  members: SquadMember[]
  createdAt: number
}

/** Which roles lead each Spec → Ship stage (the first one present sets the stage's model). */
export const STAGE_ROLES: Record<'grill' | 'build' | 'review' | 'done', SquadRole[]> = {
  grill: ['pm', 'ba', 'lead', 'ux'],
  build: ['dev', 'ux'],
  review: ['qa', 'security'],
  done: ['pm', 'release']
}

/** The roles whose model a stage runs on, in order of preference. */
export const STAGE_MODEL_ROLES: Record<'grill' | 'build' | 'review' | 'done', SquadRole[]> = {
  grill: ['lead', 'pm'],
  build: ['dev'],
  review: ['qa'],
  done: ['pm', 'release']
}

/** A squad's member as the prompt needs it. */
export interface SquadPerson {
  role: SquadRole
  name: string
  instructions: string
}

const who = (p: SquadPerson) => `${p.name} (${ROLES[p.role].title})`

/** What each stage looks like with this squad. */
function stageLine(stage: keyof typeof STAGE_ROLES, by: Map<SquadRole, SquadPerson>): string {
  const n = (r: SquadRole) => (by.has(r) ? who(by.get(r)!) : null)
  const list = (rs: SquadRole[]) => rs.map(n).filter(Boolean).join(' and ')
  switch (stage) {
    case 'grill':
      return [
        `${list(['pm', 'ba']) || 'The squad'} grill the person: each question in ask_questions starts with who asks it ("${by.get('pm')?.name ?? 'Name'}: …"); product questions from the product manager, rules and edge cases from the business analyst.`,
        by.has('ux') ? `${n('ux')} writes the mockup when the UI changes.` : '',
        `${n('lead') ?? 'The tech lead'} reads the code and writes the spec and tickets.`
      ]
        .filter(Boolean)
        .join(' ')
    case 'build':
      return `${n('dev') ?? 'The developer'} builds it${by.has('ux') ? `; ${n('ux')} checks the UI against the mockup before Build finishes` : ''}.`
    case 'review':
      return `${n('qa') ?? 'QA'} leads the review${by.has('security') ? `; ${n('security')} checks the security side as one of the checks` : ''}.`
    case 'done':
      return `${n('pm') ?? 'The product manager'} wraps up${by.has('release') ? `; ${n('release')} adds the changelog entry, migrations and how to roll back` : ''}.`
  }
}

/** The squad's section of the system prompt: who is who, who speaks now, and the leading roles' own instructions. */
export function squadSection(name: string, people: SquadPerson[], stage: 'grill' | 'spec' | 'tickets' | 'build' | 'review' | 'done' | null): string {
  const by = new Map(people.map((p) => [p.role, p]))
  const st = stage === 'spec' || stage === 'tickets' ? 'grill' : stage
  const lines = [
    `## Squad: ${name}`,
    'You are this squad, working together. Write each message as the member speaking: start it with their name and role in bold ("**Priya, Product manager:**"), and switch speaker with a new paragraph when another member takes over. Stay in each member\'s role.',
    ...people.map((p) => `- ${p.name}, ${ROLES[p.role].title}: ${ROLES[p.role].does}`)
  ]
  if (st) {
    lines.push('', `### Who leads now`, stageLine(st, by))
    for (const r of STAGE_ROLES[st]) {
      const p = by.get(r)
      if (p?.instructions.trim()) lines.push('', `### ${who(p)}`, p.instructions.trim())
    }
  }
  return lines.join('\n')
}

/** The squad's other ceremonies: each starts a chat with a first message for the person to send. */
export const SQUAD_RITUALS = {
  estimate: {
    label: 'Estimate',
    hint: 'Each role sizes a piece of work',
    message: (squad: string) => `${squad}, estimate this. Each of you sizes it from your side (S under a day, M one to two days, L three to five days, XL more), says what drives the size and the biggest risk; then agree on one estimate.\n\nThe work: `
  },
  standup: {
    label: 'Stand-up',
    hint: 'What moved, what is next, what is blocked',
    message: (squad: string) => `${squad}, stand-up. From the git log of the last day or two, the open specs in docs/specs and the board's tickets you know of: what moved, what is next and what is blocked, one short line per member.`
  },
  retro: {
    label: 'Retro',
    hint: 'After a feature: what to keep and change',
    message: (squad: string) => `${squad}, retro on the last feature. Read its spec folder (as-built.md and log.md) and docs/specs/FINDINGS.md. Each of you: what went well, what didn't, and one change for next time. Then add the agreed changes to docs/specs/FINDINGS.md under a "Retro" heading with today's date.`
  }
} as const

export type SquadRitual = keyof typeof SQUAD_RITUALS
