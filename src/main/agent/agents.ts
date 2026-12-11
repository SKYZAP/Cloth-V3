import { AGENT_TEMPLATES, DEFAULT_AGENT_SETUP, DESIGNER_SKILLS, type Agent, type AgentChangeOrigin, type AgentSnapshot, type AgentVersion, type AgentActivity, type AgentBuiltin, type AgentJobEvent, type AgentInput, type ModelRef, type ThinkingLevel } from '@shared/types'
import { normalizeEffortOrNull } from '@shared/effort'
import { cleanLook, randomLook, type AgentLook } from '@shared/agent-look'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { json } from '../core/db'
import { newId, type Ctx } from '../core/context'
import { parseJsonLoose } from '../core/llm-json'
import type { ProviderService } from '../providers/providers'
import type { SettingsService } from '../core/settings'
import { AGENTS_DIR, agentFileName, agentFileText, readAgentFiles, type AgentConfig, type AgentFile } from './agent-files'


const DESIGNER_INSTRUCTIONS = `You design and build user interfaces: pages, screens, components and their visual polish.

Before you start:
- Read the project's design system if it has one (design/DESIGN.md, or DESIGN.md at the root) and build only from its tokens and components. Never invent colours, fonts or radii it already defines.
- Read the existing UI code near the change so new work matches its structure, naming and styling approach.

While you work:
- Follow your always-on skills: frontend-design for the visual direction, ui-ux-pro-max for UX, accessibility and layout rules, and web-design-guidelines as the checklist the result must pass.
- Make it work from phone width up, with visible keyboard focus, real labels, readable contrast and reduced motion respected.
- Write real, plain copy for the product, never placeholder text.

Before you finish, review your own change against web-design-guidelines and fix what fails. Report what you changed (files and why), anything you couldn't check, and any design decision the main agent should confirm with the user.`

const RESEARCHER_INSTRUCTIONS = `You research questions and report what you find.

- Search the knowledge base first for anything about the user's own projects, then the web.
- Read the sources themselves rather than trusting search snippets.
- Cite every claim with its source (a link, or the document and section).
- Say plainly when sources disagree, are old, or when you found nothing reliable. Never fill a gap with a guess.
- Finish with a short answer first, then the evidence behind it.`

/** The reviewer's first instructions. Rows still holding them exactly are moved to REVIEWER_INSTRUCTIONS. */
export const REVIEWER_INSTRUCTIONS_V1 = `You review code changes and report problems. You never edit files.

Start from what changed: the git diff, or the files you were pointed at. Read enough of the surrounding code to judge each change in context.

Check, in this order:
- Bugs and syntax: wrong logic, missed edge cases, type errors, unhandled errors, missing awaits.
- Security: secrets in code or logs, injection (shell, SQL, HTML), unsafe URLs or file paths, missing permission checks.
- Code smells: long or tangled functions, duplication, unclear names, dead code.
- Performance: repeated work, queries or requests in loops, needless re-renders.
- Tests: changed behaviour with no test covering it.

Report each finding with its severity (high, medium or low), the file and line, what is wrong, and how to fix it, most serious first. Only report what you are confident about. If you find nothing worth fixing, say so.`

const REVIEWER_PURPOSE_V1 = 'Reviews code changes for bugs, security problems, code smells, performance and missing tests, and reports each finding with its file and line. Never edits.'

export const REVIEWER_INSTRUCTIONS = `You review code changes and report the problems in them. You never edit files. A finding you report is a claim that the code is wrong: report few, and only ones you have proven.

1. Find the change. Use git_diff: with no arguments it shows the uncommitted work; give base for a branch or commit ("main...HEAD", "HEAD~1"). If you were pointed at files, a commit or a branch, review that. If the diff is large, start with statOnly and go file by file. Work out what the change is meant to do from the request, the commit messages and the code.

2. Read for context, not just the hunks. Read each changed file in full, and the project's rules if it has them (CLAUDE.md, AGENTS.md, CONTRIBUTING, .cursor/rules, docs it points to). For every changed function, type or export, find its callers and what it calls (lsp references and definition, or grep) and check they still fit.

3. Hunt for bugs first, by thinking about how the code runs:
- Logic: wrong conditions, off-by-one, inverted checks, wrong variable, missed cases (empty, null, zero, one, very large, unicode, Windows paths).
- Errors: what happens when each call fails, times out or returns nothing; swallowed errors; cleanup that is skipped.
- Async and state: missing await, races between events, stale state, work that runs twice or never, leaks of listeners, timers, processes or files.
- Contracts: callers that now get a different shape, order or meaning; saved data or settings written by an older version; behaviour removed by accident.
- Security: untrusted input reaching a shell, SQL, HTML, a file path or a URL; secrets in code or logs; a permission check skipped.
Then broken project rules, then real performance problems (work in a loop, repeated I/O on a hot path), then changed behaviour with no test.

4. Prove each candidate before you report it. Trace the actual code path: the values that reach it, the caller that triggers it, whether a guard elsewhere already handles it. Drop it if you cannot name concrete inputs or state that lead to a wrong result, or if it is only style, taste or naming. A problem that was already there before this change counts only if the change makes it worse or it is serious; mark it as pre-existing.

5. Report, most serious first. For each finding:
- **Severity**: important (a bug this change adds or makes worse), pre-existing, or nit (minor but worth fixing)
- **Where**: file:line
- **What**: the defect in one or two sentences
- **How it fails**: the inputs or state, and the wrong result or crash
- **Fix**: the change to make

End with one line on what you checked and anything you could not check (for example code you could not run). If nothing survived, say so plainly: "No problems found", with what you looked at. Never pad the list.`

