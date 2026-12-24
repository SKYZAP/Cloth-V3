import { describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ApprovalService } from '../src/main/agent/workspace'
import { searchWorkspaceFiles } from '../src/main/panel/files'
import { diffLineWords } from '../src/shared/word-diff'
import { makeServices } from './helpers'

describe('Chat backend hooks: forks, approvals, @ mentions, handoff, word diff', () => {
  it('forks a chat session at a specific turn or full history', () => {
    const { services } = makeServices()
    const chat = services.chat.create({ systemPrompt: 'Be concise.' })
    services.chat.update(chat.id, { title: 'Feature work', titleSource: 'user' })
    const raw = [
      { role: 'user', content: 'Turn 1', timestamp: 1000 },
      { role: 'assistant', content: [{ type: 'text', text: 'Reply 1' }], timestamp: 1001, api: 'openai-completions', provider: 'test', model: 'm', usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason: 'stop' },
      { role: 'user', content: 'Turn 2', timestamp: 2000 },
      { role: 'assistant', content: [{ type: 'text', text: 'Reply 2' }], timestamp: 2001, api: 'openai-completions', provider: 'test', model: 'm', usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason: 'stop' }
    ]
    services.ctx.db.prepare('UPDATE sessions SET messages = ? WHERE id = ?').run(JSON.stringify(raw), chat.id)

    const partial = services.chat.fork(chat.id, 'm1000')
    expect(partial.id).not.toBe(chat.id)
    expect(partial.title).toBe('Feature work (branch)')
    expect(partial.systemPrompt).toBe('Be concise.')
    expect(services.chat.messages(partial.id)).toHaveLength(2)

    const full = services.chat.fork(chat.id)
    expect(services.chat.messages(full.id)).toHaveLength(4)
  })

  it('captures optional deny reason on ApprovalService and lists all pending attention', async () => {
    const events: unknown[] = []
    const gate = new ApprovalService((e) => events.push(e))
    const pending = gate.request({ sessionId: 'sess-1', toolCallId: 'tc-1', kind: 'command', path: '.', command: 'rm -rf dist' })
    expect(gate.listAll()).toHaveLength(1)
    const id = gate.listAll()[0].id
    gate.resolve(id, 'deny', 'Use npm run clean instead')
    expect(await pending).toBe('deny')
    expect(gate.consumeReason('sess-1')).toBe('Use npm run clean instead')
    expect(gate.consumeReason('sess-1')).toBeNull()
    expect(gate.listAll()).toHaveLength(0)
  })

  it('searches workspace files for @ mentions while skipping gitignored and noise folders', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cloth-p3-files-'))
    writeFileSync(join(dir, '.gitignore'), 'ignored-dir/\n*.log\n')
    mkdirSync(join(dir, 'ignored-dir'))
    mkdirSync(join(dir, 'node_modules'))
    mkdirSync(join(dir, 'src', 'components'), { recursive: true })
    writeFileSync(join(dir, 'ignored-dir', 'secret.ts'), 'export {}')
    writeFileSync(join(dir, 'node_modules', 'pkg.js'), 'module.exports = {}')
    writeFileSync(join(dir, 'debug.log'), 'noisy')
    writeFileSync(join(dir, 'src', 'components', 'Button.tsx'), 'export const Button = () => null')
    writeFileSync(join(dir, 'src', 'app.ts'), 'export const app = 1')

    const all = await searchWorkspaceFiles(dir, '')
    expect(all).toContain('src/components/Button.tsx')
    expect(all).toContain('src/app.ts')
    expect(all.some((p) => p.includes('ignored-dir') || p.includes('node_modules') || p.endsWith('.log'))).toBe(false)

    const filtered = await searchWorkspaceFiles(dir, 'button')
    expect(filtered).toEqual(['src/components/Button.tsx'])

    const { services } = makeServices()
    const chat = services.chat.create({ workspace: dir })
    expect(await services.panel.searchFiles(chat.id, 'app')).toEqual(['src/app.ts'])
    const withDirs = await services.panel.searchFiles(chat.id, 'components', true)
    expect(withDirs).toContain('src/components/')
  })

  it('keeps local chat updates isolated until saveAsDefault is called, and tracks active desktop handoff', () => {
    const { services } = makeServices()
    const a = services.chat.create({})
    const b = services.chat.create({})
    services.chat.update(a.id, { title: 'Desktop chat', webEnabled: false }, { share: false })
    expect(services.chat.get(a.id).webEnabled).toBe(false)
    expect(services.chat.get(b.id).webEnabled).toBe(true)

    services.chat.saveAsDefault(a.id)
    expect(services.chat.get(b.id).webEnabled).toBe(false)

    services.chat.setActiveDesktop(a.id)
    expect(services.chat.activeDesktop()).toEqual({ id: a.id, title: 'Desktop chat' })
    services.chat.setActiveDesktop(null)
    expect(services.chat.activeDesktop()).toBeNull()
  })

  it('computes word-level diff highlights for modified lines', () => {
    const { left, right } = diffLineWords('const timeout = 5000', 'const timeout = 15000')
    expect(left.find((p) => p.changed)?.text).toBe('5000')
    expect(right.find((p) => p.changed)?.text).toBe('15000')
  })
})
