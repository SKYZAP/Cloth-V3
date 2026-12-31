import { afterEach, describe, expect, it, vi } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai'
import { registerFauxProvider } from '@earendil-works/pi-ai/compat'
import { git } from '../src/main/panel/git'
import { makeServices } from './helpers'
import { checksReport, cleanLog, installCommand, commitHeader, commitMessage, describe as describeTicket, failedChecks, parseJson, prBody, prTitle } from '../src/main/boards/report'
import { adfToText, defaultStateMap, htmlToText, projectIdentifiers, textToAdf, textToHtml } from '../src/main/boards/trackers'
import { goalOf, type TrackerState } from '../src/shared/boards'
import { BoardHub } from '../src/main/boards/hub'
import { buildIt, reviewIt, settled, specsOf, specText, useModel, writeSpec, type Services } from './helpers-boards'

let faux: ReturnType<typeof registerFauxProvider> | null = null
afterEach(() => {
  faux?.unregister()
  faux = null
  vi.unstubAllGlobals()
})

function fakePlane() {
  const states = [
    { id: 's-backlog', name: 'Backlog', group: 'backlog', sequence: 1 },
    { id: 's-todo', name: 'Todo', group: 'unstarted', sequence: 2 },
    { id: 's-spec', name: 'Spec review', group: 'unstarted', sequence: 3 },
    { id: 's-prog', name: 'In Progress', group: 'started', sequence: 4 },
    { id: 's-rev', name: 'In Review', group: 'started', sequence: 5 },
    { id: 's-done', name: 'Done', group: 'completed', sequence: 6 }
  ]
  const issues: Record<string, unknown>[] = [{ id: 'i-1', name: 'Old ticket', description_html: '<p>Already there</p>', state: 's-todo', priority: 'high', sequence_id: 1 }]
  const comments: string[] = []
  const calls: string[] = []
  const projects: Record<string, unknown>[] = [{ id: 'p-1', identifier: 'CL', name: 'Cloth app' }]
  const fetchMock = vi.fn(async (url: string, init: RequestInit = {}) => {
    const u = new URL(url)
    const method = init.method ?? 'GET'
    calls.push(`${method} ${u.pathname}`)
    expect((init.headers as Record<string, string>)['X-API-Key']).toBe('secret-tok-123')
    const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status })
    const path = u.pathname.replace('/api/v1/workspaces/team', '')
    if (path === '/projects/' && method === 'GET') return json({ results: projects })
    if (path === '/projects/' && method === 'POST') {
      const body = JSON.parse(String(init.body))
      if (projects.some((x) => x.identifier === body.identifier)) return json({ identifier: ['taken'] }, 400)
      const made = { id: `p-${projects.length + 1}`, identifier: body.identifier, name: body.name }
      projects.push(made)
      return json(made, 201)
    }
    if (/^\/projects\/[^/]+\/states\/$/.test(path)) return json({ results: states })
    if (/^\/projects\/p-[2-9]\/issues\/$/.test(path)) return json({ results: [], next_page_results: false })
    if (path === '/projects/p-1/issues/' && method === 'GET') return json({ results: issues, next_page_results: false })
    if (path === '/projects/p-1/issues/' && method === 'POST') {
      const body = JSON.parse(String(init.body))
      const made = { id: `i-${issues.length + 1}`, name: body.name, description_html: body.description_html, state: body.state, priority: 'none', sequence_id: issues.length + 1 }
      issues.unshift(made)
      return json(made, 201)
    }
    const m = /^\/projects\/p-1\/issues\/([^/]+)\/(comments\/)?$/.exec(path)
    if (m && m[2]) {
      comments.push(JSON.parse(String(init.body)).comment_html)
      return json({}, 201)
    }
    if (m && method === 'PATCH') {
      const issue = issues.find((i) => i.id === m[1])!
      Object.assign(issue, Object.fromEntries(Object.entries(JSON.parse(String(init.body))).map(([k, v]) => [k, v])))
      return json(issue)
    }
    return json({ detail: 'not found' }, 404)
  })
  vi.stubGlobal('fetch', fetchMock)
  return { issues, comments, calls, projects }
}

