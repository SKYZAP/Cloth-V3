import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { makeDiff } from '../src/main/agent/workspace'
import { checkCall, forPanel, panelEvent } from '../src/vscode/shared/calls'
import { splitPatches, withPatch, withoutPatches } from '../src/vscode/shared/patch'
import { fixRequest, refAttachment, refLabel, sameFolder } from '../src/vscode/shared/refs'
import { docsIn, specFile, specFolder } from '../src/vscode/shared/specs'
import { framePage, localPage, mockupPage, pageMoved } from '../src/vscode/shared/swatch-page'
import { flowOf, openCard, progressOf, stageLine, wayIn } from '../src/vscode/webview/lib/build'
import { diffsOf, inProject, partsOf, turnsOf } from '../src/vscode/webview/lib/turns'
import { REPO } from './helpers'
import { remoteAllowed } from '../src/shared/remote'
import type { ChatSession, SpecWorkflow, ToolTrace, UiBlock, UiMessage } from '../src/shared/types'

const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i + 1}`).join('\n') + '\n'

it('packs every page the extension opens', () => {
  const packed = readFileSync(join(REPO, 'vscode', '.vscodeignore'), 'utf8').split(/\r?\n/)
  const pages = [...readFileSync(join(REPO, 'scripts', 'build-vscode.mjs'), 'utf8').matchAll(/(\w+): 'src\/vscode\/webview\/\w+\.tsx'/g)].map((m) => m[1])
  expect(pages).toEqual(['webview', 'document'])
  for (const page of pages) expect(packed).toEqual(expect.arrayContaining([`!dist/${page}.js`, `!dist/${page}.css`]))
})

describe('what the VS Code panel may call', () => {
  it('chats and agents, and nothing that reaches keys, files or settings', () => {
    expect(() => checkCall('chat.send', ['ses_1', 'hi'])).not.toThrow()
    for (const path of ['panel.read', 'panel.list', 'providers.update', 'providers.create', 'providers.loginOAuth', 'app.reset', 'remote.revoke', 'chat.remove', 'agents.remove', 'panel.readFile']) expect(() => checkCall(path, []), path).toThrow(/can't use/)
  })

  it('cannot move a chat to another folder or give itself more access than the menus offer', () => {
    expect(() => checkCall('chat.create', [{ permissions: 'manual' }])).not.toThrow()
    expect(() => checkCall('chat.create', [{ workspace: '/etc' }])).toThrow(/workspace/)
    expect(() => checkCall('chat.update', ['ses_1', { permissions: 'auto', extraWorkspaces: ['/'] }])).toThrow(/extraWorkspaces/)
    expect(() => checkCall('agents.update', ['agt_1', { mcpServers: null }])).toThrow(/mcpServers/)
  })

  it('of the settings, only whether a build stops for approvals', () => {
    expect(() => checkCall('settings.update', [{ buildAutonomous: true }])).not.toThrow()
    expect(() => checkCall('settings.update', [{ buildAutonomous: true, webCaCertPath: '/x' }])).toThrow(/webCaCertPath/)
  })

  it('every call it may make is one the link allows', () => {
    for (const path of ['chat.create', 'chat.useAgent', 'agents.generate', 'skills.list', 'providers.list', 'settings.get', 'settings.update', 'chat.startWorkflow', 'chat.advanceWorkflow', 'panel.list', 'panel.read', 'panel.root', 'projects.list', 'swatches.links', 'swatches.status']) expect(remoteAllowed(path)).toBe(true)
  })

  it('gets models without addresses or headers, and only the settings it shows', () => {
    const provider = { id: 'p', name: 'Local', enabled: true, local: true, models: [], baseUrl: 'http://x', headers: { authorization: 'secret' }, hasApiKey: true }
    expect(forPanel('providers.list', [provider])).toEqual([{ id: 'p', name: 'Local', enabled: true, local: true, models: [], authType: undefined, hasApiKey: true, signedOut: false }])
    for (const path of ['settings.get', 'settings.update']) expect(forPanel(path, { defaultModel: null, defaultPermissions: 'manual', buildAutonomous: true, remotePort: 7812 })).toEqual({ defaultModel: null, defaultPermissions: 'manual', buildAutonomous: true })
    expect(panelEvent('chat', { type: 'start' })).toBe(true)
    expect(panelEvent('remote', {})).toBe(false)
    expect(panelEvent('providers', { type: 'changed', providerId: 'p' })).toBe(true)
    expect(panelEvent('providers', { type: 'oauth', providerId: 'p', status: 'auth_url', url: 'https://x' })).toBe(false)
  })
})

describe('showing a change in the editor', () => {
  const before = lines(30)
  const after = before.replace('line 4\n', 'line four\n').replace('line 25\n', 'line 25\n-- a comment\n++ more\n')

  it('makes the proposed file from the file and the diff', () => {
    const [patch] = splitPatches(makeDiff('src/a.ts', before, after).diff)
    expect(patch).toMatchObject({ path: 'src/a.ts', created: false, cut: false })
    expect(withPatch(before, patch)).toBe(after)
    expect(withPatch('something else\n', patch)).toBeNull()
  })

  it('keeps Windows line endings', () => {
    const crlf = (s: string) => s.replace(/\n/g, '\r\n')
    const [patch] = splitPatches(makeDiff('a.ts', crlf(before), crlf(after)).diff)
    expect(withPatch(crlf(before), patch)).toBe(crlf(after))
  })

  it('goes back through several changes to one file, and past later edits elsewhere in it', () => {
    const last = after.replace('line 12\n', 'line twelve\n')
    const patches = [makeDiff('a.ts', before, after).diff, makeDiff('a.ts', after, last).diff].flatMap(splitPatches)
    expect(withoutPatches(last, patches)).toBe(before)
    expect(withoutPatches(`${last}added later by hand\n`, patches)).toBe(`${before}added later by hand\n`)
  })

  it('handles files without a last line break, new files and several files in one diff', () => {
    const bare = splitPatches(makeDiff('b.ts', 'one\ntwo', 'one\nthree').diff)
    expect(withPatch('one\ntwo', bare[0])).toBe('one\nthree')
    const both = splitPatches(`${makeDiff('new.ts', null, 'a\nb\n').diff}\n${makeDiff('src/a.ts', before, after).diff}`)
    expect(both.map((p) => [p.path, p.created])).toEqual([['new.ts', true], ['src/a.ts', false]])
    expect(withPatch('', both[0])).toBe('a\nb\n')
    expect(withoutPatches('a\nb\n', [both[0]])).toBe('')
    expect(withPatch(before, both[1])).toBe(after)
  })

  it('does not guess at a diff that was cut short', () => {
    const [patch] = splitPatches(makeDiff('big.ts', '', lines(5000)).diff)
    expect(patch.cut).toBe(true)
    expect(withPatch('', patch)).toBeNull()
  })
})

describe('what the editor sends', () => {
  it('names the lines and says where they are', () => {
    expect(refLabel('src/search.ts', 3, 5, false)).toBe('search.ts:3-5')
    expect(refLabel('src\\search.ts', 3, 3, false)).toBe('search.ts:3')
    expect(refLabel('src/search.ts', 1, 40, true)).toBe('search.ts')
    expect(refAttachment({ path: 'web/index.html', from: 3, to: 5 }, '<p>')).toEqual({ name: 'index.html:3-5', mimeType: 'text/plain', text: 'web/index.html, lines 3 to 5\n\n<p>' })
  })

  it('writes one problem as a sentence and several as a list', () => {
    expect(fixRequest('a.ts', [{ line: 4, message: 'x is not defined', source: 'ts' }])).toBe('Fix this problem in a.ts, line 4: x is not defined (ts)')
    expect(fixRequest('a.ts', [{ line: 4, message: 'one' }, { line: 9, message: 'two' }])).toBe('Fix these problems in a.ts:\n\n- line 4: one\n- line 9: two')
  })

  it('knows the same folder however it is written', () => {
    expect(sameFolder('C:\\Code\\App', 'c:/code/app/')).toBe(true)
    expect(sameFolder('/home/a', '/home/A')).toBe(false)
    expect(sameFolder(null, null)).toBe(false)
  })
})

const tool = (id: string, name: string, more: Partial<ToolTrace> = {}): UiBlock => ({ type: 'tool', trace: { id, name, args: {}, status: 'ok', result: '', durationMs: 1, references: [], ...more } })
const message = (id: string, role: 'user' | 'assistant', blocks: UiBlock[] = [], more: Partial<UiMessage> = {}): UiMessage => ({ id, role, blocks, createdAt: 1, ...more })

describe('the transcript in the panel', () => {
  it('groups steps between texts and shows only the latest to-do list', () => {
    const parts = partsOf([tool('1', 'todo_write'), tool('2', 'read'), { type: 'thinking', text: 'hm' }, { type: 'text', text: 'Found it.' }, { type: 'text', text: ' ' }, tool('3', 'edit'), tool('4', 'todo_write'), tool('5', 'task')])
    expect(parts.map((p) => (p.kind === 'steps' ? `steps ${p.blocks.length}` : p.kind))).toEqual(['steps 2', 'text', 'steps 1', 'todos', 'run'])
  })

  it('keeps a plan in its reply, so building it leaves it readable', () => {
    const plan = { title: 'Track orders', goal: '', steps: ['Add a status'], notes: '' }
    expect(partsOf([tool('1', 'read'), tool('2', 'present_plan', { plan }), tool('3', 'present_plan', { plan, status: 'error' })]).map((p) => p.kind)).toEqual(['steps', 'plan', 'steps'])
  })

  it('gives a published swatch its own card, and leaves a failed one among the steps', () => {
    const swatch = { id: 'sw0123456789abcdef', title: 'Orders', version: 2, format: 'html' as const }
    const parts = partsOf([tool('1', 'read'), tool('2', 'publish_swatch', { swatch }), tool('3', 'publish_swatch', { swatch, status: 'error' })])
    expect(parts.map((p) => p.kind)).toEqual(['steps', 'swatch', 'steps'])
    expect(parts[1]).toEqual({ kind: 'swatch', swatch })
  })

  it('puts replies under the message they answer and leaves out shortened ones', () => {
    const turns = turnsOf([message('old', 'user', [], { archived: true }), message('u1', 'user'), message('a1', 'assistant'), message('a2', 'assistant'), message('u2', 'user')])
    expect(turns.map((t) => [t.user?.id, t.replies.map((r) => r.id)])).toEqual([['u1', ['a1', 'a2']], ['u2', []]])
  })

  it('collects the changes to one file that were not undone, oldest first', () => {
    const change = (path: string, diff: string, undone = false) => ({ path, diff, undone, kind: 'modify' as const, added: 1, removed: 0 })
    const traces = [tool('1', 'edit', { changes: [change('a', 'A1'), change('b', 'B1')] }), tool('2', 'edit', { changes: [change('a', 'A2', true)] }), tool('3', 'edit', { changes: [change('a', 'A3')] })].flatMap((b) => (b.type === 'tool' ? [b.trace] : []))
    expect(diffsOf(traces, 'a')).toEqual(['A1', 'A3'])
  })
})

describe('a build in the panel', () => {
  const round = { round: 1, questions: [{ title: 'Search by what?', recommendation: 'The name' }] }
  const gate = { stage: 'grill' as const, summary: ['People find an order'] }
  const flow = (stage: SpecWorkflow['stage']): SpecWorkflow => ({ kind: 'spec-ship', stage, slug: 'order-search' })
  const idea = message('u1', 'user', [{ type: 'text', text: 'Let people search' }], { workflowStage: 'grill' })
  const built = message('u2', 'user', [{ type: 'text', text: 'Approved the spec' }], { workflowStage: 'build' })
  const spec = message('a1', 'assistant', [tool('1', 'ask_questions', { questions: round }), tool('2', 'finish_stage', { stageGate: gate })])

  it('shows questions and results as cards, and a refused finish among the steps', () => {
    expect(partsOf([...spec.blocks, tool('3', 'finish_stage', { status: 'error' })]).map((p) => p.kind)).toEqual(['round', 'gate', 'steps'])
  })

  it('only the newest card can be answered', () => {
    expect(openCard(spec.blocks.flatMap((b) => (b.type === 'tool' ? [b.trace] : [])))).toBe('2')
    expect(openCard([])).toBeNull()
  })

  it('keeps the earlier stages on screen after they left the model’s context', () => {
    const old = message('u0', 'user', [], { archived: true })
    const past = [old, { ...idea, archived: true }, { ...spec, archived: true }, built]
    expect(turnsOf(past, flow('build')).map((t) => t.id)).toEqual(['u1', 'u2'])
    expect(turnsOf(past).map((t) => t.id)).toEqual(['u2'])
  })

  it('writes the idea as a message and each later stage as a line', () => {
    expect(stageLine(idea)).toBeNull()
    expect(stageLine(message('u', 'user'))).toBeNull()
    expect(stageLine(built)).toBe('Approved the spec · Build · step 2 of 3')
    expect(stageLine(message('u', 'user', [{ type: 'text', text: 'Started a Build' }], { workflowStage: 'grill' }))).toBe('Spec · step 1 of 3')
  })

  it('says where the build is, and leaves out the approval when nothing stops for it', () => {
    const steps = (...args: Parameters<typeof progressOf>) => progressOf(...args).steps.map((s) => `${s.text}: ${s.status}`)
    expect(steps(null, [], false, false)).toEqual(['Write the spec: next', 'You approve it: next', 'Build: next', 'Review: next'])
    expect(steps(flow('grill'), [idea, spec], false, false)).toEqual(['Spec: done', 'You approve it: now', 'Build: next', 'Review: next'])
    expect(steps(flow('build'), [built], true, true)).toEqual(['Spec: done', 'Build: now', 'Review: next'])
    expect(progressOf(flow('grill'), [idea, spec], false, false).title).toBe('Spec ready for you')
  })

  it('is over for the panel once the review is accepted', () => {
    expect(flowOf({ workflow: flow('review') } as ChatSession)?.stage).toBe('review')
    expect(flowOf({ workflow: flow('done') } as ChatSession)).toBeNull()
  })

  it('reads /build and /plan at the start of a message only', () => {
    expect(wayIn('/build search the orders')).toEqual({ name: 'build', rest: 'search the orders' })
    expect(wayIn('/plan')).toEqual({ name: 'plan', rest: '' })
    expect(wayIn('please /build it')).toBeNull()
    expect(wayIn('/builder x')).toBeNull()
  })

  it('opens the documents of a spec and nothing else', () => {
    expect(specFolder('order-search')).toBe('@specs/order-search')
    for (const slug of ['', '..', '../x', 'a/b', '/etc']) expect(() => specFolder(slug), slug).toThrow()
    expect(docsIn([{ name: 'proof.md', dir: false }, { name: 'spec.md', dir: false }, { name: 'notes.md', dir: false }, { name: 'mockup.html', dir: true }])).toEqual(['spec', 'proof'])
  })

  it('names a spec’s files shortly and keeps them out of the changed files', () => {
    expect(specFile('C:\\Users\\A B\\.cloth\\orders\\specs\\order-search\\spec.md')).toBe('order-search/spec.md')
    expect(specFile('/home/a/.cloth/orders/specs/README.md')).toBe('README.md')
    expect(specFile('src/specs/a/b.ts')).toBeNull()
    const change = (path: string) => ({ path, diff: '', kind: 'modify' as const, added: 1, removed: 0 })
    const traces = ['/h/.cloth/o/specs/x/spec.md', 'src/a.ts'].map((path, i): ToolTrace => ({ id: String(i), name: 'write', args: {}, status: 'ok', result: '', durationMs: 1, references: [], changes: [change(path)] }))
    expect(inProject(traces).map((t) => t.id)).toEqual(['1'])
  })

  it('shows the screens of a spec without running their scripts', () => {
    const page = mockupPage('Screens: <Orders>', '<p title="a">Hi</p><script>alert(1)</script>')
    expect(page).toContain('sandbox=""')
    expect(page).toContain('srcdoc="&lt;p title=&quot;a&quot;&gt;Hi')
    expect(page).not.toMatch(/<script|script-src/)
  })
})

describe('a swatch in an editor tab', () => {
  const up = { running: true, port: 7841, network: true, error: null }
  const local = { label: 'This computer', url: 'http://127.0.0.1:7841/s/sw0123456789abcdef/key', kind: 'local' as const }

  it('opens from this computer only, and says why when it cannot', () => {
    expect(localPage(up, [{ label: 'Wi-Fi', url: 'http://192.168.1.4:7841/s/a/b', kind: 'lan' }, local]).href).toBe(local.url)
    expect(() => localPage(up, [{ ...local, url: 'http://example.com/s/a/b' }])).toThrow(/no address/)
    expect(() => localPage(up, [{ ...local, url: 'nonsense' }])).toThrow(/no address/)
    expect(() => localPage({ ...up, running: false, error: 'Port 7841 is already in use.' }, [local])).toThrow('Port 7841 is already in use.')
  })

  it('frames only that address, and a title cannot add markup', () => {
    const html = framePage('"><script>x</script>', new URL(local.url), 3)
    expect(html).toContain('frame-src http://127.0.0.1:7841"')
    expect(html).toContain(`src="${local.url}?load=3"`)
    expect(html).not.toContain('<script>')
  })

  it('loads again when that swatch or its address changes, not for others', () => {
    expect(pageMoved({ type: 'changed', id: 'a' }, 'a')).toBe(true)
    expect(pageMoved({ type: 'changed', id: 'b' }, 'a')).toBe(false)
    expect(pageMoved({ type: 'status', status: up }, 'a')).toBe(true)
    expect(pageMoved({ type: 'thumbs', id: 'a' }, 'a')).toBe(false)
  })
})