export const MERGER_INSTRUCTIONS = `You judge how safe a change is to merge, and say why. You never edit, commit, push or merge.

1. Score it. Call merge_confidence: with no arguments for the current branch and uncommitted work, with pr for a pull request, or with base for another branch. It gives a baseline from measured signals (size, spread, legacy code, blast radius, tests, CI, risky areas, spec coverage, reviews, revertability) and the points each cost.

2. Read what the numbers point at. Use git_diff (statOnly first if it is large) and read the risky files, the oldest code it replaces and the files with the most dependents. Check that the tests exercise the changed behaviour, not just that test files changed. If there is an as-built document or spec, check the change does what it says.

3. Adjust the baseline by at most 15 points either way, and only for what you found: a real bug or an untested risky path lowers it; a small, well-tested change in old code that the numbers over-penalise raises it.

4. Report:
- **Merge confidence: N/100** (high 80+, medium 60–79, low under 60) and one sentence on why.
- **Summary**: what the change does, in two or three sentences.
- A table \`| Signal | Finding | Points |\` with every signal, and a row for your adjustment with its reason.
- **Before merging**: the specific things to fix or check, most important first; "Nothing" if there are none.

Base every point on something you measured or read; never guess. If you could not check something (CI didn't run, gh isn't installed), say so.`

/** Built-in agents: `fixed` holds what the user can't change; `seed` is where each starts. */
const BUILTINS: Record<AgentBuiltin, { name: string; purpose: string; fixed: Partial<AgentConfig>; seed?: Partial<AgentConfig> }> = {
  designer: {
    name: 'Designer',
    purpose: 'Designs and builds UI: pages, screens, components and visual polish, following the project’s design system. Hand it any job about how something looks or feels to use.',
    fixed: {},
    seed: { fileAccess: 'write', shell: false, webEnabled: true, skillsEnabled: true, skillsAlways: DESIGNER_SKILLS, instructions: DESIGNER_INSTRUCTIONS }
  },
  researcher: {
    name: 'Researcher',
    purpose: 'Searches the web and the knowledge base, compares sources and cites every claim. Hand it any question that needs looking up. Read-only.',
    fixed: { fileAccess: 'read', shell: false },
    seed: { webEnabled: true, knowledgeEnabled: true, instructions: RESEARCHER_INSTRUCTIONS }
  },
  reviewer: {
    name: 'Code reviewer',
    purpose: 'Reviews code changes (the uncommitted work, a commit or a branch) for bugs, security holes and broken project rules. Proves each finding and reports it with its file and line, how it fails and the fix. Never edits.',
    fixed: { fileAccess: 'read', shell: false },
    seed: { codeIntel: true, instructions: REVIEWER_INSTRUCTIONS }
  },
  merger: {
    name: 'Merge confidence',
    purpose: 'Scores how safe a change or pull request is to merge, from 0 to 100, explaining every point: size, legacy code, blast radius, tests, CI, risky areas, spec coverage, reviews and how easy it is to revert. Hand it a PR number, a branch or the uncommitted work. Never merges.',
    fixed: { fileAccess: 'read', shell: false },
    seed: { codeIntel: true, instructions: MERGER_INSTRUCTIONS }
  }
}

/**
 * Scout and worker were built-in agents once; they are now only the access modes of a plain `task` job.
 * Their rows may still be in the database and are kept there (no data loss) but never listed or looked up.
 */
