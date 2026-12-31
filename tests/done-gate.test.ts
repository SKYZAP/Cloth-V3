import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai'
import { registerFauxProvider } from '@earendil-works/pi-ai/compat'
import type { ToolTrace } from '../src/shared/types'
import { claimSpecsDir } from '../src/main/agent/specs'
import { makeServices, until } from './helpers'

let faux: ReturnType<typeof registerFauxProvider> | null = null
afterEach(() => {
  faux?.unregister()
  faux = null
})

const RULE = 'id: no-console\nlanguage: TypeScript\nseverity: warning\nmessage: Use the logger.\nrule:\n  pattern: console.log($$$ARGS)\n'

function project() {
  const root = mkdtempSync(join(tmpdir(), 'cloth-done-gate-'))
  const files: Record<string, string> = { 'sgconfig.yml': 'ruleDirs: [rules]\n', 'rules/no-console.yml': RULE, 'a.ts': 'export const a = 1\n' }
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(join(root, rel, '..'), { recursive: true })
    writeFileSync(join(root, rel), text)
  }
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
  git('init', '-q')
  git('config', 'user.email', 'gate@example.com')
  git('config', 'user.name', 'Gate')
  git('add', '-A')
  git('commit', '-qm', 'base')
  return { root, base: git('rev-parse', '--short', 'HEAD') }
}

describe('finish_stage with the Done gate', () => {
  it('refuses twice, then shows the problems to the person, who can finish anyway', async () => {
    const env = makeServices()
    const { root, base } = project()
    const specs = claimSpecsDir(env.services.ctx.configDir, root)
    mkdirSync(join(specs, 'x'))
    writeFileSync(join(specs, 'x', 'log.md'), '| stage | decision | why | evidence |\n')
    writeFileSync(join(specs, 'x', 'proof.md'), 'Ran it.\nNo verification skill: nothing to run\n')
    const provider = env.services.providers.create({ name: 'faux', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:1/v1' })
    const s = env.services.chat.create({ model: { providerId: provider.id, modelId: 'faux-1' }, workspace: root, permissions: 'auto', knowledgeEnabled: false, skillsEnabled: false, customTools: false, subagents: false })
    env.services.chat.update(s.id, { workflow: { kind: 'spec-ship', stage: 'build', slug: 'x', base } })
    writeFileSync(join(root, 'a.ts'), 'export const a = 1\nconsole.log(a)\n')
    faux = registerFauxProvider({ api: 'openai-completions', provider: 'faux' })
    const finish = (id: string) => () => fauxAssistantMessage([fauxToolCall('finish_stage', { summary: ['Built AC-1'] }, { id })], { stopReason: 'toolUse' })
    faux.setResponses([finish('f1'), finish('f2'), finish('f3'), () => fauxAssistantMessage('Reviewing.')])
    await env.services.chat.send(s.id, 'build it')
    await until(() => !env.services.chat.isRunning(s.id))
    const traces = env.services.chat.messages(s.id).flatMap((m) => m.blocks).filter((b) => b.type === 'tool').map((b) => (b as { trace: ToolTrace }).trace)
    const byId = (id: string) => traces.find((t) => t.id === id)
    expect(byId('f1')?.status).toBe('error')
    expect(JSON.stringify(byId('f1'))).toContain('a.ts:2 [no-console, warning] Use the logger.')
    expect(byId('f2')?.status).toBe('error')
    expect(byId('f3')?.stageGate?.problems?.[0]).toContain('no-console')
    expect(env.services.chat.get(s.id).workflow).toMatchObject({ stage: 'build', refusals: 3 })

    await env.services.chat.advanceWorkflow(s.id)
    await until(() => !env.services.chat.isRunning(s.id))
    expect(env.services.chat.get(s.id).workflow?.stage).toBe('review')
    expect(env.services.chat.get(s.id).workflow?.refusals).toBeUndefined()
    expect(readFileSync(join(specs, 'x', 'log.md'), 'utf8')).toContain('| Build | Finished anyway with 1 problem the Done gate found | The person chose to | a.ts: 1 coding rule violation |')
  }, 30_000)

  it('lists a missing proof beside the rule problems, and on the card when it never comes', async () => {
    const env = makeServices()
    const { root, base } = project()
    const provider = env.services.providers.create({ name: 'faux', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:1/v1' })
    const s = env.services.chat.create({ model: { providerId: provider.id, modelId: 'faux-1' }, workspace: root, permissions: 'auto', knowledgeEnabled: false, skillsEnabled: false, customTools: false, subagents: false })
    env.services.chat.update(s.id, { workflow: { kind: 'spec-ship', stage: 'build', slug: 'x', base } })
    writeFileSync(join(root, 'a.ts'), 'export const a = 1\nconsole.log(a)\n')
    faux = registerFauxProvider({ api: 'openai-completions', provider: 'faux' })
    const finish = (id: string) => () => fauxAssistantMessage([fauxToolCall('finish_stage', { summary: ['Built AC-1'] }, { id })], { stopReason: 'toolUse' })
    faux.setResponses([finish('f1'), finish('f2'), finish('f3')])
    await env.services.chat.send(s.id, 'build it')
    await until(() => !env.services.chat.isRunning(s.id))
    const traces = env.services.chat.messages(s.id).flatMap((m) => m.blocks).filter((b) => b.type === 'tool').map((b) => (b as { trace: ToolTrace }).trace)
    expect(JSON.stringify(traces[0])).toContain('no-console')
    expect(JSON.stringify(traces[0])).toContain('principle-prove-it-works')
    expect(traces[2]?.stageGate?.problems).toEqual([expect.stringContaining('no-console'), 'Nothing shows the change works yet'])
  }, 30_000)
})
