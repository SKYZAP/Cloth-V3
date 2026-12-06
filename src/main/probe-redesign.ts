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
  const navPages = pages.filter((p) => p !== 'Plan')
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
  if (pages.includes('Models')) {
    await js(`[...document.querySelectorAll('nav button')].find(b => (b.getAttribute('aria-label') || b.textContent).trim() === 'Models')?.click()`)
    await wait(800)
    await js(`[...document.querySelectorAll('button')].find(b => b.textContent.includes('Team gateway'))?.click()`)
    await wait(1200)
    writeFileSync(join(outDir, `models-provider.png`), await shot(win))
    note('provider inspector captured')
  }
}