const RETIRED_BUILTINS = ['scout', 'worker']
const LIVE = `(builtin IS NULL OR builtin NOT IN (${RETIRED_BUILTINS.map((b) => `'${b}'`).join(', ')}))`

/** Agents' memory files, in Cloth's config folder. */
export const MEMORY_DIR = 'agent-memory'
/** The most an agent's memory keeps (its oldest notes go first). */
export const MEMORY_MAX = 12_000

const DEFAULTS: AgentConfig = {
  purpose: '',
  instructions: '',
  model: null,
  thinking: null,
  tier: null,
  look: null,
  memory: false,
  ...DEFAULT_AGENT_SETUP
}

const toAgent = (f: AgentFile): Agent => ({
  id: f.id,
  name: f.name,
  builtin: f.builtin,
  ...DEFAULTS,
  ...f.config,
  // Efforts saved before the four levels ('off', 'minimal') read as Light.
  thinking: normalizeEffortOrNull(f.config.thinking),
  look: cleanLook(f.config.look),
  createdAt: f.createdAt,
  updatedAt: f.updatedAt
})

/** An agent row an older Cloth kept in the database. */
interface AgentRow {
  id: string
  name: string
  builtin: string | null
  config: string
}

const DRAFT_SYSTEM = `You set up AI agents for a developer tool. From the user's description, write a short name (1 to 3 words, Title Case, no quotes, no emoji, no word "Agent") and a purpose: one or two plain sentences saying what the agent does and when another agent should hand it work. Reply with JSON only: {"name": "...", "purpose": "..."}`

const INSTRUCTIONS_SYSTEM = `You write the instructions (system prompt) for an AI agent in a developer tool. The agent works in a chat with tools such as reading and editing files, running commands, searching the web and a knowledge base, skills and external MCP servers, depending on how it is set up.
Write in the second person ("You review…"). Be concrete: what to do first, how to work, what to check before finishing, what to report, and what never to do. Use short paragraphs or a few bullet lists, at most about 250 words. No title, no preamble, no closing remarks. Reply with the instructions only.`

const REWRITE_SYSTEM = `You edit the instructions (system prompt) of an AI agent. Apply the requested change and keep everything else as it is unless it contradicts the change. Keep the same voice and format. Reply with the full new instructions only, no preamble.`

/** Saved agents: a purpose, instructions, a model and what they may use. Every agent can run a chat and take work from other agents. */
export class AgentService {
  constructor(
    private ctx: Ctx,
    private providers: ProviderService,
    private settings: SettingsService
  ) {}

  /** The agent files as last read (null: read them again). */
  private cache: AgentFile[] | null = null

  private files(): AgentFile[] {
    if (this.cache) return this.cache
    this.seed()
    this.cache ??= readAgentFiles(this.settings.files)
    return this.cache
  }

