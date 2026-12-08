// Dev-only: screenshots of the redesigned card pages (Models, Automations, Agents) at desktop and phone widths.
import type { BrowserWindow } from 'electron'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Services } from './services'
import { memoryLine } from '@shared/memory'

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function shot(win: BrowserWindow): Promise<Buffer> {
  const dbg = win.webContents.debugger
  if (!dbg.isAttached()) dbg.attach('1.3')
  const { data } = (await dbg.sendCommand('Page.captureScreenshot', { format: 'png' })) as { data: string }
  return Buffer.from(data, 'base64')
}

/** A Cloth board whose tickets show each card state: to do, building, in review, failing and done. */
async function seedBoard(s: Services, outDir: string): Promise<void> {
  const { mkdirSync } = await import('node:fs')
  const repo = join(outDir, 'board-repo')
  mkdirSync(join(repo, 'src', 'billing'), { recursive: true })
  writeFileSync(join(repo, 'src', 'billing', 'invoice-export.ts'), 'export {}\n')
  await s.boards.connect({ kind: 'cloth' })
  const o = s.boards.overview()
  s.boards.saveSettings(o.projectId!, { repo })
  const titles = [
    ['Export invoices as PDF', 'Customers download each invoice as a PDF.\n\n## Acceptance criteria\n- One PDF per invoice\n- Totals match the invoice page'],
    ['Dark mode for the settings page', 'Settings follows the system theme.'],
    ['Retry failed webhooks', 'Retry webhook deliveries with backoff, up to 5 times.'],
    ['Search orders by customer email', 'Support search by the customer email on the orders page.'],
    ['Rate-limit the login endpoint', 'Stop brute-force attempts on /login.'],
    ['Show delivery estimates at checkout', 'Estimate delivery from the warehouse and the address.']
  ]
  for (const [title, goal] of titles) await s.boards.createTicket({ title, goal, auto: false })
  const tickets = s.boards.overview().tickets
  const pipes = s.ctx.kv.get<Record<string, unknown>>('boards.pipelines', {})
  const base = { goal: '', requirements: ['A button on each invoice', 'The PDF matches the page'], outOfScope: [], sendBacks: 0, agents: { planner: null, reviewer: null, implementer: null }, updatedAt: Date.now() }
  const set = (i: number, p: Record<string, unknown>) => {
    const t = tickets.find((x) => x.title === titles[i][0])!
    pipes[`cloth:${t.id}`] = { ...base, goal: titles[i][1], projectId: o.projectId, key: t.key, title: t.title, ...p }
  }
  set(1, { stage: 'build', status: 'running', activity: 'Running the tests' })
  set(2, { stage: 'pr', status: 'needsYou', pr: { number: 41, url: 'https://github.com/example/shop/pull/41', checks: 'pass', merging: false, review: 'pending', confidence: { score: 84, verdict: 'high', sha: 'a' } } })
  set(3, { stage: 'pr', status: 'needsYou', pr: { number: 42, url: 'https://github.com/example/shop/pull/42', checks: 'fail', failing: ['test (ubuntu)'], merging: false, review: 'changes', confidence: { score: 52, verdict: 'low', sha: 'b' } } })
  set(4, { stage: 'pr', status: 'running', pr: { number: 40, url: 'https://github.com/example/shop/pull/40', checks: 'pass', merging: false, review: 'approved', confidence: { score: 91, verdict: 'high', sha: 'c' } } })
  set(5, { stage: 'req', status: 'running', activity: 'Researching the ticket' })
  s.ctx.kv.set('boards.pipelines', pipes)
}