describe('boards helpers', () => {
  it('reads JSON from a fenced or bare reply', () => {
    expect(parseJson('Here:\n```json\n{"verdict":"approve"}\n```')).toEqual({ verdict: 'approve' })
    expect(parseJson('ok {"requirements":["a"]} done')).toEqual({ requirements: ['a'] })
    expect(parseJson('no json here')).toBeNull()
  })

  it('writes the goal and requirements, and reads the goal back', () => {
    const text = describeTicket('People see the token count.', ['Shows a count', 'Updates as you type'], ['Cost estimates'])
    expect(text).toContain('## Requirements\n- Shows a count')
    expect(goalOf(text)).toBe('People see the token count.')
    expect(goalOf('Written by a person')).toBe('Written by a person')
    expect(goalOf(htmlToText(textToHtml(text)))).toBe('People see the token count.')
    expect(adfToText(textToAdf(text))).toContain('- Updates as you type')
  })

  it('maps stages to the closest states', () => {
    const s = (id: string, name: string, group: TrackerState['group']): TrackerState => ({ id, name, group, custom: false })
    const map = defaultStateMap([s('b', 'Backlog', 'backlog'), s('t', 'Todo', 'unstarted'), s('p', 'In Progress', 'started'), s('r', 'In Review', 'started'), s('d', 'Done', 'completed')])
    expect(map).toEqual({ new: 'b', req: 't', build: 'p', rev: 'p', pr: 'r', merged: 'd' })
  })

  it('makes ticket key prefixes from a project name', () => {
    expect(projectIdentifiers('Billing service')).toEqual(['BS', 'BS2', 'BS3', 'BS4', 'BS5'])
    expect(projectIdentifiers('cloth')).toEqual(['CLOTH', 'CLOT2', 'CLOT3', 'CLOT4', 'CLOT5'])
    expect(projectIdentifiers('!!')[0]).toBe('PROJ')
  })
})