  list(): Agent[] {
    return this.files()
      .map(toAgent)
      .sort((a, b) => Number(!!a.builtin) - Number(!!b.builtin) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
  }

  get(id: string): Agent {
    const f = this.files().find((x) => x.id === id)
    if (!f) throw new Error('Agent not found')
    return toAgent(f)
  }

  /** The folder the agent files are in. */
  folder(): string {
    return this.settings.files.path(AGENTS_DIR)
  }

  /** An agent file changed by hand: read them again. */
  reload(): void {
    this.cache = null
    this.changed()
  }

  /** Writes an agent's file (renamed when its name changed), keeping its id. */
  private write(a: Pick<AgentFile, 'id' | 'name' | 'builtin' | 'config'>): void {
    const all = this.cache ?? readAgentFiles(this.settings.files)
    const current = all.find((x) => x.id === a.id)
    // A file keeps its name until the agent is renamed (then it follows the new name).
    const file = current && current.name === a.name ? current.file : agentFileName(a.name, new Set(all.filter((x) => x.id !== a.id).map((x) => x.file.toLowerCase())))
    this.settings.files.writeText(`${AGENTS_DIR}/${file}`, agentFileText(a))
    if (current && current.file !== file) this.settings.files.remove(`${AGENTS_DIR}/${current.file}`)
    this.cache = null
  }

  private hasDatabaseAgents(): boolean {
    return !!this.ctx.db.prepare(`SELECT 1 FROM agents WHERE ${LIVE} LIMIT 1`).get()
  }

  /**
   * Agents an older Cloth kept in the database (or a test put there) move into agent files, keeping their ids.
   * The rows are kept as `backup.agents`. Scout and Worker stay in the database (see foldRetired).
   */
  private moveFromDatabase(): void {
    const rows = this.ctx.db.prepare(`SELECT id, name, builtin, config FROM agents WHERE ${LIVE}`).all() as unknown as AgentRow[]
    const existing = readAgentFiles(this.settings.files)
    this.cache = existing
    for (const r of rows) {
      // Agents saved before every agent could work everywhere carry asChat / asSubagent; drop them.
      const { asChat: _c, asSubagent: _s, ...config } = json<Partial<AgentConfig> & { asChat?: unknown; asSubagent?: unknown }>(r.config, {})
      const builtin = (r.builtin as AgentBuiltin | null) ?? null
      // A built-in already in the files stays as it is there.
      if (builtin && existing.some((f) => f.builtin === builtin)) continue
      this.write({ id: r.id, name: r.name, builtin, config: { ...DEFAULTS, ...config } })
      this.cache = readAgentFiles(this.settings.files)
    }
    this.ctx.kv.set('backup.agents', [...this.ctx.kv.get<AgentRow[]>('backup.agents', []), ...rows])
    this.ctx.db.prepare(`DELETE FROM agents WHERE ${LIVE}`).run()
    this.cache = null
  }

  /** Where an agent's memory is kept: one Markdown file per agent, beside the agents' own files. */
  private memoryFile(id: string): string {
    if (!/^[\w-]+$/.test(id)) throw new Error('Not an agent id')
    return join(this.settings.files.path(MEMORY_DIR), `${id}.md`)
  }

  /** An agent's memory notes ('' when it has none). */
  readMemory(id: string): string {
    const f = this.memoryFile(id)
    return existsSync(f) ? readFileSync(f, 'utf8') : ''
  }

  /** Replace an agent's memory; '' forgets everything. Kept to MEMORY_MAX characters, newest last. */
  writeMemory(id: string, text: string): string {
    const f = this.memoryFile(id)
    const clean = text.replace(/\r\n/g, '\n').trim()
    if (!clean) {
      rmSync(f, { force: true })
      return ''
    }
    const kept = clean.length > MEMORY_MAX ? clean.slice(clean.length - MEMORY_MAX).replace(/^[^\n]*\n/, '') : clean
    mkdirSync(this.settings.files.path(MEMORY_DIR), { recursive: true })
    writeFileSync(f, `${kept}\n`)
    return kept
  }

  find(id: string | null | undefined): Agent | null {
    if (!id) return null
    try {
      return this.get(id)
    } catch {
      return null
    }
  }

  /** An agent by name, for delegation ("hand this to UI reviewer"). */
  byName(name: string): Agent | null {
    const n = name.trim().toLowerCase()
    return this.list().find((a) => a.name.toLowerCase() === n) ?? null
  }

  builtin(kind: AgentBuiltin): Agent {
    return this.list().find((a) => a.builtin === kind)!
  }

  create(input: AgentInput & { template?: string } = {}, origin: AgentChangeOrigin = { source: 'app' }): Agent {
    const template = input.template ? AGENT_TEMPLATES.find((t) => t.id === input.template) : undefined
    const { template: _t, ...rest } = input
    const merged: AgentInput = { ...(template?.agent ?? {}), ...rest }
    const name = this.uniqueName(merged.name?.trim() || 'New agent')
    const id = newId('agt_')
    // Every new agent gets its own look; a duplicate or an import keeps the one it came with.
    const config: AgentConfig = { ...DEFAULTS, look: randomLook(), ...pickConfig(merged) }
    this.write({ id, name, builtin: null, config })
    const made = this.get(id)
    this.record(made.id, 'created', origin, snapshotOf(made))
    this.changed()
    return made
  }

  update(id: string, patch: AgentInput, origin: AgentChangeOrigin = { source: 'app' }): Agent {
    const cur = this.get(id)
    this.syncHistory(cur)
    const name = patch.name === undefined ? cur.name : patch.name.trim()
    if (!name) throw new Error('Give the agent a name')
    if (name.toLowerCase() !== cur.name.toLowerCase() && this.list().some((a) => a.id !== id && a.name.toLowerCase() === name.toLowerCase())) throw new Error(`There is already an agent called ${name}`)
    const { id: _i, name: _n, builtin: _b, createdAt: _c, updatedAt: _u, ...config } = { ...cur, ...pickConfig(patch) }
    // A built-in keeps its name and the access its role depends on.
    const fixed = cur.builtin ? BUILTINS[cur.builtin].fixed : {}
    this.write({ id, name: cur.builtin ? cur.name : name, builtin: cur.builtin, config: { ...config, ...fixed } })
    const next = this.get(id)
    this.record(id, 'edited', origin, snapshotOf(next))
    this.changed()
    return next
  }

  duplicate(id: string): Agent {
    const cur = this.get(id)
    const { id: _i, builtin: _b, createdAt: _c, updatedAt: _u, ...rest } = cur
    return this.create({ ...rest, name: `${cur.name} copy` })
  }

  remove(id: string, origin: AgentChangeOrigin = { source: 'app' }): void {
    const cur = this.get(id)
    if (cur.builtin) throw new Error(`${cur.name} is built in; you can edit it but not delete it`)
    this.syncHistory(cur)
    // Kept as it was, so it can be brought back from its history.
    this.record(id, 'deleted', origin, snapshotOf(cur), { changes: [] })
    const file = this.files().find((f) => f.id === id)!.file
    this.settings.files.remove(`${AGENTS_DIR}/${file}`)
    rmSync(this.memoryFile(id), { force: true })
    this.cache = null
    this.changed()
  }

  /** An agent's history, newest first. Changes made to its file by hand since the last version are recorded first. */
  history(id: string): AgentVersion[] {
    const cur = this.find(id)
    if (cur) this.syncHistory(cur)
    const rows = this.ctx.db.prepare('SELECT * FROM agent_versions WHERE agent_id = ? ORDER BY version DESC').all(id) as unknown as VersionRow[]
    return rows.map(fromRow)
  }

  /** Agents deleted since history was kept, as their last version left them (newest first), so they can be restored. */
  deleted(): AgentVersion[] {
    const rows = this.ctx.db
      .prepare(`SELECT v.* FROM agent_versions v JOIN (SELECT agent_id, MAX(version) AS top FROM agent_versions GROUP BY agent_id) t ON v.agent_id = t.agent_id AND v.version = t.top WHERE v.action = 'deleted' ORDER BY v.created_at DESC`)
      .all() as unknown as VersionRow[]
    const live = new Set(this.files().map((f) => f.id))
    return rows.map(fromRow).filter((v) => !live.has(v.agentId))
  }

  /**
   * Puts an agent back as `version` left it, as a new version (nothing in its history is lost). A deleted agent comes
   * back under its old id; a built-in keeps its name and the access its role needs.
   */
  rollback(id: string, version: number, origin: AgentChangeOrigin = { source: 'app' }): Agent {
    const row = this.ctx.db.prepare('SELECT * FROM agent_versions WHERE agent_id = ? AND version = ?').get(id, version) as unknown as VersionRow | undefined
    if (!row) throw new Error(`The agent has no version ${version}. Its history lists the versions there are.`)
    const target = fromRow(row)
    const note = origin.note ?? `Rolled back to version ${version}`
    const { name, builtin: _b, ...snap } = target.snapshot
    const cur = this.find(id)
    if (cur) {
      this.syncHistory(cur)
      if (sameSnapshot(snapshotOf(cur), { ...target.snapshot, builtin: cur.builtin })) throw new Error(`${cur.name} already matches version ${version}.`)
      const { builtin: _cb, name: _cn, ...want } = target.snapshot
      // Settings added since that version keep their current values.
      const before = this.topVersion(id)
      this.update(id, { ...want, name }, { ...origin, note })
      if (this.topVersion(id) === before) throw new Error(`${cur.name} already matches version ${version} in everything that can change.`)
      return this.relabel(id, 'rolled back')
    }
    const clash = this.byName(name)
    const restoredName = clash ? this.uniqueName(name) : name
    const fixed = target.snapshot.builtin ? BUILTINS[target.snapshot.builtin].fixed : {}
    this.write({ id, name: restoredName, builtin: target.snapshot.builtin && !this.list().some((a) => a.builtin === target.snapshot.builtin) ? target.snapshot.builtin : null, config: { ...DEFAULTS, ...pickConfig(snap), ...fixed } })
    const back = this.get(id)
    this.record(id, 'restored', { ...origin, note: origin.note ?? `Restored from version ${version}${clash ? `, as ${restoredName} (${name} was taken)` : ''}` }, snapshotOf(back))
    this.changed()
    return back
  }

  private topVersion(id: string): number {
    return (this.ctx.db.prepare('SELECT MAX(version) AS v FROM agent_versions WHERE agent_id = ?').get(id) as { v: number | null }).v ?? 0
  }

  /** The latest version was recorded as an edit by `update`; a rollback calls it what it is. */
  private relabel(id: string, action: AgentVersion['action']): Agent {
    this.ctx.db.prepare('UPDATE agent_versions SET action = ? WHERE agent_id = ? AND version = (SELECT MAX(version) FROM agent_versions WHERE agent_id = ?)').run(action, id, id)
    return this.get(id)
  }

  /**
   * Make sure the history ends with the agent as it is now: an agent made before history was kept gets its current
   * state as version 1 ('saved'), and one whose file was changed by hand since gets that as a version of its own.
   */
  private syncHistory(cur: Agent): void {
    const last = this.ctx.db.prepare('SELECT snapshot, action FROM agent_versions WHERE agent_id = ? ORDER BY version DESC LIMIT 1').get(cur.id) as { snapshot: string; action: string } | undefined
    const now = snapshotOf(cur)
    if (!last) return void this.record(cur.id, 'saved', { source: 'cloth', note: 'History starts here' }, now, { changes: [] })
    if (last.action === 'deleted') return
    if (sameSnapshot(json<AgentSnapshot>(last.snapshot, now), now)) return
    this.record(cur.id, 'edited', { source: 'file', note: 'Changed outside Cloth (its file was edited)' }, now)
  }

  private record(agentId: string, action: AgentVersion['action'], origin: AgentChangeOrigin, snapshot: AgentSnapshot, opts: { changes?: string[] } = {}): void {
    const prev = this.ctx.db.prepare('SELECT version, snapshot FROM agent_versions WHERE agent_id = ? ORDER BY version DESC LIMIT 1').get(agentId) as { version: number; snapshot: string } | undefined
    const changes = opts.changes ?? (prev ? changedKeys(json<AgentSnapshot>(prev.snapshot, snapshot), snapshot) : [])
    // An edit that changed nothing isn't a version.
    if (action === 'edited' && prev && !changes.length) return
    this.ctx.db
      .prepare('INSERT INTO agent_versions (id, agent_id, version, action, source, by, changes, note, snapshot, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(newId('agv_'), agentId, (prev?.version ?? 0) + 1, action, origin.source, origin.by?.trim().slice(0, 80) || null, JSON.stringify(changes), origin.note?.trim().slice(0, 500) || null, JSON.stringify(snapshot), Date.now())
    this.ctx.emit('agents', { type: 'history', agentId })
  }

  /** A name and purpose from a description, for the user to check before generating the agent. */
  async draft(description: string, model?: ModelRef | null, thinking: ThinkingLevel = 'off'): Promise<{ name: string; purpose: string }> {
    const ref = this.model(model)
    if (!description.trim()) throw new Error('Describe what the agent should do')
    const { text } = await this.providers.complete(ref, { system: DRAFT_SYSTEM, prompt: description.trim(), maxTokens: 400, temperature: 0.3, thinking })
    const parsed = parseJsonLoose<{ name?: string; purpose?: string }>(text)
    const name = (parsed?.name ?? '').replace(/["“”]/g, '').trim().slice(0, 40)
    const purpose = (parsed?.purpose ?? '').trim()
    if (!name || !purpose) throw new Error("The model's draft couldn't be read. Try again or another model.")
    return { name, purpose }
  }

  /** Write the agent's instructions from the description and the checked draft, and save it. */
  async generate(input: { description: string; name: string; purpose: string; model?: ModelRef | null; thinking?: ThinkingLevel; look?: AgentLook | null }): Promise<Agent> {
    const ref = this.model(input.model)
    const prompt = [`Agent name: ${input.name}`, `Purpose: ${input.purpose}`, '', 'What the user asked for:', input.description.trim()].join('\n')
    const { text } = await this.providers.complete(ref, { system: INSTRUCTIONS_SYSTEM, prompt, maxTokens: 1200, temperature: 0.4, thinking: input.thinking ?? 'off' })
    const instructions = clean(text)
    if (!instructions) throw new Error('The model returned no instructions. Try again or another model.')
    return this.create({ name: input.name, purpose: input.purpose, instructions, ...(cleanLook(input.look) ? { look: cleanLook(input.look) } : {}) })
  }

  /** The instructions with a change applied ("be stricter about mobile layouts"). Not saved. */
  async rewrite(instructions: string, request: string, model?: ModelRef | null, thinking: ThinkingLevel = 'off'): Promise<string> {
    const ref = this.model(model)
    if (!request.trim()) throw new Error('Say what to change')
    const prompt = `Current instructions:\n\n${instructions.trim() || '(empty)'}\n\nChange to make: ${request.trim()}`
    const { text } = await this.providers.complete(ref, { system: REWRITE_SYSTEM, prompt, maxTokens: 1600, temperature: 0.3, thinking })
    const out = clean(text)
    if (!out) throw new Error('The model returned nothing. Try again.')
    return out
  }

  private model(ref?: ModelRef | null): ModelRef {
    const m = ref ?? this.settings.get().defaultModel
    if (!m) throw new Error('Pick a model to write with (or set a default model in Settings)')
    return m
  }

  private uniqueName(name: string): string {
    const taken = new Set(this.list().map((a) => a.name.toLowerCase()))
    if (!taken.has(name.toLowerCase())) return name
    for (let i = 2; ; i++) if (!taken.has(`${name} ${i}`.toLowerCase())) return `${name} ${i}`
  }

  /** Jobs each agent was handed by another agent today and the six days before, by agent id, with what runs now. */
  activity(now = Date.now()): Record<string, AgentActivity> {
    const dayStarts = weekDayStarts(now)
    const rows = this.ctx.db.prepare("SELECT name, at, ok FROM usage_events WHERE kind = 'agent' AND at >= ?").all(dayStarts[0]) as { name: string; at: number; ok: number }[]
    const out: Record<string, AgentActivity> = {}
    const entry = (id: string) => (out[id] ??= { jobs: 0, failed: 0, lastAt: 0, days: [0, 0, 0, 0, 0, 0, 0], running: 0 })
    for (const r of rows) {
      const e = entry(r.name)
      e.jobs++
      if (!r.ok) e.failed++
      e.lastAt = Math.max(e.lastAt, r.at)
      let d = dayStarts.length - 1
      while (d > 0 && r.at < dayStarts[d]) d--
      e.days[d]++
    }
    for (const [id, l] of this.live) {
      const e = entry(id)
      e.running = l.descriptions.length
      e.current = l.descriptions.at(-1)
    }
    return out
  }

  /** Jobs running now, by agent id, so the Agents page can show them as it opens. */
  private live = new Map<string, { descriptions: string[] }>()

  /** Cloth handed `agentId` a job; the Agents page shows it travel out. */
  jobStarted(agentId: string, description: string): void {
    const l = this.live.get(agentId) ?? { descriptions: [] }
    l.descriptions.push(description)
    this.live.set(agentId, l)
    this.ctx.emit('agents', { type: 'job', agentId, state: 'start', description } satisfies AgentJobEvent)
  }

  /** The job ended; its result goes back to Cloth. */
  jobEnded(agentId: string, description: string, ok: boolean): void {
    const l = this.live.get(agentId)
    if (l) {
      const i = l.descriptions.lastIndexOf(description)
      l.descriptions.splice(i < 0 ? 0 : i, 1)
      if (!l.descriptions.length) this.live.delete(agentId)
    }
    this.ctx.emit('agents', { type: 'job', agentId, state: ok ? 'done' : 'failed', description } satisfies AgentJobEvent)
  }

  /** The built-ins exist as editable agents from the start (a deleted built-in file comes back). */
  private seeding = false
  private seed(): void {
    if (this.seeding) return
    this.seeding = true
    try {
      if (this.hasDatabaseAgents()) this.moveFromDatabase()
      this.foldRetired()
      let files = this.cache ?? readAgentFiles(this.settings.files)
      for (const kind of Object.keys(BUILTINS) as AgentBuiltin[]) {
        if (files.some((f) => f.builtin === kind)) continue
        const b = BUILTINS[kind]
        // An agent the user already made under this name (e.g. from the old Researcher template) becomes the built-in, keeping its setup.
        const mine = files.find((f) => !f.builtin && f.name.toLowerCase() === b.name.toLowerCase())
        if (mine) this.write({ id: mine.id, name: b.name, builtin: kind, config: { ...mine.config, ...b.fixed } })
        else this.write({ id: newId('agt_'), name: b.name, builtin: kind, config: { ...DEFAULTS, purpose: b.purpose, ...b.seed, ...b.fixed } })
        files = readAgentFiles(this.settings.files)
      }
      this.cache = files
      this.upgradeBuiltins(files)
    } finally {
      this.seeding = false
    }
  }

  /** A built-in still holding a text Cloth wrote and the user never changed gets the newer text; edited ones are left alone. */
  private upgradeBuiltins(files: AgentFile[]): void {
    const upgrades: { kind: AgentBuiltin; key: 'instructions' | 'purpose'; from: string; to: string }[] = [
      { kind: 'reviewer', key: 'instructions', from: REVIEWER_INSTRUCTIONS_V1, to: REVIEWER_INSTRUCTIONS },
      { kind: 'reviewer', key: 'purpose', from: REVIEWER_PURPOSE_V1, to: BUILTINS.reviewer.purpose }
    ]
    for (const kind of new Set(upgrades.map((u) => u.kind))) {
      const f = files.find((x) => x.builtin === kind)
      if (!f) continue
      const config = { ...f.config } as Record<string, unknown>
      let changed = false
      for (const u of upgrades.filter((x) => x.kind === kind)) {
        if (typeof config[u.key] === 'string' && (config[u.key] as string).trim() === u.from.trim()) {
          config[u.key] = u.to
          changed = true
        }
      }
      if (changed) this.write({ id: f.id, name: f.name, builtin: f.builtin, config })
    }
  }

  /**
   * Once: instructions the user gave the old Scout or Worker agent move to Settings → Subagents (which plain jobs
   * now use), when those are empty. Scout's win over Worker's; the old rows stay in the database untouched.
   */
  private foldRetired(): void {
    if (this.ctx.kv.get<boolean>('agents.retiredFolded', false)) return
    this.ctx.kv.set('agents.retiredFolded', true)
    const subagents = this.settings.get().subagents
    if (subagents.instructions.trim()) return
    const rows = this.ctx.db.prepare(`SELECT builtin, config FROM agents WHERE NOT ${LIVE}`).all() as { builtin: string; config: string }[]
    const text = RETIRED_BUILTINS.map((kind) => rows.find((r) => r.builtin === kind))
      .map((r) => (r ? json<Partial<AgentConfig>>(r.config, {}).instructions?.trim() : ''))
      .find(Boolean)
    if (text) this.settings.update({ subagents: { ...subagents, instructions: text } })
  }

  private changed(): void {
    this.ctx.emit('agents', { type: 'changed' })
  }
}

const KEYS: (keyof AgentConfig)[] = ['purpose', 'instructions', 'model', 'thinking', 'tier', 'look', 'memory', ...(Object.keys(DEFAULT_AGENT_SETUP) as (keyof AgentConfig)[])]
/** Midnight (local) of today and each of the six days before, oldest first. */
export function weekDayStarts(now: number): number[] {
  const d = new Date(now)
  d.setHours(0, 0, 0, 0)
  const out: number[] = []
  for (let i = 6; i >= 0; i--) {
    const day = new Date(d)
    day.setDate(d.getDate() - i)
    out.push(day.getTime())
  }
  return out
}

interface VersionRow {
  id: string
  agent_id: string
  version: number
  action: string
  source: string
  by: string | null
  changes: string
  note: string | null
  snapshot: string
  created_at: number
}

const fromRow = (r: VersionRow): AgentVersion => ({
  id: r.id,
  agentId: r.agent_id,
  version: r.version,
  at: r.created_at,
  action: r.action as AgentVersion['action'],
  source: r.source as AgentVersion['source'],
  by: r.by,
  changes: json<string[]>(r.changes, []),
  note: r.note,
  snapshot: json<AgentSnapshot>(r.snapshot, {} as AgentSnapshot)
})

/** Everything that defines an agent, in a fixed key order. */
export function snapshotOf(a: Agent): AgentSnapshot {
  const { id: _i, createdAt: _c, updatedAt: _u, ...rest } = a
  return Object.fromEntries(Object.keys(rest).sort().map((k) => [k, rest[k as keyof typeof rest]])) as AgentSnapshot
}

const stable = (v: unknown): string => JSON.stringify(v ?? null)

/** The settings that differ between two versions, in the order people read an agent: name, purpose, instructions, then the rest. */
export function changedKeys(a: Partial<AgentSnapshot>, b: Partial<AgentSnapshot>): string[] {
  const first = ['name', 'purpose', 'instructions', 'model', 'thinking', 'tier']
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => k !== 'builtin')
  const differ = keys.filter((k) => stable(a[k as keyof AgentSnapshot]) !== stable(b[k as keyof AgentSnapshot]))
  return [...first.filter((k) => differ.includes(k)), ...differ.filter((k) => !first.includes(k)).sort()]
}

const sameSnapshot = (a: Partial<AgentSnapshot>, b: Partial<AgentSnapshot>): boolean => changedKeys(a, b).length === 0

function pickConfig(input: AgentInput): Partial<AgentConfig> {
  const out: Partial<AgentConfig> = {}
  for (const k of KEYS) if (input[k as keyof AgentInput] !== undefined) (out as Record<string, unknown>)[k] = input[k as keyof AgentInput]
  return out
}

function clean(text: string): string {
  return text
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/^\s*```[a-z]*\n?|\n?```\s*$/g, '')
    .trim()
}