export async function probeRedesign(win: BrowserWindow, s: Services, outDir: string, note: (m: string) => void): Promise<void> {
  const url = process.env.MOCK_LLM_URL ?? 'http://127.0.0.1:5055/v1'
  const a = s.providers.create({ name: 'Mock (local)', kind: 'openai-compatible', baseUrl: url })
  const b = s.providers.create({ name: 'Team gateway', kind: 'openai-compatible', baseUrl: url })
  await s.providers.refreshModels(a.id).catch(() => undefined)
  await s.providers.refreshModels(b.id).catch(() => undefined)
  const models = s.providers.list().flatMap((p) => p.models.map((m) => `${p.id}::${m.id}`))
  s.settings.update({ defaultModel: { providerId: a.id, modelId: 'mock-chat' }, starredModels: models.slice(0, 3) })
  for (const [name, purpose] of [
    ['Docs writer', 'Writes and updates READMEs, guides and changelogs from the code as it is.'],
    ['Test fixer', 'Runs the test suite, finds why a test fails and fixes the code or the test.'],
    ['Release captain', 'Prepares releases: notes, version bumps and the checks before a tag.']
  ])
    s.agents.create({ name, purpose })
  s.squads.create({ name: 'Product squad', extra: ['ux'] })
  const base = { agentId: null, tools: [], servers: [], collectionIds: [], skills: [], watch: null, commands: null }
  s.workflows.createAutomation({ name: 'Morning issue digest', automation: { ...base, prompt: 'Summarise the GitHub issues opened yesterday and post the digest to a chat.' }, cron: '30 8 * * 1-5', cronEnabled: true })
  s.workflows.createAutomation({ name: 'Pricing page watch', automation: { ...base, prompt: 'Tell me what changed on the pricing page.', watch: { kind: 'url', url: 'https://example.com/pricing', everyMinutes: 60 } }, cronEnabled: true })
  const old = s.workflows.createAutomation({ name: 'Lint on save', automation: { ...base, prompt: 'Run the linter on files that changed and fix what it finds.' }, cronEnabled: false })
  s.ctx.db.prepare('UPDATE workflows SET graph = ? WHERE id = ?').run(JSON.stringify({ nodes: [], edges: [], workspace: null, automation: { ...base, prompt: 'Run the linter on files that changed.', watch: { kind: 'files' } } }), old.id)
  s.workflows.retireFileWatches()
  win.webContents.reload()
  await wait(2500)
  const js = (code: string) => win.webContents.executeJavaScript(code)
  const pages = (process.env.CLOTH_PROBE_PAGES ?? 'Models').split(',')
  if (pages.includes('Boards')) {
    // Setup first (no provider yet), then a Cloth board with tickets in every card state.
    await js(`[...document.querySelectorAll('nav button')].find(b => (b.getAttribute('aria-label') || b.textContent).trim() === 'Boards')?.click()`)
    await wait(1500)
    writeFileSync(join(outDir, 'boards-setup.png'), await shot(win))
    await seedBoard(s, outDir)
    await js(`localStorage.removeItem('cloth.boards.setup')`)
    win.webContents.reload()
    await wait(2500)
  }
  if (pages.includes('Knowledge')) {
    // The bundled examples, and a memory of each kind, so both views have rows.
    await s.examples.load()
    s.memories.save({ scope: 'global', scopeId: 'global', content: 'Stage files by name, and commit only when asked.', tags: [] })
    s.memories.save({ scope: 'global', scopeId: 'global', content: 'Everything must work on macOS and Windows.', tags: ['auto-distilled'] })
    s.memories.save({ scope: 'repo', scopeId: join(outDir, 'Cloth-v3'), content: 'Edit CRLF files with the Edit tool, not scripts.', tags: ['auto-distilled', 'editing'], sourceSession: 'probe' })
    s.memories.save({ scope: 'agent', scopeId: 'builder', content: 'Run the smoke probe before sending screenshots.', tags: ['testing'] })
    win.webContents.reload()
    await wait(2500)
  }
  const navPages = pages.filter((p) => !['Plan', 'Squads', 'Folder', 'Setup', 'Export'].includes(p))
  for (const label of navPages) {
    await js(`[...document.querySelectorAll('nav button')].find(b => (b.getAttribute('aria-label') || b.textContent).trim() === ${JSON.stringify(label)})?.click()`)
    await wait(1200)
    const slug = label.toLowerCase().replace(/\s+/g, '-')
    writeFileSync(join(outDir, `${slug}-desktop.png`), await shot(win))
    // The window is at least 1024 wide; the phone layout is the Android client's (html.mobile), emulated here.
    const dbg = win.webContents.debugger
    await dbg.sendCommand('Emulation.setDeviceMetricsOverride', { width: 1024, height: 800, deviceScaleFactor: 1, mobile: false })
    await wait(900)
    writeFileSync(join(outDir, `${slug}-narrow.png`), await shot(win))
    await dbg.sendCommand('Emulation.setDeviceMetricsOverride', { width: 400, height: 860, deviceScaleFactor: 1, mobile: true })
    await js(`document.documentElement.classList.add('mobile'); document.querySelector('nav')?.closest('aside, nav')?.setAttribute('style', 'display:none')`)
    await wait(1200)
    writeFileSync(join(outDir, `${slug}-phone.png`), await shot(win))
    const narrow = await js(`[...document.querySelectorAll('main *, [role=list] *')].filter(e => e.getBoundingClientRect().right > innerWidth + 2).map(e => e.tagName + '.' + String(e.className).slice(0, 50)).slice(0, 5)`)
    note(`${label} phone overflow: ${JSON.stringify(narrow)}`)
    await js(`document.documentElement.classList.remove('mobile'); document.querySelector('nav')?.closest('aside, nav')?.removeAttribute('style')`)
    await dbg.sendCommand('Emulation.clearDeviceMetricsOverride')
    await wait(900)
    const wide = await js(`[...document.querySelectorAll('main *')].filter(e => e.getBoundingClientRect().right > innerWidth + 2).length`)
    note(`${label}: captured, overflowing elements=${wide}`)
  }
  if (pages.includes('Knowledge')) {
    await js(`[...document.querySelectorAll('nav button')].find(b => (b.getAttribute('aria-label') || b.textContent).trim() === 'Knowledge')?.click()`)
    await wait(1200)
    await js(`[...document.querySelectorAll('nav[aria-label=Knowledge] button')].find(b => b.textContent.startsWith('Memories'))?.click()`)
    await wait(1500)
    writeFileSync(join(outDir, 'knowledge-memories.png'), await shot(win))
    await js(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Forget…')?.click()`)
    await wait(800)
    writeFileSync(join(outDir, 'knowledge-forget.png'), await shot(win))
    await js(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Cancel')?.click()`)
    await js(`[...document.querySelectorAll('nav[aria-label=Knowledge] button')].find(b => b.textContent.startsWith('Collections'))?.click()`)
    await wait(1200)
    await js(`(() => { const i = document.querySelector('input[aria-label="Search all collections"]'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, 'undo the last commit'); i.dispatchEvent(new Event('input', { bubbles: true })); i.focus() })()`)
    await wait(400)
    writeFileSync(join(outDir, 'knowledge-search-typed.png'), await shot(win))
    note('memories in the header: ' + (await js(`document.querySelector('nav[aria-label=Knowledge]')?.textContent`)))
  }
  if (pages.includes('Squads')) {
    await js(`[...document.querySelectorAll('nav button')].find(b => (b.getAttribute('aria-label') || b.textContent).trim() === 'Agents')?.click()`)
    await wait(1500)
    writeFileSync(join(outDir, 'agents-header.png'), await shot(win))
    await js(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Squads')?.click()`)
    await wait(1200)
    writeFileSync(join(outDir, 'squads-modal.png'), await shot(win))
    await js(`[...document.querySelectorAll('[role=dialog] button')].find(b => b.textContent.trim() === 'Make a squad')?.click()`)
    await wait(800)
    writeFileSync(join(outDir, 'squads-make.png'), await shot(win))
    // Escape closes only the dialog on top.
    await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`)
    await wait(400)
    note('dialogs open after one Escape: ' + (await js(`document.querySelectorAll('[aria-modal="true"]').length`)))
    await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`)
    await wait(400)
  }
  if (pages.includes('Folder')) {
    // A chat that can change files, in a git repository: its first run moves it onto a branch of its own.
    const { mkdirSync, rmSync } = await import('node:fs')
    const { execFileSync } = await import('node:child_process')
    const repo = join(outDir, 'folder-repo')
    rmSync(repo, { recursive: true, force: true })
    mkdirSync(repo, { recursive: true })
    const g = (...args: string[]) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' })
    g('init', '-b', 'main')
    writeFileSync(join(repo, 'README.md'), '# Shop\n')
    g('add', '-A')
    g('-c', 'user.email=t@example.com', '-c', 'user.name=T', 'commit', '-m', 'first')
    const chat = s.chat.create({ model: { providerId: a.id, modelId: 'mock-chat' }, workspace: repo, permissions: 'manual', knowledgeEnabled: false, skillsEnabled: false, webEnabled: false })
    await s.chat.send(chat.id, 'Say hello.')
    for (let i = 0; i < 50 && s.chat.isRunning(chat.id); i++) await wait(200)
    note('folder chat worktree: ' + JSON.stringify(s.chat.get(chat.id).worktree?.branch ?? null))
    await js(`localStorage.setItem('cloth.chat', ${JSON.stringify(chat.id)})`)
    win.webContents.reload()
    await wait(2500)
    await js(`[...document.querySelectorAll('nav button')].find(b => (b.getAttribute('aria-label') || b.textContent).trim() === 'Chat')?.click()`)
    await wait(1500)
    await js(`document.querySelector('button[aria-label^="Folder:"]')?.click()`)
    await wait(800)
    writeFileSync(join(outDir, 'folder-menu.png'), await shot(win))
    await js(`document.querySelector('button[aria-label^="Folder:"]')?.click()`)
    await js(`[...document.querySelectorAll('button')].find(b => b.getAttribute('aria-label') === 'Git' || b.title === 'Git')?.click()`)
    await wait(1800)
    writeFileSync(join(outDir, 'git-panel-branch.png'), await shot(win))
  }
  if (pages.includes('Setup')) {
    // An agent with a long purpose: Setup must stay the panel's width, its switches in view.
    const bob = s.agents.create({ name: 'Bob', purpose: 'The board’s own agent: writes requirements for tickets, builds them, reviews the work and opens pull requests.' })
    const chat = s.chat.create({ model: { providerId: a.id, modelId: 'mock-chat' } })
    s.chat.useAgent(chat.id, bob.id)
    await js(`localStorage.setItem('cloth.chat', ${JSON.stringify(chat.id)})`)
    win.webContents.reload()
    await wait(2500)
    await js(`[...document.querySelectorAll('nav button')].find(b => (b.getAttribute('aria-label') || b.textContent).trim() === 'Chat')?.click()`)
    await wait(1500)
    await js(`document.querySelector('button[aria-label="Setup"]')?.click()`)
    await wait(1200)
    writeFileSync(join(outDir, 'setup-agent.png'), await shot(win))
    const measure = `(() => { const b = document.querySelector('button[aria-label^="Agent:"]'); const box = b?.parentElement?.parentElement; return box ? JSON.stringify({ scroll: box.scrollWidth, client: box.clientWidth }) : 'no setup' })()`
    note('setup overflow: ' + (await js(measure)))
    const dbg = win.webContents.debugger
    await dbg.sendCommand('Emulation.setDeviceMetricsOverride', { width: 1024, height: 900, deviceScaleFactor: 1, mobile: false })
    await wait(900)
    writeFileSync(join(outDir, 'setup-agent-narrow.png'), await shot(win))
    note('setup overflow at 1024: ' + (await js(measure)))
    await dbg.sendCommand('Emulation.clearDeviceMetricsOverride')
  }
  if (pages.includes('Export')) {
    // Both right-click menus offer an export: a chat's, and a project's (all its chats).
    const p = s.projects.create({ name: 'Shop' })
    for (const title of ['Fix the login bug', 'Price page copy']) s.chat.update(s.chat.create({ projectId: p.id }).id, { title })
    win.webContents.reload()
    await wait(2500)
    await js(`[...document.querySelectorAll('nav button')].find(b => (b.getAttribute('aria-label') || b.textContent).trim() === 'Chat')?.click()`)
    await wait(1500)
    const menuAt = (sel: string) => `(() => { const el = ${sel}; if (!el) return 'missing'; const r = el.getBoundingClientRect(); el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: r.left + 30, clientY: r.top + 10 })); return 'ok' })()`
    note('chat menu: ' + (await js(menuAt(`[...document.querySelectorAll('[data-chat-row]')].find(r => r.textContent.includes('Fix the login bug'))`))))
    await wait(600)
    writeFileSync(join(outDir, 'export-chat-menu.png'), await shot(win))
    note('chat menu items: ' + (await js(`[...document.querySelectorAll('[role=menu] [role^=menuitem]')].map(b => b.textContent.trim()).join(' | ')`)))
    await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
    await wait(400)
    note('project menu: ' + (await js(menuAt(`document.querySelector('[data-drop-group=${JSON.stringify(p.id)}]')`))))
    await wait(600)
    writeFileSync(join(outDir, 'export-project-menu.png'), await shot(win))
    note('project menu items: ' + (await js(`[...document.querySelectorAll('[role=menu] [role^=menuitem]')].map(b => b.textContent.trim()).join(' | ')`)))
  }
  if (pages.includes('Plan')) {
    const { mkdirSync } = await import('node:fs')
    const ws = join(outDir, 'workspace')
    mkdirSync(ws, { recursive: true })
    const chat = s.chat.create({ model: { providerId: a.id, modelId: 'mock-chat' }, workspace: ws, permissions: 'plan', knowledgeEnabled: false, skillsEnabled: false, webEnabled: false })
    await s.chat.send(chat.id, 'Plan order states for the shop.')
    for (let i = 0; i < 50 && s.chat.isRunning(chat.id); i++) await wait(200)
    await js(`localStorage.setItem('cloth.chat', ${JSON.stringify(chat.id)})`)
    win.webContents.reload()
    await wait(2500)
    await js(`[...document.querySelectorAll('nav button')].find(b => (b.getAttribute('aria-label') || b.textContent).trim() === 'Chat')?.click()`)
    await wait(1500)
    writeFileSync(join(outDir, 'plan-box.png'), await shot(win))
    await js(`[...document.querySelectorAll('button')].find(b => b.textContent.includes('Track orders from placed'))?.click()`)
    await wait(2000)
    writeFileSync(join(outDir, 'plan-panel.png'), await shot(win))
    await js(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'All plans')?.click()`)
    await wait(800)
    writeFileSync(join(outDir, 'plan-list.png'), await shot(win))
    note('plan files: ' + JSON.stringify((await import('node:fs')).readdirSync(join(s.ctx.configDir, 'plans'))))
  }
  if (pages.includes('Boards')) {
    await js(`[...document.querySelectorAll('nav button')].find(b => (b.getAttribute('aria-label') || b.textContent).trim() === 'Boards')?.click()`)
    await wait(1000)
    await js(`[...document.querySelectorAll('.holo-card')].find(b => b.textContent.includes('Export invoices'))?.click()`)
    await wait(1800)
    writeFileSync(join(outDir, 'boards-ticket.png'), await shot(win))
    await js(`[...document.querySelectorAll('.holo-card')].find(b => b.textContent.includes('Retry failed'))?.click()`)
    await wait(1500)
    writeFileSync(join(outDir, 'boards-ticket-pr.png'), await shot(win))
    await js(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Columns')?.click()`)
    await wait(1000)
    writeFileSync(join(outDir, 'boards-columns.png'), await shot(win))
    await js(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Gathered')?.click()`)
    note('boards ticket panel and columns captured')
  }
  if (pages.includes('Agents')) {
    await js(`[...document.querySelectorAll('nav button')].find(b => (b.getAttribute('aria-label') || b.textContent).trim() === 'Agents')?.click()`)
    await wait(1200)
    await js(`document.querySelector('section[aria-labelledby^="squad-"]')?.scrollIntoView({ block: 'center' })`)
    await wait(600)
    writeFileSync(join(outDir, 'agents-squads.png'), await shot(win))
    await js(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Talk to squad')?.click()`)
    await wait(800)
    writeFileSync(join(outDir, 'agents-squad-talk.png'), await shot(win))
    await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`)
    await wait(400)
    const mem = s.agents.list().find((x) => !x.builtin)!
    const day = (n: number) => new Date(Date.now() - n * 864e5)
    s.agents.writeMemory(mem.id, [memoryLine('Run the Windows e2e job before opening a PR', day(1), 'gone'), memoryLine('Sentence-case labels, no title case', day(2)), '- Keep CRLF files CRLF', memoryLine('Tests: npx vitest run; typecheck both configs', day(9))].join(String.fromCharCode(10)))
    await js(`[...document.querySelectorAll('button')].find(b => b.textContent.includes(${JSON.stringify(mem.name)}))?.click()`)
    await wait(1000)
    await js(`document.querySelector('[aria-label="Change memory"]')?.click()`)
    await wait(800)
    await js(`document.querySelector('[aria-label="Change memory"], [aria-label="Close memory"]')?.scrollIntoView({ block: 'start' })`)
    await wait(400)
    writeFileSync(join(outDir, 'agents-memory.png'), await shot(win))
    note('squads and memory captured')
    const { mkdirSync } = await import('node:fs')
    const sws = join(outDir, 'squad-ws')
    mkdirSync(sws, { recursive: true })
    const squad = s.squads.list()[0]
    const room = s.chat.create({ model: { providerId: a.id, modelId: 'mock-chat' }, workspace: sws, knowledgeEnabled: false, skillsEnabled: false, webEnabled: false })
    s.chat.update(room.id, { title: `${squad.name}: invoices as PDF` })
    await s.chat.startWorkflow(room.id, 'Customers can download each invoice as a PDF from the billing page.', squad.id).catch((e) => note(`squad room: ${String(e)}`))
    for (let i = 0; i < 50 && s.chat.isRunning(room.id); i++) await wait(200)
    await js(`localStorage.setItem('cloth.chat', ${JSON.stringify(room.id)})`)
    win.webContents.reload()
    await wait(2500)
    await js(`[...document.querySelectorAll('nav button')].find(b => (b.getAttribute('aria-label') || b.textContent).trim() === 'Chat')?.click()`)
    await wait(1500)
    await js(`document.querySelector('[role=log]')?.parentElement?.scrollTo({ top: 0 })`)
    await wait(400)
    writeFileSync(join(outDir, 'squad-room.png'), await shot(win))
    note('squad room captured')
  }
  if (pages.includes('Jobs')) {
    // A chat that started two background jobs: one reported back, one still has its own chat open.
    const { mkdirSync } = await import('node:fs')
    const { jobReportMessage } = await import('./agent/chat')
    const jws = join(outDir, 'jobs-ws')
    mkdirSync(jws, { recursive: true })
    const t0 = Date.now() - 600_000
    const usage = { input: 900, output: 120, cacheRead: 0, cacheWrite: 0, totalTokens: 1020, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.004 } }
    const reply = (text: string, at: number) => ({ role: 'assistant', content: [{ type: 'text', text }], api: 'openai-completions', provider: 'mock', model: 'mock-chat', usage, stopReason: 'stop', timestamp: at })
    const parent = s.chat.fromTranscript({ title: 'Flaky checkout tests', workspace: jws, agentId: null, messages: [] })
    const jobs = [
      { title: 'Map where ports are set', brief: 'Find every place the test server port is set (config, env, test setup). Report file paths with line numbers.', branch: null, report: 'Result: done\nThe port comes from three places: config/test.json:4 (4242), tests/setup.ts:12 (process.env.PORT ?? 4242) and scripts/e2e.sh:7 (hard-coded 4242). Two suites start servers at once on 4242, which is the flake.\nVerification: grep for 4242 and PORT across the repo.\nOpen questions: none.' },
      { title: 'Give each suite its own port', brief: 'Make each test suite pick a free port instead of 4242. Run the checkout tests 5 times to confirm.', branch: 'cloth/job/give-each-suite-its-own-port-a1b2c3', report: '' }
    ]
    const ids = jobs.map((j, i) => {
      const c = s.chat.fromTranscript({
        title: j.title,
        workspace: jws,
        agentId: null,
        origin: { kind: 'job', parentId: parent.id, toolCallId: `call_job${i}`, job: j.title, access: i ? 'operator' : 'reader' },
        messages: [
          { role: 'user', content: [{ type: 'text', text: `<job-brief from="${parent.id}">An agent in another chat started this job.</job-brief>` }, { type: 'text', text: j.brief }], timestamp: t0 + 60_000 },
          ...(j.report ? [reply(j.report, t0 + 200_000)] : [])
        ] as never
      })
      return c.id
    })
    const call = (i: number) => ({ type: 'toolCall', id: `call_job${i}`, name: 'task', arguments: { description: jobs[i].title, prompt: jobs[i].brief, background: true, ...(i ? { access: 'operator', worktree: true } : {}) } })
    const result = (i: number) => ({
      role: 'toolResult',
      toolCallId: `call_job${i}`,
      toolName: 'task',
      content: [{ type: 'text', text: 'Started in the background as its own chat.' }],
      details: { subagent: { role: i ? 'worker' : 'scout', access: i ? 'operator' : 'reader', description: jobs[i].title, model: 'mock-chat', blocks: [], running: false, chatId: ids[i], ...(jobs[i].branch ? { branch: jobs[i].branch } : {}) } },
      isError: false,
      timestamp: t0 + 30_000
    })
    s.chat.appendTranscript(parent.id, [
      { role: 'user', content: [{ type: 'text', text: 'The checkout tests fail about one run in five. Find out why and fix it.' }], timestamp: t0 },
      { role: 'assistant', content: [{ type: 'text', text: 'I’ll map where the port is set while a second job makes each suite use its own port.' }, call(0), call(1)], api: 'openai-completions', provider: 'mock', model: 'mock-chat', usage, stopReason: 'toolUse', timestamp: t0 + 20_000 },
      result(0),
      result(1),
      reply('Both jobs are running in the background; I’ll pick up their reports when they finish.', t0 + 40_000),
      jobReportMessage([{ chatId: ids[0], title: jobs[0].title, status: 'done', text: jobs[0].report }], t0 + 210_000),
      reply('The flake is two suites starting servers on port 4242 at once (config/test.json:4, tests/setup.ts:12, scripts/e2e.sh:7). The second job is still giving each suite its own port; I’ll check its run of the checkout tests when it reports.', t0 + 220_000)
    ] as never)
    await js(`localStorage.setItem('cloth.chat', ${JSON.stringify(parent.id)})`)
    win.webContents.reload()
    await wait(2500)
    await js(`[...document.querySelectorAll('nav button')].find(b => (b.getAttribute('aria-label') || b.textContent).trim() === 'Chat')?.click()`)
    await wait(1500)
    writeFileSync(join(outDir, 'jobs-parent.png'), await shot(win))
    await js(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Open its chat')?.click()`)
    await wait(1500)
    writeFileSync(join(outDir, 'jobs-child.png'), await shot(win))
    note('background jobs captured')
  }
  if (pages.includes('JobMerge')) {
    // A background job that finished on a branch of its own: its report, with Merge…, and its chat, with the branch panel.
    const { mkdirSync, rmSync } = await import('node:fs')
    const { execFileSync } = await import('node:child_process')
    const { jobReportMessage } = await import('./agent/chat')
    const ws = join(outDir, 'jobmerge-ws')
    rmSync(ws, { recursive: true, force: true })
    mkdirSync(join(ws, 'tests'), { recursive: true })
    mkdirSync(join(ws, 'config'), { recursive: true })
    const g = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=Probe', '-c', 'user.email=probe@localhost', ...args], { cwd, stdio: 'pipe' })
    writeFileSync(join(ws, 'config', 'test.json'), '{ "port": 4242 }\n')
    writeFileSync(join(ws, 'tests', 'setup.ts'), 'export const port = 4242\n')
    writeFileSync(join(ws, 'tests', 'e2e.sh'), 'PORT=4242 npm test\n')
    g(ws, 'init', '-q', '-b', 'main')
    g(ws, 'add', '-A')
    g(ws, 'commit', '-qm', 'Checkout tests')
    const t0 = Date.now() - 600_000
    const usage = { input: 900, output: 120, cacheRead: 0, cacheWrite: 0, totalTokens: 1020, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.004 } }
    const reply = (text: string, at: number) => ({ role: 'assistant', content: [{ type: 'text', text }], api: 'openai-completions', provider: 'mock', model: 'mock-chat', usage, stopReason: 'stop', timestamp: at })
    const parent = s.chat.fromTranscript({ title: 'Flaky checkout tests', workspace: ws, agentId: null, messages: [] })
    const title = 'Give each suite its own port'
    const brief = 'Make each test suite pick a free port instead of 4242. Run the checkout tests 5 times to confirm.'
    const report = 'Result: done\nEach suite now asks the OS for a free port (tests/free-port.ts) and passes it on; config/test.json no longer fixes 4242.\nVerification: ran the checkout tests 5 times, all passed.\nOpen questions: none.'
    const job = s.chat.fromTranscript({
      title,
      workspace: ws,
      agentId: null,
      origin: { kind: 'job', parentId: parent.id, toolCallId: 'call_job0', job: title, access: 'operator' },
      messages: [
        { role: 'user', content: [{ type: 'text', text: `<job-brief from="${parent.id}">An agent in another chat started this job.</job-brief>` }, { type: 'text', text: brief }], timestamp: t0 + 60_000 },
        reply(report, t0 + 200_000)
      ] as never
    })
    const st = await s.worktrees.start(job.id)
    const jws = s.chat.get(job.id).workspace!
    writeFileSync(join(jws, 'tests', 'free-port.ts'), 'export const freePort = async () => 0\n')
    writeFileSync(join(jws, 'tests', 'setup.ts'), "import { freePort } from './free-port'\nexport const port = await freePort()\n")
    writeFileSync(join(jws, 'config', 'test.json'), '{}\n')
    g(jws, 'add', '-A')
    g(jws, 'commit', '-qm', 'Free ports for each suite')
    writeFileSync(join(jws, 'tests', 'e2e.sh'), 'npm test\n')
    const call = { type: 'toolCall', id: 'call_job0', name: 'task', arguments: { description: title, prompt: brief, background: true, access: 'operator', worktree: true } }
    s.chat.appendTranscript(parent.id, [
      { role: 'user', content: [{ type: 'text', text: 'The checkout tests fail about one run in five. Find out why and fix it.' }], timestamp: t0 },
      { role: 'assistant', content: [{ type: 'text', text: 'Two suites start servers on port 4242 at once. I’ll have a job give each suite its own port.' }, call], api: 'openai-completions', provider: 'mock', model: 'mock-chat', usage, stopReason: 'toolUse', timestamp: t0 + 20_000 },
      { role: 'toolResult', toolCallId: 'call_job0', toolName: 'task', content: [{ type: 'text', text: 'Started in the background as its own chat.' }], details: { subagent: { role: 'worker', access: 'operator', description: title, model: 'mock-chat', blocks: [], running: false, chatId: job.id, branch: st.branch } }, isError: false, timestamp: t0 + 30_000 },
      reply('The job is running in the background; I’ll check its report when it finishes.', t0 + 40_000),
      jobReportMessage([{ chatId: job.id, title, status: 'done', branch: st.branch, text: report }], t0 + 210_000),
      reply('The job finished: each suite now picks a free port, and the checkout tests passed 5 runs in a row. Its work is on its own branch, ready to merge.', t0 + 220_000)
    ] as never)
    await js(`localStorage.setItem('cloth.chat', ${JSON.stringify(parent.id)})`)
    win.webContents.reload()
    await wait(2500)
    await js(`[...document.querySelectorAll('nav button')].find(b => (b.getAttribute('aria-label') || b.textContent).trim() === 'Chat')?.click()`)
    await wait(1500)
    await js(`[...document.querySelectorAll('button')].find(b => b.textContent.trim().startsWith('Merge…'))?.click()`)
    await wait(1500)
    writeFileSync(join(outDir, 'jobmerge-parent.png'), await shot(win))
    await js(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Open its chat')?.click()`)
    await wait(1500)
    await js(`document.querySelector('section[aria-label="The job’s branch"]')?.scrollIntoView({ block: 'center' })`)
    await wait(600)
    writeFileSync(join(outDir, 'jobmerge-child.png'), await shot(win))
    await js(`[...document.querySelectorAll('section[aria-label="The job’s branch"] button')].find(b => b.textContent.includes('Merge into'))?.click()`)
    await wait(2500)
    writeFileSync(join(outDir, 'jobmerge-merged.png'), await shot(win))
    note('job merge: main now has ' + execFileSync('git', ['log', '--oneline', '-3'], { cwd: ws }).toString().trim().replace(/\n/g, ' | '))
  }
  if (pages.includes('Models')) {
    await js(`[...document.querySelectorAll('nav button')].find(b => (b.getAttribute('aria-label') || b.textContent).trim() === 'Models')?.click()`)
    await wait(800)
    await js(`[...document.querySelectorAll('button')].find(b => b.textContent.includes('Team gateway'))?.click()`)
    await wait(1200)
    writeFileSync(join(outDir, `models-provider.png`), await shot(win))
    note('provider inspector captured')
  }
}