describe('boards', () => {
  it('connects, lists tickets by stage, and writes the spec onto the ticket in the tracker', async () => {
    const plane = fakePlane()
    const { services } = makeServices()
    useModel(services)
    await services.boardHub.connect({ kind: 'plane', baseUrl: 'https://plane.test', workspace: 'team', token: ' secret-tok-123 ' })
    services.boards.saveSettings('p-1', { trackerUpdates: true, repo: await gitRepo() })

    const o = services.boards.overview()
    expect(o.connection).toMatchObject({ kind: 'plane', label: 'plane.test · 1 project' })
    expect(o.settings?.stateMap).toMatchObject({ new: 's-backlog', req: 's-todo', build: 's-prog', rev: 's-prog', pr: 's-rev', merged: 's-done' })
    expect(o.tickets).toEqual([expect.objectContaining({ key: 'CL-1', stage: 'req', pipeline: null, priority: 'high' })])
    expect(JSON.stringify(o)).not.toContain('secret-tok')

    faux = registerFauxProvider({ api: 'openai-completions', provider: 'faux' })
    services.boards.saveSettings(o.projectId!, { approvals: true })
    faux.setResponses(writeSpec(specsOf(services), 'cl-2-pin-chats', specText(['Pins stay on top'], { out: ['Drag to reorder'] })))
    await services.boards.createTicket({ title: 'Pin chats', goal: 'Important chats stay at the top.', auto: true })
    const t = await settled(services, 'Pin chats')
    expect(t.pipeline).toMatchObject({ stage: 'req', status: 'needsYou', requirements: ['Pins stay on top'], outOfScope: ['Drag to reorder'], ship: { waiting: 'spec' } })
    const issue = plane.issues.find((i) => i.name === 'Pin chats')!
    expect(issue.state).toBe('s-todo')
    expect(String(issue.description_html)).toContain('Pins stay on top</li>')
    expect(String(issue.description_html)).toContain('<li>Missing → Written: the agent writes the file</li>')
    expect(goalOf(htmlToText(String(issue.description_html)))).toBe('Important chats stay at the top.')
    expect(plane.comments[0]).toContain('wrote the spec, with 1 acceptance criterion')
    services.boards.stop()
  }, 60_000)

  it('links a chat project to the Plane project with its name, or creates one', async () => {
    const plane = fakePlane()
    const { services } = makeServices()
    await services.boardHub.connect({ kind: 'plane', baseUrl: 'https://plane.test', workspace: 'team', token: 'secret-tok-123' })

    const same = services.projects.create({ name: 'cloth APP', folder: null })
    expect(await services.boards.linkChatProject(same.id)).toEqual({ kind: 'plane', projectId: 'p-1', name: 'Cloth app' })
    expect(plane.projects).toHaveLength(1)

    const fresh = services.projects.create({ name: 'Command Line', folder: 'E:/code/cli' })
    const link = await services.boards.linkChatProject(fresh.id)
    expect(plane.projects[1]).toMatchObject({ name: 'Command Line', identifier: 'CL2' })
    expect(services.boards.overview()).toMatchObject({ projectId: link.projectId, chatProjectId: fresh.id, settings: { repo: 'E:/code/cli' } })
    expect(Object.keys(services.boards.links()).sort()).toEqual([same.id, fresh.id].sort())

    services.boards.unlinkChatProject(same.id)
    expect(Object.keys(services.boards.links())).toEqual([fresh.id])
    services.boards.stop()
  })

  it('keeps every connected board and switches between them, by itself or after a restart', async () => {
    fakePlane()
    const { services } = makeServices()
    const local = await services.boardHub.connect({ kind: 'cloth' })
    services.boards.saveSettings(local.projectId!, { repo: 'E:/code/mine' })
    const plane = await services.boardHub.connect({ kind: 'plane', baseUrl: 'https://plane.test', workspace: 'team', token: 'secret-tok-123' })
    expect(plane).toMatchObject({ connection: { kind: 'plane' }, projectId: 'p-1' })
    expect(plane.boards).toEqual([{ kind: 'cloth', projectId: local.projectId, name: 'My board' }, { kind: 'plane', projectId: 'p-1', name: 'Cloth app' }])
    expect(JSON.stringify(plane)).not.toContain('secret-tok')

    expect(await services.boardHub.open('cloth', local.projectId!)).toMatchObject({ connection: { kind: 'cloth' }, projectId: local.projectId, settings: { repo: 'E:/code/mine' } })
    const again = new BoardHub(services.ctx, { runtime: services.runtime, agents: services.agents, settings: services.settings, projects: services.projects })
    expect(again.active.overview()).toMatchObject({ connection: { kind: 'cloth' }, boards: plane.boards })
    expect(await again.open('plane', 'p-1')).toMatchObject({ connection: { kind: 'plane' }, tickets: [{ key: 'CL-1' }] })
    expect(await again.disconnect()).toMatchObject({ connection: { kind: 'cloth' }, boards: [{ kind: 'cloth' }] })
    await expect(again.open('plane', 'p-1')).rejects.toThrow(/no longer connected/)
  })

  it('brings over the one connection an earlier Cloth saved, and the local board behind it', async () => {
    fakePlane()
    const { services } = makeServices()
    await services.boardHub.connect({ kind: 'cloth' })
    await services.boardHub.connect({ kind: 'plane', baseUrl: 'https://plane.test', workspace: 'team', token: 'secret-tok-123' })
    services.ctx.kv.set('boards.connections', {})
    services.ctx.kv.set('boards.project', 'p-1')
    const hub = new BoardHub(services.ctx, { runtime: services.runtime, agents: services.agents, settings: services.settings, projects: services.projects })
    await hub.active.sync()
    expect(hub.active.overview()).toMatchObject({ connection: { kind: 'plane' }, projectId: 'p-1' })
    expect(hub.active.overview().boards.map((b) => b.kind)).toEqual(['cloth', 'plane'])
  })

  it('starts with commits, PRs and ticket updates off, and keeps the other settings in range', async () => {
    fakePlane()
    const { services } = makeServices()
    await services.boardHub.connect({ kind: 'plane', baseUrl: 'https://plane.test', workspace: 'team', token: 'secret-tok-123' })
    expect(services.boards.overview().settings).toMatchObject({ git: 'none', trackerUpdates: false, approvals: false, reviewRounds: 2, checkFixes: 0, autoMerge: false })
    expect(services.boards.saveSettings('p-1', { autoMerge: true, reviewRounds: 9, checkFixes: -1 }).settings).toMatchObject({ autoMerge: false, reviewRounds: 5, checkFixes: 0 })
    expect(services.boards.saveSettings('p-1', { git: 'pr', autoMerge: true }).settings).toMatchObject({ git: 'pr', autoMerge: true })
    expect(services.boards.saveSettings('p-1', { git: 'commit' }).settings?.autoMerge).toBe(false)
    services.boards.stop()
  })

  it('with ticket updates off, reads the tracker but changes nothing in it', async () => {
    const plane = fakePlane()
    const { services } = makeServices()
    useModel(services)
    await services.boardHub.connect({ kind: 'plane', baseUrl: 'https://plane.test', workspace: 'team', token: 'secret-tok-123' })
    await expect(services.boards.createTicket({ title: 'New one', goal: 'g', auto: true })).rejects.toThrow(/Ticket updates are off/)

    services.boards.saveSettings('p-1', { repo: await gitRepo(), approvals: true })
    faux = registerFauxProvider({ api: 'openai-completions', provider: 'faux' })
    faux.setResponses(writeSpec(specsOf(services), 'cl-1-old-ticket', specText(['Keeps it'])))
    services.boards.handToAgents('i-1')
    const t = await settled(services, 'Old ticket')
    expect(t.pipeline).toMatchObject({ stage: 'req', status: 'needsYou', requirements: ['Keeps it'] })
    await services.boards.sync()
    expect(services.boards.overview().tickets[0].pipeline?.ship?.waiting).toBe('spec')
    expect(plane.calls.filter((c) => !c.startsWith('GET'))).toEqual([])
    expect(plane.comments).toEqual([])
    expect(plane.issues[0].state).toBe('s-todo')
    services.boards.stop()
  }, 60_000)
})

