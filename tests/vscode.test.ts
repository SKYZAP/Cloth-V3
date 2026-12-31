import { describe, expect, it } from 'vitest'
import { makeDiff } from '../src/main/agent/workspace'
import { checkCall, forPanel, panelEvent } from '../src/vscode/shared/calls'
import { splitPatches, withPatch, withoutPatches } from '../src/vscode/shared/patch'
import { fixRequest, refAttachment, refLabel, sameFolder } from '../src/vscode/shared/refs'
import { framePage, localPage, pageMoved } from '../src/vscode/shared/swatch-page'
import { diffsOf, partsOf, turnsOf } from '../src/vscode/webview/lib/turns'
import { remoteAllowed } from '../src/shared/remote'
import type { ToolTrace, UiBlock, UiMessage } from '../src/shared/types'

const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i + 1}`).join('\n') + '\n'

describe('what the VS Code panel may call', () => {
  it('chats and agents, and nothing that reaches keys, files or settings', () => {
    expect(() => checkCall('chat.send', ['ses_1', 'hi'])).not.toThrow()
    for (const path of ['settings.update', 'providers.update', 'providers.create', 'providers.loginOAuth', 'app.reset', 'remote.revoke', 'chat.remove', 'agents.remove', 'panel.readFile']) expect(() => checkCall(path, []), path).toThrow(/can't use/)
  })

  it('cannot move a chat to another folder or give itself more access than the menus offer', () => {
    expect(() => checkCall('chat.create', [{ permissions: 'manual' }])).not.toThrow()
    expect(() => checkCall('chat.create', [{ workspace: '/etc' }])).toThrow(/workspace/)
    expect(() => checkCall('chat.update', ['ses_1', { permissions: 'auto', extraWorkspaces: ['/'] }])).toThrow(/extraWorkspaces/)
    expect(() => checkCall('agents.update', ['agt_1', { mcpServers: null }])).toThrow(/mcpServers/)
  })

  it('every call it may make is one the link allows', () => {
    for (const path of ['chat.create', 'chat.useAgent', 'agents.generate', 'skills.list', 'providers.list', 'settings.get', 'projects.list', 'swatches.links', 'swatches.status']) expect(remoteAllowed(path)).toBe(true)
  })

  it('gets models without addresses or headers, and only two settings', () => {
    const provider = { id: 'p', name: 'Local', enabled: true, local: true, models: [], baseUrl: 'http://x', headers: { authorization: 'secret' }, hasApiKey: true }
    expect(forPanel('providers.list', [provider])).toEqual([{ id: 'p', name: 'Local', enabled: true, local: true, models: [], authType: undefined, hasApiKey: true, signedOut: false }])
    expect(forPanel('settings.get', { defaultModel: null, defaultPermissions: 'manual', remotePort: 7812 })).toEqual({ defaultModel: null, defaultPermissions: 'manual' })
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

describe('the transcript in the panel', () => {
  const tool = (id: string, name: string, more: Partial<ToolTrace> = {}): UiBlock => ({ type: 'tool', trace: { id, name, args: {}, status: 'ok', result: '', durationMs: 1, references: [], ...more } })
  const message = (id: string, role: 'user' | 'assistant', blocks: UiBlock[] = [], more: Partial<UiMessage> = {}): UiMessage => ({ id, role, blocks, createdAt: 1, ...more })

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
