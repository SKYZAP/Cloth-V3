import { afterEach, describe, expect, it } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fauxAssistantMessage, fauxToolCall, getCurrentSystemPrompt, type Context } from '@earendil-works/pi-ai'
import { registerFauxProvider } from '@earendil-works/pi-ai/compat'
import type { ChatEvent, Permissions, ToolTrace } from '../src/shared/types'
import { DOCS_ONLY_REFUSAL, NO_COMMITS_REFUSAL, docsOnly, FLOW_STAGES, isDocPath, nextStage, stageNote, stageText, workflowSection, handoverText } from '../src/main/agent/workflow'
import { claimSpecsDir } from '../src/main/agent/specs'
import { makeServices } from './helpers'
import { git } from '../src/main/panel/git'
import { wait } from '@shared/time'

const system = (ctx: Context) => JSON.stringify(ctx.messages.filter((m) => (m.role as string) === 'system'))

let faux: ReturnType<typeof registerFauxProvider> | null = null
afterEach(() => {
  faux?.unregister()
  faux = null
})

function setup(permissions: Permissions = 'manual') {
  const env = makeServices()
  const root = mkdtempSync(join(tmpdir(), 'cloth-flow-'))
  const provider = env.services.providers.create({ name: 'faux', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:1/v1' })
  const session = env.services.chat.create({ model: { providerId: provider.id, modelId: 'faux-1' }, workspace: root, permissions, knowledgeEnabled: false, skillsEnabled: false, customTools: false, subagents: false })
  const specs = claimSpecsDir(env.services.ctx.configDir, root)
  const proven = (slug: string) => {
    mkdirSync(join(specs, slug), { recursive: true })
    writeFileSync(join(specs, slug, 'proof.md'), 'AC-1: ran it, saw it.\nNo verification skill: nothing to run\n')
  }
  return { ...env, root, session, specs, proven }
}

async function settle(env: ReturnType<typeof setup>) {
  for (let i = 0; i < 500; i++) {
    if (!env.services.chat.isRunning(env.session.id)) break
    await wait(10)
  }
  const msgs = env.services.chat.messages(env.session.id)
  const traces = msgs.flatMap((m) => m.blocks).filter((b) => b.type === 'tool').map((b) => (b as { trace: ToolTrace }).trace)
  return { msgs, traces }
}

async function replied(env: ReturnType<typeof setup>, text: string) {
  const said = () => env.services.chat.messages(env.session.id).some((m) => m.blocks.some((b) => b.type === 'text' && b.text === text))
  for (let i = 0; i < 500 && !said(); i++) await wait(10)
  return settle(env)
}

describe('Spec → Ship helpers', () => {
  it('allows only the glossary and docs/ before Build', () => {
    expect(isDocPath('GLOSSARY.md')).toBe(true)
    expect(isDocPath('docs/specs/x/spec.md')).toBe(true)
    expect(isDocPath('./docs/adr/0001-x.md')).toBe(true)
    expect(isDocPath('src/index.ts')).toBe(false)
    expect(isDocPath('docs/../src/x.ts')).toBe(false)
    expect(docsOnly({ kind: 'spec-ship', stage: 'grill', slug: null })).toBe(true)
    expect(docsOnly({ kind: 'spec-ship', stage: 'tickets', slug: 'x' })).toBe(true)
    expect(docsOnly({ kind: 'spec-ship', stage: 'build', slug: 'x' })).toBe(false)
    expect(docsOnly(null)).toBe(false)
  })

  it('walks one route: Grill (with the spec), Build, Review, Done', () => {
    expect(FLOW_STAGES).toEqual(['grill', 'build', 'review'])
    expect(['grill', 'build', 'review'].map((s) => nextStage(s as never))).toEqual(['build', 'review', 'done'])
    expect(nextStage('spec')).toBe('build')
    expect(nextStage('tickets')).toBe('build')
    expect(workflowSection({ kind: 'spec-ship', stage: 'tickets', slug: 'x' })).toContain('### Stage: Grill')
    expect(nextStage('done')).toBe('done')
    expect(workflowSection(null)).toBeNull()
    expect(workflowSection({ kind: 'spec-ship', stage: 'build', slug: 'saved-searches' })).toContain('~/.cloth/<project>/specs/saved-searches')
    expect(workflowSection({ kind: 'spec-ship', stage: 'build', slug: 'x' }, 'C:/Users/me/.cloth/shop/specs')).toContain('C:/Users/me/.cloth/shop/specs/<slug>/as-built.md')
    expect(stageText('build')).toBe('Approved the spec')
    expect(stageNote('build', 'x')).toContain('The spec is approved')
    expect(workflowSection({ kind: 'spec-ship', stage: 'grill', slug: null })).toContain('write mockup.html first')
    expect(isDocPath('docs/specs/x/mockup.html')).toBe(true)
    for (const stage of ['grill', 'build', 'review'] as const) expect(workflowSection({ kind: 'spec-ship', stage, slug: 'x' })).not.toMatch(/Quick|Preserve|Standard route/)
  })

  it('asks for criteria and assumptions, and keeps the work in the main agent', () => {
    const at = (stage: 'grill' | 'build' | 'review') => workflowSection({ kind: 'spec-ship', stage, slug: 'x' }) ?? ''
    expect(at('grill')).toContain('Acceptance criteria AC-1, AC-2')
    expect(at('grill')).toContain('word for word')
    expect(at('grill')).toContain('A fully specified request needs no round')
    expect(at('grill')).toContain('Read the files it touches yourself')
    expect(at('grill')).toContain('Build pins it with tests first')
    expect(at('build')).toContain('Criteria that pin existing behaviour come first')
    expect(at('grill')).toContain('Tickets only when the work splits')
    expect(at('build')).toContain('Build it yourself, test first')
    expect(at('build')).toContain('Without tickets, use no workers')
    expect(at('build')).toContain('one todo item per ticket ("Ticket 01: …")')
    expect(at('build')).toContain('the full suite once at the end')
    expect(at('build')).toContain('A bug fix starts with one command that fails on the exact symptom')
    expect(at('review')).toContain('undoes the fix and confirms the regression test then fails')
    expect(at('review')).toContain("don't rerun them unless something changed")
    expect(at('review')).toContain('whether it must be fixed before shipping')
    expect(at('review')).toContain('"Assumed: …"')
    expect(stageNote('done', 'x')).toContain('specs/README.md')
    expect(stageNote('done', 'x')).toContain("don't explore the code")
    expect(stageNote('done', 'x')).toContain('one `ask_user` question which to record')
  })

  it('ends Build with an as-built document written from the code, kept current by Review', () => {
    const build = workflowSection({ kind: 'spec-ship', stage: 'build', slug: 'x' }) ?? ''
    expect(build).toContain('write ~/.cloth/<project>/specs/<slug>/as-built.md from the code')
    expect(build).toContain('| AC | implemented in | tested by |')
    expect(workflowSection({ kind: 'spec-ship', stage: 'review', slug: 'x' })).toContain('update it')
    expect(handoverText({ slug: 'x', gates: [], said: [] })).toContain('as-built.md')
  })

  it('keeps the instructions short', () => {
    for (const stage of ['grill', 'build', 'review'] as const) expect((workflowSection({ kind: 'spec-ship', stage, slug: 'x' }) ?? '').length).toBeLessThan(7_000)
  })
})

const SPEC = '# Spec\n## State machine\n```mermaid\nstateDiagram-v2\n  [*] --> Saved: saves it\n```\n'
const history = async (root: string) => (await git(root, ['log', '--format=%s'])).stdout.trim().split('\n')

describe('Spec → Ship in a chat', () => {
  it('grills, gates, refuses code before Build, and moves stage by stage', async () => {
    const env = setup('plan')
    faux = registerFauxProvider({ api: 'openai-completions', provider: 'faux' })
    const seen: Context[] = []
    const push = (ctx: Context) => void seen.push(ctx)
    faux.setResponses([
      (ctx) => (push(ctx), fauxAssistantMessage([fauxToolCall('ask_questions', { round: 1, questions: [{ title: 'Where do they appear?', recommendation: 'Beside the search box.' }], recorded: 'Glossary +1 term' }, { id: 'q' })], { stopReason: 'toolUse' })),
      (ctx) => (push(ctx), fauxAssistantMessage([fauxToolCall('write', { path: 'GLOSSARY.md', content: '# Search\n' }, { id: 'g' }), fauxToolCall('write', { path: 'src/x.ts', content: 'x' }, { id: 'c' }), fauxToolCall('write', { path: `${env.specs}/saved-searches/spec.md`, content: SPEC }, { id: 's' })], { stopReason: 'toolUse' })),
      (ctx) => (push(ctx), fauxAssistantMessage([fauxToolCall('finish_stage', { summary: ['1 decision', '3 criteria'], files: ['GLOSSARY.md'], slug: 'Saved Searches' }, { id: 'f1' })], { stopReason: 'toolUse' })),
      (ctx) => (push(ctx), fauxAssistantMessage('Building.'))
    ])
    const started = await env.services.chat.startWorkflow(env.session.id, 'Add saved searches')
    expect(started).toMatchObject({ permissions: 'manual', workflow: { kind: 'spec-ship', stage: 'grill', slug: null } })
    const r1 = await settle(env)
    expect(seen).toHaveLength(1)
    expect(getCurrentSystemPrompt(seen[0].messages)).toContain('### Stage: Grill')
    expect(system(seen[0])).toMatch(/"name":"ask_questions"/)
    expect(r1.traces.find((t) => t.id === 'q')?.questions).toEqual({ round: 1, questions: [{ title: 'Where do they appear?', recommendation: 'Beside the search box.' }], recorded: 'Glossary +1 term' })
    expect(r1.msgs[0]).toMatchObject({ role: 'user', workflowStage: 'grill', blocks: [{ type: 'text', text: 'Add saved searches' }] })

    await env.services.chat.send(env.session.id, 'Q1: yes')
    const r2 = await settle(env)
    expect(readFileSync(join(env.root, 'GLOSSARY.md'), 'utf8')).toBe('# Search\n')
    expect(existsSync(join(env.root, 'src/x.ts'))).toBe(false)
    expect(r2.traces.find((t) => t.id === 'c')).toMatchObject({ status: 'error' })
    expect(r2.traces.find((t) => t.id === 'c')?.result).toContain(DOCS_ONLY_REFUSAL)
    expect(r2.traces.find((t) => t.id === 'f1')?.stageGate).toEqual({ stage: 'grill', summary: ['1 decision', '3 criteria'], files: ['GLOSSARY.md'] })
    expect(readFileSync(join(env.specs, 'saved-searches/spec.md'), 'utf8')).toBe(SPEC)
    expect(env.services.chat.get(env.session.id).workflow).toEqual({ kind: 'spec-ship', stage: 'grill', slug: 'saved-searches' })

    const advanced = await env.services.chat.advanceWorkflow(env.session.id)
    expect(advanced.workflow?.stage).toBe('build')
    const r3 = await settle(env)
    const buildPrompt = getCurrentSystemPrompt(seen[3].messages)
    expect(buildPrompt).toContain('### Stage: Build')
    expect(buildPrompt).not.toContain('### Stage: Grill')
    expect(system(seen[3])).not.toMatch(/"name":"ask_questions"/)
    const firstUser = JSON.stringify(seen[3].messages.find((m) => m.role === 'user'))
    expect(firstUser).toContain('Spec → Ship handover')
    expect(firstUser).toContain('1 decision')
    expect(firstUser).toContain('Q1: yes')
    expect(firstUser).toContain('Add saved searches')
    expect(JSON.stringify(seen[3].messages)).not.toContain('Where do they appear?')
    expect(env.services.chat.messages(env.session.id).some((m) => m.archived && m.blocks.some((b) => b.type === 'tool' && b.trace.id === 'q'))).toBe(true)
    const line = r3.msgs.filter((m) => m.role === 'user').at(-1)!
    expect(line).toMatchObject({ workflowStage: 'build', blocks: [{ type: 'text', text: 'Approved the spec' }] })

    expect(env.services.chat.stopWorkflow(env.session.id).workflow).toBeNull()
  }, 30_000)

  it('finishes the grilling only once the spec is written, then goes to Build', async () => {
    const env = setup('manual')
    faux = registerFauxProvider({ api: 'openai-completions', provider: 'faux' })
    faux.setResponses([
      () => fauxAssistantMessage([fauxToolCall('finish_stage', { summary: ['Fixed casing'] }, { id: 'a' })], { stopReason: 'toolUse' }),
      () => fauxAssistantMessage([fauxToolCall('write', { path: `${env.specs}/flag-casing/spec.md`, content: '# Casing' })], { stopReason: 'toolUse' }),
      () => fauxAssistantMessage([fauxToolCall('finish_stage', { summary: ['Fixed casing'], slug: 'flag-casing' }, { id: 'b' })], { stopReason: 'toolUse' }),
      () => fauxAssistantMessage([fauxToolCall('write', { path: `${env.specs}/flag-casing/spec.md`, content: SPEC })], { stopReason: 'toolUse' }),
      () => fauxAssistantMessage([fauxToolCall('finish_stage', { summary: ['Fixed casing', 'Assumed: nothing'], slug: 'flag-casing' }, { id: 'c' })], { stopReason: 'toolUse' }),
      () => fauxAssistantMessage('Building.')
    ])
    await env.services.chat.startWorkflow(env.session.id, 'Flag names should ignore case')
    const r = await settle(env)
    expect(r.traces.find((t) => t.id === 'a')?.result).toMatch(/give its slug/)
    expect(r.traces.find((t) => t.id === 'b')?.result).toMatch(/no state machine/)
    expect(r.traces.find((t) => t.id === 'c')?.stageGate).toMatchObject({ stage: 'grill' })
    expect(env.services.chat.get(env.session.id).workflow).toMatchObject({ stage: 'grill', slug: 'flag-casing' })
    const advanced = await env.services.chat.advanceWorkflow(env.session.id)
    expect(advanced.workflow?.stage).toBe('build')
    const r2 = await settle(env)
    expect(r2.msgs.filter((m) => m.role === 'user').at(-1)).toMatchObject({ workflowStage: 'build', blocks: [{ type: 'text', text: 'Approved the spec' }] })
  }, 30_000)

  it('goes from Build to Review on its own, and the review reports its findings', async () => {
    const env = setup('manual')
    env.proven('x')
    env.services.chat.update(env.session.id, { workflow: { kind: 'spec-ship', stage: 'build', slug: 'x' } })
    faux = registerFauxProvider({ api: 'openai-completions', provider: 'faux' })
    const seen: Context[] = []
    faux.setResponses([
      () => fauxAssistantMessage([fauxToolCall('finish_stage', { summary: ['Built AC-1–AC-4', 'Built here: a one-line change, because it was too small to brief', 'Unverified: nothing'] }, { id: 'b' })], { stopReason: 'toolUse' }),
      (ctx) => (
        seen.push(ctx),
        fauxAssistantMessage(
          [
            fauxToolCall(
              'finish_stage',
              {
                summary: ['2 findings'],
                findings: [
                  { axis: 'spec', fix: true, title: 'AC-2 untested', where: 'AC-2' },
                  { axis: 'standards', fix: false, title: ' ' }
                ]
              },
              { id: 'r' }
            )
          ],
          { stopReason: 'toolUse' }
        )
      )
    ])
    await env.services.chat.send(env.session.id, 'build it')
    const reviewed = () => env.services.chat.messages(env.session.id).some((m) => m.blocks.some((b) => b.type === 'tool' && b.trace.id === 'r' && b.trace.stageGate))
    for (let i = 0; i < 1500 && !(reviewed() && !env.services.chat.isRunning(env.session.id)); i++) await wait(10)
    const r = await settle(env)
    expect(env.services.chat.get(env.session.id).workflow?.stage).toBe('review')
    expect(getCurrentSystemPrompt(seen[0].messages)).toContain('### Stage: Review')
    expect(r.msgs.filter((m) => m.role === 'user').at(-1)).toMatchObject({ workflowStage: 'review', blocks: [{ type: 'text', text: 'Approved the build' }] })
    expect(r.traces.find((t) => t.id === 'r')?.stageGate?.findings).toEqual([{ axis: 'spec', fix: true, title: 'AC-2 untested', where: 'AC-2', status: 'open' }])
  }, 30_000)

  it('runs from the request to Done without asking when stopping for approvals is off, and commits nothing', async () => {
    const env = setup('manual')
    env.proven('feat')
    const g = (...args: string[]) => git(env.root, ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args])
    await g('init', '-q', '-b', 'main')
    await g('config', 'core.autocrlf', 'false')
    writeFileSync(join(env.root, 'README.md'), '# app')
    await g('add', '-A')
    await g('commit', '-q', '-m', 'start')
    env.services.settings.update({ buildAutonomous: true })
    faux = registerFauxProvider({ api: 'openai-completions', provider: 'faux' })
    const seen: Context[] = []
    const push = (ctx: Context) => void seen.push(ctx)
    const open = [{ axis: 'spec', fix: true, title: 'AC-2 is missing', status: 'open' }]
    const shell = process.platform === 'win32' ? 'powershell' : 'bash'
    faux.setResponses([
      (ctx) => (push(ctx), fauxAssistantMessage([fauxToolCall('write', { path: `${env.specs}/feat/spec.md`, content: SPEC })], { stopReason: 'toolUse' })),
      () => fauxAssistantMessage([fauxToolCall('finish_stage', { slug: 'feat', summary: ['Two criteria'] })], { stopReason: 'toolUse' }),
      (ctx) => (push(ctx), fauxAssistantMessage([fauxToolCall('write', { path: 'a.txt', content: 'a' }), fauxToolCall(shell, { command: 'git add -A && git commit -m "mine"' }, { id: 'commit' })], { stopReason: 'toolUse' })),
      () => fauxAssistantMessage([fauxToolCall('finish_stage', { summary: ['Built'] })], { stopReason: 'toolUse' }),
      () => fauxAssistantMessage([fauxToolCall('finish_stage', { summary: ['1 finding'], findings: open })], { stopReason: 'toolUse' }),
      (ctx) => (push(ctx), fauxAssistantMessage('Done, with AC-2 still missing.'))
    ])
    const started = await env.services.chat.startWorkflow(env.session.id, 'Add a')
    expect(started.workflow).toEqual({ kind: 'spec-ship', stage: 'grill', slug: null, autonomous: true })
    for (let i = 0; i < 1500 && !(env.services.chat.get(env.session.id).workflow?.stage === 'done' && !env.services.chat.isRunning(env.session.id) && seen.length === 3); i++) await wait(10)
    const { traces, msgs } = await settle(env)
    expect(seen).toHaveLength(3)
    expect(getCurrentSystemPrompt(seen[0].messages)).toContain('Nobody stops to approve')
    expect(getCurrentSystemPrompt(seen[1].messages)).toContain('## Permissions: Auto')
    for (const ctx of seen) expect(system(ctx)).not.toMatch(/"name":"ask_(user|questions)"/)
    expect(traces.find((t) => t.id === 'commit')?.result).toContain(NO_COMMITS_REFUSAL)
    expect(msgs.filter((m) => m.workflowStage).map((m) => m.blocks.map((b) => (b.type === 'text' ? b.text : '')).join(''))).toEqual(['Add a', 'Finished the spec', 'Finished the build', 'Finished the review'])
    expect(env.services.chat.get(env.session.id)).toMatchObject({ permissions: 'manual', workflow: { stage: 'done' } })
    expect(env.services.chat.pendingApprovals(env.session.id)).toEqual([])
    expect(await history(env.root)).toEqual(['start'])
    expect((await g('status', '--porcelain')).stdout.trim().split('\n').sort()).toEqual(['?? a.txt'])

    const again = env.services.chat.setWorkflowAutonomous(env.session.id, false)
    expect(again.workflow).not.toHaveProperty('autonomous')
  }, 30_000)

  it('needs a folder, and refuses to advance a chat that is not running it', async () => {
    const env = makeServices()
    const provider = env.services.providers.create({ name: 'faux', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:1/v1' })
    const s = env.services.chat.create({ model: { providerId: provider.id, modelId: 'faux-1' }, workspace: null })
    await expect(env.services.chat.startWorkflow(s.id)).rejects.toThrow(/needs a folder/)
    await expect(env.services.chat.advanceWorkflow(s.id)).rejects.toThrow(/not running/)
  })

  it('gives review-stage reviewers only the tools to read the change', async () => {
    const env = setup('manual')
    env.services.chat.update(env.session.id, { subagents: true, webEnabled: true, knowledgeEnabled: true, workflow: { kind: 'spec-ship', stage: 'review', slug: 'x' } })
    faux = registerFauxProvider({ api: 'openai-completions', provider: 'faux' })
    const seen: Context[] = []
    faux.setResponses([
      (ctx) => (seen.push(ctx), fauxAssistantMessage([fauxToolCall('task', { description: 'Review spec', prompt: 'Check the diff against docs/specs/x/spec.md', role: 'scout' }, { id: 't' })], { stopReason: 'toolUse' })),
      (ctx) => (seen.push(ctx), fauxAssistantMessage('Result: done. No findings.')),
      () => fauxAssistantMessage('Reviewed.')
    ])
    await env.services.chat.send(env.session.id, 'review it')
    await settle(env)
    expect(system(seen[0])).toMatch(/"name":"task"/)
    expect(system(seen[1])).not.toMatch(/"name":"task"/)
    expect(system(seen[1])).not.toMatch(/"name":"web_search"/)
    expect(system(seen[1])).not.toMatch(/"name":"rag_search"/)
    expect(system(seen[1])).toMatch(/"name":"read"/)
  }, 30_000)

  it('builds a worker in its own git copy and brings its files back uncommitted', async () => {
    const env = setup('manual')
    const g = (...args: string[]) => git(env.root, ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args])
    await g('init', '-q', '-b', 'main')
    await g('config', 'core.autocrlf', 'false')
    writeFileSync(join(env.root, 'README.md'), '# app')
    await g('add', '-A')
    await g('commit', '-q', '-m', 'start')
    env.services.chat.update(env.session.id, { subagents: true, workflow: { kind: 'spec-ship', stage: 'build', slug: 'feat' } })
    faux = registerFauxProvider({ api: 'openai-completions', provider: 'faux' })
    const seen: Context[] = []
    faux.setResponses([
      (ctx) => (seen.push(ctx), fauxAssistantMessage([fauxToolCall('task', { description: 'Ticket 01', prompt: 'Build docs/specs/feat/tickets/01', role: 'worker' }, { id: 't' })], { stopReason: 'toolUse' })),
      (ctx) => (seen.push(ctx), fauxAssistantMessage([fauxToolCall('write', { path: 'feature.txt', content: 'built' }, { id: 'w' })], { stopReason: 'toolUse' })),
      () => fauxAssistantMessage('Result: done. Wrote feature.txt.'),
      () => fauxAssistantMessage('Merged.')
    ])
    await env.services.chat.send(env.session.id, 'build ticket 01')
    const { traces } = await settle(env)
    const task = traces.find((t) => t.id === 't')!
    expect(task.result).toContain("now in the chat's folder, uncommitted (1 file)")
    expect(task.subagent?.files).toEqual(['feature.txt'])
    expect(readFileSync(join(env.root, 'feature.txt'), 'utf8')).toBe('built')
    expect((await git(env.root, ['branch', '--format=%(refname:short)'])).stdout.trim()).toBe('main')
    expect(await history(env.root)).toEqual(['start'])
    expect((await g('status', '--porcelain')).stdout.trim()).toBe('?? feature.txt')
    expect(system(seen[1])).toContain('cloth-worktrees')
  }, 60_000)

  it('runs a check in a throwaway copy with the uncommitted change, and keeps only its verdict and proof', async () => {
    const env = setup('manual')
    const g = (...args: string[]) => git(env.root, ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args])
    await g('init', '-q', '-b', 'main')
    await g('config', 'core.autocrlf', 'false')
    writeFileSync(join(env.root, 'README.md'), '# app')
    await g('add', '-A')
    await g('commit', '-q', '-m', 'start')
    writeFileSync(join(env.root, 'feature.txt'), 'built')
    env.services.chat.update(env.session.id, { subagents: true, workflow: { kind: 'spec-ship', stage: 'review', slug: 'feat' } })
    faux = registerFauxProvider({ api: 'openai-completions', provider: 'faux' })
    const seen: Context[] = []
    const report = ['Result: issues', '### Finding: feature.txt says built, not done', 'Criterion: AC-1', 'Command: `cat feature.txt`', 'Observed: built', 'Expected: done', 'Fix before ship: yes'].join('\n')
    faux.setResponses([
      (ctx) => (seen.push(ctx), fauxAssistantMessage([fauxToolCall('task', { description: 'Spec AC-1', prompt: 'Check AC-1', role: 'verifier' }, { id: 't' })], { stopReason: 'toolUse' })),
      (ctx) => (seen.push(ctx), fauxAssistantMessage([fauxToolCall('read', { path: 'feature.txt' }, { id: 'r' }), fauxToolCall('write', { path: 'probe.txt', content: 'scratch' }, { id: 'w' })], { stopReason: 'toolUse' })),
      () => fauxAssistantMessage(report),
      () => fauxAssistantMessage('Checked.')
    ])
    await env.services.chat.send(env.session.id, 'check AC-1')
    const { traces } = await settle(env)
    const task = traces.find((t) => t.id === 't')!
    expect(task.subagent).toMatchObject({ role: 'verifier', verdict: 'issues', proven: 1 })
    expect(task.result).toContain('Verdict: issues; 1 proven finding.')
    const inner = (task.subagent?.blocks ?? []).flatMap((b) => (b.type === 'tool' ? [b.trace] : []))
    expect(inner.find((t) => t.id === 'r')?.result).toContain('built')
    expect(inner.find((t) => t.id === 'w')?.status).not.toBe('error')
    expect(env.services.chat.pendingApprovals(env.session.id)).toEqual([])
    expect(existsSync(join(env.root, 'probe.txt'))).toBe(false)
    expect((await git(env.root, ['branch', '--format=%(refname:short)'])).stdout.trim()).toBe('main')
    expect(system(seen[1])).toContain('throwaway copy')
    expect(system(seen[1])).toContain('Result: pass | issues | blocked')
  }, 60_000)

  it('runs a second feature in the same chat: fresh context, its own folder, the earlier one untouched', async () => {
    const env = setup('manual')
    mkdirSync(join(env.specs, 'feat-a'), { recursive: true })
    writeFileSync(join(env.specs, 'feat-a/spec.md'), '# Feature A\n')
    writeFileSync(join(env.specs, 'README.md'), '# Specs\n\n- [feat-a](feat-a/spec.md): Feature A\n')
    env.services.chat.update(env.session.id, { workflow: { kind: 'spec-ship', stage: 'done', slug: 'feat-a' } })
    faux = registerFauxProvider({ api: 'openai-completions', provider: 'faux' })
    const seen: Context[] = []
    faux.setResponses([
      () => fauxAssistantMessage('The secret first-feature detail.'),
      (ctx) => (seen.push(ctx), fauxAssistantMessage([fauxToolCall('finish_stage', { summary: ['Settled'], slug: 'feat-a' }, { id: 'same' })], { stopReason: 'toolUse' })),
      () => fauxAssistantMessage([fauxToolCall('finish_stage', { summary: ['Settled'], slug: 'feat-b' }, { id: 'own' })], { stopReason: 'toolUse' })
    ])
    await env.services.chat.send(env.session.id, 'Thanks, looks good')
    await settle(env)
    await env.services.chat.startWorkflow(env.session.id, 'Now add feature B')
    const { traces } = await settle(env)
    const first = JSON.stringify(seen[0].messages.find((m) => m.role === 'user'))
    expect(first).toContain(`${env.specs}/feat-a/`)
    expect(first).toContain('Thanks, looks good')
    expect(JSON.stringify(seen[0].messages)).not.toContain('The secret first-feature detail.')
    expect(traces.find((t) => t.id === 'same')?.result).toMatch(/specs\/feat-a is an earlier, finished spec/)
    expect(env.services.chat.get(env.session.id).workflow).toMatchObject({ stage: 'grill', slug: 'feat-b' })
    expect(readFileSync(join(env.specs, 'feat-a/spec.md'), 'utf8')).toBe('# Feature A\n')
    expect(env.services.chat.messages(env.session.id).some((m) => m.archived && m.blocks.some((b) => b.type === 'text' && b.text === 'The secret first-feature detail.'))).toBe(true)
  }, 30_000)

  it('turns agents on for the workflow, and Build may finish without handing work to a worker', async () => {
    const env = setup('manual')
    env.proven('x')
    env.services.chat.update(env.session.id, { subagents: false, workflow: { kind: 'spec-ship', stage: 'build', slug: 'x' } })
    faux = registerFauxProvider({ api: 'openai-completions', provider: 'faux' })
    const seen: Context[] = []
    faux.setResponses([
      (ctx) => (seen.push(ctx), fauxAssistantMessage([fauxToolCall('finish_stage', { summary: ['Built'] }, { id: 'f1' })], { stopReason: 'toolUse' })),
      () => fauxAssistantMessage('Looking.')
    ])
    await env.services.chat.send(env.session.id, 'build it')
    const { traces } = await replied(env, 'Looking.')
    expect(system(seen[0])).toMatch(/"name":"task"/)
    expect(traces.find((t) => t.id === 'f1')?.stageGate).toMatchObject({ stage: 'build' })
  }, 30_000)

  it('finishes Build only once every ticket is ticked off or named as unfinished', async () => {
    const env = setup('manual')
    env.proven('feat')
    const dir = join(env.specs, 'feat/tickets')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, '01-a.md'), '# 01: A\n- [x] AC-1\n')
    writeFileSync(join(dir, '02-b.md'), '# 02: B\n- [x] AC-2\n- [ ] AC-3\n')
    env.services.chat.update(env.session.id, { workflow: { kind: 'spec-ship', stage: 'build', slug: 'feat' } })
    faux = registerFauxProvider({ api: 'openai-completions', provider: 'faux' })
    faux.setResponses([
      () => fauxAssistantMessage([fauxToolCall('finish_stage', { summary: ['Built', 'Built here: a one-line change, because it was too small to brief'] }, { id: 'a' })], { stopReason: 'toolUse' }),
      () => fauxAssistantMessage([fauxToolCall('finish_stage', { summary: ['Built', 'Built here: a one-line change, because it was too small to brief', 'Partly done: 02 (AC-3)'], unfinished: ['2'] }, { id: 'b' })], { stopReason: 'toolUse' }),
      () => fauxAssistantMessage('Looking.')
    ])
    await env.services.chat.send(env.session.id, 'build it')
    const { traces } = await replied(env, 'Looking.')
    expect(traces.find((t) => t.id === 'a')?.result).toMatch(/Ticket 02 still has unticked criteria/)
    expect(traces.find((t) => t.id === 'b')?.stageGate).toMatchObject({ stage: 'build' })
  }, 30_000)

  it('finishes Build only once the change is proven and the project has a verification skill', async () => {
    const env = setup('manual')
    env.services.chat.update(env.session.id, { workflow: { kind: 'spec-ship', stage: 'build', slug: 'feat' } })
    faux = registerFauxProvider({ api: 'openai-completions', provider: 'faux' })
    const finish = (id: string) => fauxToolCall('finish_stage', { summary: ['Built'] }, { id })
    const say = (...calls: ReturnType<typeof fauxToolCall>[]) => () => fauxAssistantMessage(calls, { stopReason: 'toolUse' })
    faux.setResponses([
      say(finish('a')),
      say(fauxToolCall('write', { path: `${env.specs}/feat/proof.md`, content: 'AC-1: saw it' })),
      say(finish('b')),
      say(fauxToolCall('write', { path: '.agents/skills/verify-app/SKILL.md', content: '---\nname: verify-app\ndescription: d\n---\nRun it.' })),
      say(finish('c')),
      () => fauxAssistantMessage('Looking.')
    ])
    env.services.chat.update(env.session.id, { permissions: 'auto' })
    await env.services.chat.send(env.session.id, 'build it')
    const { traces } = await replied(env, 'Looking.')
    expect(traces.find((t) => t.id === 'a')?.result).toContain('principle-prove-it-works')
    expect(traces.find((t) => t.id === 'b')?.result).toContain('create-verification-skill')
    expect(traces.find((t) => t.id === 'c')?.stageGate).toMatchObject({ stage: 'build' })
  }, 30_000)

  it('leaves what the wrap-up changed uncommitted, and lists the spec', async () => {
    const env = setup('manual')
    const g = (...args: string[]) => git(env.root, ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args])
    await g('init', '-q', '-b', 'main')
    await g('config', 'core.autocrlf', 'false')
    writeFileSync(join(env.root, 'README.md'), '# app')
    writeFileSync(join(env.root, 'mine.txt'), 'the person’s own work')
    await g('add', 'README.md')
    await g('commit', '-q', '-m', 'start')
    env.services.chat.update(env.session.id, { workflow: { kind: 'spec-ship', stage: 'review', slug: 'feat' } })
    faux = registerFauxProvider({ api: 'openai-completions', provider: 'faux' })
    faux.setResponses([
      () => fauxAssistantMessage([fauxToolCall('write', { path: `${env.specs}/feat/spec.md`, content: 'spec' }), fauxToolCall('write', { path: 'src/fix.ts', content: 'export {}' })], { stopReason: 'toolUse' }),
      () => fauxAssistantMessage('The workflow is done.')
    ])
    await env.services.chat.advanceWorkflow(env.session.id)
    await settle(env)
    expect(await history(env.root)).toEqual(['start'])
    expect(readFileSync(join(env.specs, 'README.md'), 'utf8')).toBe('# Specs\n\n- [feat](feat/spec.md): feat\n')
    expect((await g('status', '--porcelain', '-uall')).stdout.trim().split('\n').sort()).toEqual(['?? mine.txt', '?? src/fix.ts'])
  }, 30_000)

  it('finishes on its own after a review with nothing to fix, and hands the review the exact change', async () => {
    const env = setup('manual')
    env.proven('feat')
    const g = (...args: string[]) => git(env.root, ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args])
    await g('init', '-q', '-b', 'main')
    await g('config', 'core.autocrlf', 'false')
    writeFileSync(join(env.root, 'README.md'), '# app')
    await g('add', '-A')
    await g('commit', '-q', '-m', 'start')
    env.services.chat.update(env.session.id, { workflow: { kind: 'spec-ship', stage: 'spec', slug: 'feat' } })
    faux = registerFauxProvider({ api: 'openai-completions', provider: 'faux' })
    const seen: Context[] = []
    faux.setResponses([
      () => fauxAssistantMessage([fauxToolCall('write', { path: 'src/a.ts', content: 'export {}' })], { stopReason: 'toolUse' }),
      () => fauxAssistantMessage([fauxToolCall('finish_stage', { summary: ['Built', 'Built here: a one-line change, because it was too small to brief', 'Tests: 3 passed'] }, { id: 'b' })], { stopReason: 'toolUse' }),
      (ctx) => (seen.push(ctx), fauxAssistantMessage([fauxToolCall('finish_stage', { summary: ['1 finding'], findings: [{ axis: 'standards', fix: false, title: 'Name could be clearer' }] }, { id: 'r' })], { stopReason: 'toolUse' })),
      (ctx) => (seen.push(ctx), fauxAssistantMessage('Done: docs/specs/feat.'))
    ])
    await env.services.chat.advanceWorkflow(env.session.id)
    for (let i = 0; i < 1500 && !(env.services.chat.get(env.session.id).workflow?.stage === 'done' && !env.services.chat.isRunning(env.session.id) && seen.length === 2); i++) await wait(10)
    await settle(env)
    expect(env.services.chat.get(env.session.id).workflow?.stage).toBe('done')
    expect(await history(env.root)).toEqual(['start'])
    const reviewStart = JSON.stringify(seen[0].messages.find((m) => m.role === 'user'))
    expect(reviewStart).toContain('Tests: 3 passed')
    expect(reviewStart).toMatch(/The change: `git diff [0-9a-f]+`, 1 file: src\/a\.ts \(new, uncommitted\)/)
    expect(JSON.stringify(seen[1].messages.find((m) => m.role === 'user'))).toContain('Finding (standards, optional): Name could be clearer')
  }, 30_000)

  it('emits no approvals for documents before Build', async () => {
    const env = setup('manual')
    faux = registerFauxProvider({ api: 'openai-completions', provider: 'faux' })
    faux.setResponses([fauxAssistantMessage([fauxToolCall('write', { path: 'docs/adr/0001-x.md', content: 'x' }, { id: 'a' })], { stopReason: 'toolUse' }), fauxAssistantMessage('ok')])
    await env.services.chat.startWorkflow(env.session.id)
    await settle(env)
    expect(env.events.some((e) => e.channel === 'chat' && (e.payload as ChatEvent).type === 'approval')).toBe(false)
    expect(readFileSync(join(env.root, 'docs/adr/0001-x.md'), 'utf8')).toBe('x')
  }, 30_000)
})