async function gitRepo(): Promise<string> {
  const root = mkdtempSync(join(tmpdir(), 'cloth-board-repo-'))
  const run = async (args: string[]) => {
    const r = await git(root, args)
    if (r.code !== 0) throw new Error(r.stderr)
  }
  await run(['init', '-q', '-b', 'main'])
  await run(['config', 'user.email', 'test@example.com'])
  await run(['config', 'user.name', 'Test'])
  writeFileSync(join(root, 'readme.md'), 'hello\n')
  await run(['add', '-A'])
  await run(['commit', '-q', '-m', 'start'])
  return root
}

describe('the Cloth board', () => {
  const SLUG = 'mb-1-add-notes'
  const buildResponses = (services: Services) => [...writeSpec(specsOf(services), SLUG), ...buildIt(specsOf(services), SLUG), ...reviewIt()]

  async function board() {
    const { services } = makeServices()
    useModel(services)
    const o = await services.boardHub.connect({ kind: 'cloth' })
    return { services, projectId: o.projectId! }
  }

  it('keeps projects and tickets on this computer, with no token, and records the agents as comments', async () => {
    const { services, projectId } = await board()
    const o = services.boards.overview()
    expect(o.connection).toMatchObject({ kind: 'cloth', label: 'On this computer · 1 project' })
    expect(o.projects).toEqual([expect.objectContaining({ name: 'My board' })])
    expect(o.settings?.stateMap).toEqual({ new: 'new', req: 'req', build: 'build', rev: 'rev', pr: 'pr', merged: 'merged' })

    await services.boards.createTicket({ title: 'Manual one', goal: '', auto: false })
    faux = registerFauxProvider({ api: 'openai-completions', provider: 'faux' })
    faux.setResponses([])
    await services.boards.createTicket({ title: 'Agent one', goal: 'Notes exist.', auto: true })
    const t = await settled(services, 'Agent one')
    expect(t).toMatchObject({ key: 'MB-2', stage: 'req', stateName: 'Spec', url: '', pipeline: { ship: { waiting: 'folder' } } })
    expect(t.pipeline?.note).toMatch(/code folder/)

    const more = await services.boards.createProject('Side project')
    expect(more.projects.map((p) => p.name)).toEqual(['My board', 'Side project'])
    expect(more.projectId).not.toBe(projectId)
    await expect(services.boards.createProject('side PROJECT')).rejects.toThrow(/already/)
    await services.boardHub.open('cloth', projectId)
    const manual = services.boards.overview().tickets.find((x) => x.title === 'Manual one')!
    expect((await services.boards.setGoal(manual.id, 'Something useful.')).tickets.find((x) => x.id === manual.id)?.description).toContain('Something useful.')
    expect((await services.boards.closeTicket(manual.id)).tickets.map((x) => x.title)).toEqual(['Agent one'])
    expect((await services.boards.deleteTicket(t.id)).tickets).toEqual([])

    await services.boardHub.disconnect()
    await services.boardHub.connect({ kind: 'cloth' })
    expect(services.boards.overview().projects).toHaveLength(2)
    services.boards.stop()
  })

  it('without commits, leaves the changes in a worktree and applies them to the code folder uncommitted', async () => {
    const { services, projectId } = await board()
    const repo = await gitRepo()
    services.boards.saveSettings(projectId, { repo })
    faux = registerFauxProvider({ api: 'openai-completions', provider: 'faux' })
    faux.setResponses(buildResponses(services))
    await services.boards.createTicket({ title: 'Add notes', goal: 'Notes exist.', auto: true })
    const t = await settled(services, 'Add notes')
    expect(t.pipeline?.note ?? '').not.toMatch(/error/i)
    expect(t).toMatchObject({ stage: 'pr', stateName: 'Ready', pipeline: { status: 'needsYou', files: 1, local: { mode: 'none', base: 'main' } } })
    const dir = t.pipeline!.local!.dir!
    expect(readFileSync(join(dir, 'notes.txt'), 'utf8')).toBe('from the agent\n')
    expect((await services.boards.changes(t.id))[0]).toMatchObject({ path: 'notes.txt', status: 'added', added: 1 })
    expect((await git(repo, ['log', '--oneline'])).stdout.trim().split('\n')).toHaveLength(1)
    expect((await git(repo, ['branch', '--format=%(refname:short)'])).stdout.trim()).toBe('main')
    expect(existsSync(join(repo, 'notes.txt'))).toBe(false)

    const after = await services.boards.applyChanges(t.id)
    expect(after.tickets).toEqual([])
    expect(after.done).toMatchObject([{ id: t.id, title: 'Add notes', how: 'applied' }])
    expect(after.done[0].at).toBeGreaterThan(0)
    expect(readFileSync(join(repo, 'notes.txt'), 'utf8').replace(/\r\n/g, '\n')).toBe('from the agent\n')
    expect((await git(repo, ['status', '--porcelain'])).stdout).toContain('notes.txt')
    expect((await git(repo, ['log', '--oneline'])).stdout.trim().split('\n')).toHaveLength(1)
    expect(existsSync(dir)).toBe(false)
    services.boards.stop()
  }, 60_000)

  it('builds in a copy when the code folder is not a git repository, and applies only when nothing clashes', async () => {
    const { services, projectId } = await board()
    const repo = mkdtempSync(join(tmpdir(), 'cloth-board-plain-'))
    writeFileSync(join(repo, 'readme.md'), 'hello\n')
    mkdirSync(join(repo, 'node_modules', 'x'), { recursive: true })
    writeFileSync(join(repo, 'node_modules', 'x', 'index.js'), '')
    services.boards.saveSettings(projectId, { repo })
    expect(services.boards.overview().repoGit).toBe(false)
    faux = registerFauxProvider({ api: 'openai-completions', provider: 'faux' })
    faux.setResponses(buildResponses(services))
    await services.boards.createTicket({ title: 'Add notes', goal: 'Notes exist.', auto: true })
    const t = await settled(services, 'Add notes')
    expect(t.pipeline?.note ?? '').not.toMatch(/error/i)
    expect(t.pipeline).toMatchObject({ status: 'needsYou', files: 1, local: { mode: 'copy' } })
    const dir = t.pipeline!.local!.dir!
    expect(readFileSync(join(dir, 'notes.txt'), 'utf8')).toBe('from the agent\n')
    expect((await services.boards.changes(t.id))[0]).toMatchObject({ path: 'notes.txt', status: 'added', added: 1 })
    expect(existsSync(join(dir, 'node_modules', 'x'))).toBe(false)
    expect(existsSync(join(repo, 'notes.txt'))).toBe(false)

    writeFileSync(join(repo, 'notes.txt'), 'mine\n')
    await expect(services.boards.applyChanges(t.id)).rejects.toThrow(/notes\.txt/)
    expect(readFileSync(join(repo, 'notes.txt'), 'utf8')).toBe('mine\n')
    rmSync(join(repo, 'notes.txt'))
    expect((await services.boards.applyChanges(t.id)).tickets).toEqual([])
    expect(readFileSync(join(repo, 'notes.txt'), 'utf8')).toBe('from the agent\n')
    expect(existsSync(dir)).toBe(false)
    services.boards.stop()
  }, 60_000)

  it('takes a chosen ticket key for a new project, and renames its tickets when the key changes', async () => {
    const { services, projectId } = await board()
    expect(services.boards.overview().projects[0].key).toBe('MB')
    const made = await services.boards.createProject('Website', ' web-x ')
    expect(made.projects.find((p) => p.name === 'Website')?.key).toBe('WEBX')
    await expect(services.boards.createProject('Docs', '1A')).rejects.toThrow(/starting with a letter/)
    await expect(services.boards.createProject('Docs', 'mb')).rejects.toThrow(/already uses MB/)
    expect((await services.boards.createProject('Mobile build')).projects.find((p) => p.name === 'Mobile build')?.key).toBe('MB2')

    await services.boardHub.open('cloth', projectId)
    await services.boards.createTicket({ title: 'First', goal: '', auto: false })
    faux = registerFauxProvider({ api: 'openai-completions', provider: 'faux' })
    faux.setResponses([])
    await services.boards.createTicket({ title: 'Second', goal: 'Something.', auto: true })
    expect(services.boards.overview().tickets.map((t) => t.key).sort()).toEqual(['MB-1', 'MB-2'])

    await expect(services.boards.setProjectKey(projectId, 'webx')).rejects.toThrow(/already uses WEBX/)
    const o = await services.boards.setProjectKey(projectId, 'cart')
    expect(o.projects.find((p) => p.id === projectId)?.key).toBe('CART')
    expect(o.tickets.map((t) => t.key).sort()).toEqual(['CART-1', 'CART-2'])
    const pipes = (services.boards as unknown as { pipes(): Record<string, { title: string; key: string }> }).pipes()
    expect(Object.values(pipes).find((x) => x.title === 'Second')?.key).toBe('CART-2')
    const next = await services.boards.createTicket({ title: 'Third', goal: '', auto: false })
    expect(next.tickets.find((t) => t.title === 'Third')?.key).toBe('CART-3')
    services.boards.stop()
  })

  it('renames and deletes projects on a Cloth board, keeping one to work in', async () => {
    const { services, projectId } = await board()
    await services.boards.createProject('Side project')
    expect((await services.boards.renameProject(projectId, 'Main work')).projects.map((p) => p.name)).toEqual(['Main work', 'Side project'])
    await expect(services.boards.renameProject(projectId, 'side PROJECT')).rejects.toThrow(/already/)
    await expect(services.boards.renameProject(projectId, '  ')).rejects.toThrow(/name/)
    await services.boardHub.open('cloth', projectId)
    await services.boards.createTicket({ title: 'Doomed', goal: '', auto: false })
    const after = await services.boards.deleteProject(projectId)
    expect(after.projects.map((p) => p.name)).toEqual(['Side project'])
    expect(after.projectId).toBe(after.projects[0].id)
    expect(after.tickets).toEqual([])
    const last = await services.boards.deleteProject(after.projectId!)
    expect(last.projects.map((p) => p.name)).toEqual(['My board'])
    services.boards.stop()
  })

  it('committing locally, makes a branch with the commit and pushes nothing', async () => {
    const { services, projectId } = await board()
    const repo = await gitRepo()
    services.boards.saveSettings(projectId, { repo, git: 'commit' })
    faux = registerFauxProvider({ api: 'openai-completions', provider: 'faux' })
    faux.setResponses(buildResponses(services))
    await services.boards.createTicket({ title: 'Add notes', goal: 'Notes exist.', auto: true })
    const t = await settled(services, 'Add notes')
    expect(t.pipeline).toMatchObject({ status: 'needsYou', branch: 'boards/mb-1', local: { mode: 'commit', branch: 'boards/mb-1', base: 'main' } })
    expect((await git(repo, ['log', '--format=%s', 'boards/mb-1', '-1'])).stdout.trim()).toBe('feat: add notes')
    expect((await git(repo, ['remote'])).stdout.trim()).toBe('')
    expect(existsSync(join(repo, 'notes.txt'))).toBe(false)

    expect((await services.boards.finish(t.id)).tickets).toEqual([])
    expect((await git(repo, ['rev-parse', '--verify', 'boards/mb-1'])).code).toBe(0)
    services.boards.stop()
  }, 60_000)
})

describe('failing checks', () => {
  it('picks failed check runs and statuses out of the rollup', () => {
    const failed = failedChecks([
      { name: 'test', status: 'COMPLETED', conclusion: 'FAILURE', detailsUrl: 'https://github.com/o/r/actions/runs/11/job/22' },
      { name: 'lint', status: 'COMPLETED', conclusion: 'SUCCESS' },
      { name: 'build', status: 'IN_PROGRESS' },
      { context: 'ci/external', state: 'ERROR', targetUrl: 'https://ci.example.com/1', description: 'Build broke' },
      { name: 'skipped', status: 'COMPLETED', conclusion: 'SKIPPED' }
    ])
    expect(failed).toEqual([
      { name: 'test', url: 'https://github.com/o/r/actions/runs/11/job/22', description: '' },
      { name: 'ci/external', url: 'https://ci.example.com/1', description: 'Build broke' }
    ])
  })

  it('writes the report the fixer reads, with logs fenced', () => {
    const text = checksReport([
      { name: 'test', url: 'https://x/1', description: '', log: 'FAIL src/a.test.ts' },
      { name: 'ci/external', url: '', description: 'Build broke', log: '' }
    ])
    expect(text).toContain('### test (https://x/1)')
    expect(text).toContain('```\nFAIL src/a.test.ts\n```')
    expect(text).toContain('### ci/external\nBuild broke\n(No log available.)')
  })
})

describe('commits and pull requests', () => {
  const t = { key: 'BB-2', title: 'Increase test coverage', url: 'http://plane.test/i/2' }

  it('writes one conventional commit for the change', () => {
    expect(commitMessage({ commit: { type: 'test', subject: 'Raise coverage to 80%' }, built: { summary: 'Added specs.', testing: [] } }, t)).toBe('test: raise coverage to 80%\n\nAdded specs.\n\nRefs: BB-2 http://plane.test/i/2')
    expect(commitMessage({}, t).split('\n')[0]).toBe('feat: increase test coverage')
    expect(commitMessage({ commit: { type: 'oops', subject: 'x' } }, t).split('\n')[0]).toBe('feat: x')
  })

  it('accepts only conventional commit headers from the fixer', () => {
    expect(commitHeader('fix(ci): generate the prisma client before tests')).toBe('fix(ci): generate the prisma client before tests')
    expect(commitHeader('BB-2: fix failing checks')).toBeNull()
    expect(commitHeader('whatever: x')).toBeNull()
    expect(commitHeader(undefined)).toBeNull()
  })

  it('titles and describes the PR the same way every time', () => {
    expect(prTitle(t)).toBe('[Cloth][BB-2] Increase test coverage')
    const body = prBody(t, { goal: 'Get to 80%.', requirements: ['Coverage is 80%'], outOfScope: ['E2E'], built: { summary: 'Added specs.', testing: ['npm test: passed'] }, research: { notes: [], assumptions: ['Jest config stays'] } }, ['src/a.spec.ts'])
    const headings = body.split('\n').filter((l) => l.startsWith('## '))
    expect(headings).toEqual(['## Summary', '## Ticket', '## Goal', '## Acceptance criteria', '## Out of scope', '## Changes', '## Testing', '## Assumptions'])
    expect(prBody(t, { goal: 'g', requirements: [], outOfScope: [] }, [], 'stateDiagram-v2')).toContain('## State machine\n```mermaid\nstateDiagram-v2\n```')
    expect(body).toContain('- [ ] Coverage is 80%')
    expect(body).toContain('[BB-2](http://plane.test/i/2)')
  })

  it('cleans CI logs for the fixer', () => {
    expect(cleanLog('Run-Test (22)\tUNKNOWN STEP\t2026-11-14T17:56:27.2827098Z     TypeError: \x1b[31mClass extends\x1b[39m')).toBe('    TypeError: Class extends')
  })
})


describe('worktree setup and step limits', () => {
  it('picks the install command from the lockfile', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cloth-deps-'))
    expect(installCommand(dir)).toBeNull()
    writeFileSync(join(dir, 'package.json'), '{}')
    expect(installCommand(dir)).toEqual({ cmd: 'npm', args: ['install', '--no-package-lock', '--no-audit', '--no-fund'] })
    writeFileSync(join(dir, 'package-lock.json'), '{}')
    expect(installCommand(dir)?.args[0]).toBe('ci')
    writeFileSync(join(dir, 'pnpm-lock.yaml'), '')
    expect(installCommand(dir)).toEqual({ cmd: 'pnpm', args: ['install', '--frozen-lockfile'] })
  })

  it('skips the install when node_modules is already there', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cloth-deps-'))
    writeFileSync(join(dir, 'package.json'), '{}')
    mkdirSync(join(dir, 'node_modules'))
    expect(installCommand(dir)).toBeNull()
  })

  it('asks an agent at its step limit to answer, then cuts it off with a clear error', async () => {
    const { services } = makeServices()
    const provider = services.providers.create({ name: 'faux', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:1/v1' })
    const model = { providerId: provider.id, modelId: 'faux-1' }
    const root = mkdtempSync(join(tmpdir(), 'cloth-steps-'))
    writeFileSync(join(root, 'a.txt'), 'a\n')
    const scope = { collectionIds: [], skillsEnabled: false, webEnabled: false, customTools: false, workspace: root, fileAccess: 'read' as const, permissions: () => 'manual' as const, autoApprove: () => 'none' as const, codeIntel: false }
    const read = (i: number) => fauxAssistantMessage([fauxToolCall('read', { path: 'a.txt' }, { id: `r${i}` })], { stopReason: 'toolUse' })
    let told = false
    faux = registerFauxProvider({ api: 'openai-completions', provider: 'faux' })
    faux.setResponses([read(1), read(2), (ctx) => ((told = JSON.stringify(ctx.messages).includes('step limit')), fauxAssistantMessage('Done: read a.txt.'))])
    const res = await services.runtime.run({ model, prompt: 'Read a.txt', scope, maxTurns: 2 })
    expect(told).toBe(true)
    expect(res.text).toBe('Done: read a.txt.')

    faux.setResponses([read(1), read(2), read(3), read(4), read(5)])
    await expect(services.runtime.run({ model, prompt: 'Read a.txt', scope, maxTurns: 2 })).rejects.toThrow(/Ran out of steps/)
  })
})
