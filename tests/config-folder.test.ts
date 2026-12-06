import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { configLocations, stripJsonComments } from '../src/main/core/config-files'
import { moveRules, moveSkills } from '../src/main/core/move-to-config'
import { AgentService } from '../src/main/agent/agents'
import type { McpClientConfig } from '../src/shared/types'
import { makeServices } from './helpers'

const read = (path: string) => readFileSync(path, 'utf8')
const json = (path: string) => JSON.parse(read(path)) as Record<string, unknown>

const server = (over: Partial<McpClientConfig> = {}): McpClientConfig => ({
  id: 'mcp_gh',
  name: 'github',
  transport: 'http',
  command: '',
  args: [],
  env: {},
  url: 'https://api.example.test/mcp',
  headers: { Authorization: 'Bearer gh-secret' },
  enabled: true,
  defaultOn: false,
  approval: 'ask',
  ...over
})

describe('where the config and skills folders are', () => {
  it('uses ~/.cloth and ~/.agents/skills when installed, ~/.cloth-dev from source, and the data folder under CLOTH_HOME', () => {
    const home = join('h', 'me')
    expect(configLocations({ dataDir: 'd', packaged: true, env: {}, home })).toEqual({ configDir: join(home, '.cloth'), skillsDir: join(home, '.agents', 'skills') })
    expect(configLocations({ dataDir: 'd', packaged: false, env: {}, home }).configDir).toBe(join(home, '.cloth-dev'))
    expect(configLocations({ dataDir: 'd', packaged: true, env: { CLOTH_HOME: 'd' }, home })).toEqual({ configDir: join('d', 'config'), skillsDir: join('d', 'skills') })
    expect(configLocations({ dataDir: 'd', packaged: true, env: { CLOTH_CONFIG_DIR: 'c', CLOTH_SKILLS_DIR: 's' }, home })).toEqual({ configDir: 'c', skillsDir: 's' })
  })

  it('reads JSON with comments and trailing commas, leaving strings alone', () => {
    expect(JSON.parse(stripJsonComments('{\n  // a note\n  "a": "x // not a comment,}", /* b */ "b": [1, 2,],\n}'))).toEqual({ a: 'x // not a comment,}', b: [1, 2] })
  })
})

describe('settings.json', () => {
  it('holds only what differs from the defaults, and a hand edit applies on reload', () => {
    const { services } = makeServices()
    const file = services.settings.files.path('settings.json')
    services.settings.update({ webResults: 9 })
    expect(json(file)).toEqual({ aiTitles: false, webResults: 9 })
    // Bookkeeping stays out of the file.
    services.settings.update({ examplesLoaded: true })
    expect(json(file)).not.toHaveProperty('examplesLoaded')
    expect(services.settings.get().examplesLoaded).toBe(true)

    writeFileSync(file, '{\n  // fewer results\n  "webResults": 3,\n  "$schema": "x",\n}')
    let changed = 0
    services.settings.onChange(() => changed++)
    services.settings.reload()
    expect(services.settings.get().webResults).toBe(3)
    expect(services.settings.get().aiTitles).toBe(true)
    expect(changed).toBe(1)
    // A key Cloth doesn't know stays in the file when Cloth saves.
    services.settings.update({ webResults: 4 })
    expect(json(file)).toMatchObject({ $schema: 'x', webResults: 4 })
  })

  it('keeps the last good settings when the file is broken, and says so', () => {
    const { services } = makeServices()
    services.settings.update({ webResults: 7 })
    writeFileSync(services.settings.files.path('settings.json'), '{ "webResults": ')
    services.settings.reload()
    expect(services.settings.get().webResults).toBe(7)
    expect(services.settings.files.listProblems()[0]).toMatchObject({ file: 'settings.json' })
    writeFileSync(services.settings.files.path('settings.json'), '{ "webResults": 2 }')
    services.settings.reload()
    expect(services.settings.get().webResults).toBe(2)
    expect(services.settings.files.listProblems()).toEqual([])
  })

  it('moves settings an older Cloth kept in the database into the files, keeping a backup', () => {
    const { services } = makeServices()
    services.ctx.kv.set('settings', { webResults: 12, examplesHash: 'h1', mcpClients: [server()] })
    expect(services.settings.get().webResults).toBe(12)
    expect(services.settings.get().examplesHash).toBe('h1')
    expect(services.settings.get().mcpClients).toEqual([server()])
    expect(services.ctx.kv.has('settings')).toBe(false)
    expect(services.ctx.kv.get<Record<string, unknown>>('backup.settings', {})).toMatchObject({ webResults: 12 })
    expect(json(services.settings.files.path('settings.json'))).toMatchObject({ webResults: 12 })
    expect(json(services.settings.files.path('settings.json'))).not.toHaveProperty('examplesHash')
  })
})

describe('mcp.json', () => {
  it('uses the mcpServers shape, with secrets as references kept encrypted elsewhere', () => {
    const { services } = makeServices()
    const local: McpClientConfig = { id: 'mcp_pw', name: 'playwright', transport: 'stdio', command: 'npx', args: ['-y', '@playwright/mcp'], env: { API_KEY: 'k-1', MODE: 'fast' }, enabled: false, defaultOn: false, approval: 'auto' }
    services.settings.update({ mcpClients: [server({ url: 'https://pen.test/mcp?userToken=pp-1&x=1' }), local] })
    const text = read(services.settings.files.path('mcp.json'))
    expect(text).not.toMatch(/gh-secret|pp-1|k-1/)
    expect(JSON.parse(text)).toEqual({
      mcpServers: {
        github: { type: 'http', url: 'https://pen.test/mcp?userToken=${secret:github.url.userToken}&x=1', headers: { Authorization: '${secret:github.headers.Authorization}' } },
        playwright: { command: 'npx', args: ['-y', '@playwright/mcp'], env: { API_KEY: '${secret:playwright.env.API_KEY}', MODE: 'fast' }, disabled: true, approval: 'auto' }
      }
    })
    // Read back, with the secrets filled in and the ids kept.
    services.settings.reload()
    expect(services.settings.get().mcpClients).toEqual([server({ url: 'https://pen.test/mcp?userToken=pp-1&x=1' }), local])
  })

  it('takes a server added by hand, plain token and all, and moves the token out of the file on the next save', () => {
    const { services } = makeServices()
    const file = services.settings.files.path('mcp.json')
    writeFileSync(file, JSON.stringify({ mcpServers: { sentry: { type: 'http', url: 'https://mcp.sentry.test/mcp', headers: { Authorization: 'Bearer plain-tok' } } } }))
    services.settings.reload()
    const [sentry] = services.settings.get().mcpClients
    expect(sentry).toMatchObject({ name: 'sentry', transport: 'http', enabled: true, approval: 'ask', headers: { Authorization: 'Bearer plain-tok' } })
    expect(sentry.id).toMatch(/^mcp_/)
    services.settings.update({ mcpClients: [{ ...sentry, approval: 'auto' }] })
    expect(read(file)).not.toContain('plain-tok')
    services.settings.reload()
    expect(services.settings.get().mcpClients[0]).toMatchObject({ id: sentry.id, approval: 'auto', headers: { Authorization: 'Bearer plain-tok' } })
  })
})

describe('agent files', () => {
  it('writes each agent as a Markdown file, follows renames, and reads files written by hand', () => {
    const { services } = makeServices()
    const dir = services.agents.folder()
    const a = services.agents.create({ name: 'SQL helper', purpose: 'Writes queries.', instructions: 'Use CTEs.', shell: true })
    const text = read(join(dir, 'sql-helper.md'))
    expect(text).toMatch(/^---\nname: SQL helper\ndescription: Writes queries\.\nid: agt_/)
    expect(text).toContain('shell: true')
    expect(text).not.toContain('webEnabled')
    expect(text.trim().endsWith('Use CTEs.')).toBe(true)

    services.agents.update(a.id, { name: 'Query writer' })
    expect(existsSync(join(dir, 'sql-helper.md'))).toBe(false)
    expect(services.agents.get(a.id)).toMatchObject({ name: 'Query writer', instructions: 'Use CTEs.', shell: true })

    writeFileSync(join(dir, 'docs-bot.md'), '---\nname: Docs bot\ndescription: Keeps the docs current.\nwebEnabled: true\n---\nWrite plainly.\n')
    services.agents.reload()
    const docs = services.agents.byName('docs bot')!
    expect(docs).toMatchObject({ id: 'agt_file_docs-bot', purpose: 'Keeps the docs current.', instructions: 'Write plainly.', webEnabled: true, fileAccess: 'read' })

    services.agents.remove(a.id)
    expect(readdirSync(dir).sort()).toEqual(['code-reviewer.md', 'designer.md', 'docs-bot.md', 'merge-confidence.md', 'researcher.md'])
  })

  it('brings back a built-in whose file was deleted, and lists a broken file as a problem', () => {
    const { services } = makeServices()
    const dir = services.agents.folder()
    services.agents.list()
    writeFileSync(join(dir, 'broken.md'), 'no front matter here')
    const reviewer = readdirSync(dir).find((f) => f === 'code-reviewer.md')!
    rmSync(join(dir, reviewer))
    services.agents.reload()
    expect(services.agents.builtin('reviewer').name).toBe('Code reviewer')
    expect(services.settings.files.listProblems().map((p) => p.file)).toContain('agents/broken.md')
  })

  it('moves agents an older Cloth kept in the database into files, with their ids', () => {
    const { services } = makeServices()
    services.agents.list()
    services.ctx.db
      .prepare("INSERT INTO agents (id, name, builtin, config, created_at, updated_at) VALUES ('agt_old1', 'Release notes', NULL, ?, 1, 1)")
      .run(JSON.stringify({ purpose: 'Writes release notes.', instructions: 'Group by area.', asChat: true }))
    const fresh = new AgentService(services.ctx, services.providers, services.settings)
    expect(fresh.get('agt_old1')).toMatchObject({ name: 'Release notes', purpose: 'Writes release notes.', instructions: 'Group by area.' })
    expect(existsSync(join(fresh.folder(), 'release-notes.md'))).toBe(true)
    expect(services.ctx.db.prepare("SELECT COUNT(*) AS n FROM agents WHERE id = 'agt_old1'").get()).toMatchObject({ n: 0 })
    expect(services.ctx.kv.get<{ id: string }[]>('backup.agents', []).map((r) => r.id)).toContain('agt_old1')
  })
})

describe('moving rules and skills out of the data folder', () => {
  const tmp = () => mkdtempSync(join(tmpdir(), 'cloth-move-'))
  const skill = (dir: string, name: string, body: string) => {
    mkdirSync(join(dir, name), { recursive: true })
    writeFileSync(join(dir, name, 'SKILL.md'), `---\nname: ${name}\ndescription: x\n---\n${body}\n`)
  }

  it('moves skills, keeps an identical one, renames one that differs, and leaves the old folder as a backup', () => {
    const root = tmp()
    const from = join(root, 'data', 'skills')
    const to = join(root, 'agents', 'skills')
    skill(from, 'mine', 'only in Cloth')
    skill(from, 'same', 'both')
    skill(from, 'clash', 'Cloth version')
    skill(to, 'same', 'both')
    skill(to, 'clash', 'shared version')
    const renamed: [string, string][] = []
    const out = moveSkills(from, to, (a, b) => renamed.push([a, b]))
    expect(out).toEqual({ moved: ['clash-cloth', 'mine'], kept: ['same'] })
    expect(renamed).toEqual([['clash', 'clash-cloth']])
    expect(read(join(to, 'clash', 'SKILL.md'))).toContain('shared version')
    expect(read(join(to, 'clash-cloth', 'SKILL.md'))).toContain('Cloth version')
    expect(existsSync(from)).toBe(false)
    expect(existsSync(`${from}.moved`)).toBe(true)
  })

  it('moves rule files, never over one already there', () => {
    const root = tmp()
    const from = join(root, 'rules')
    const to = join(root, 'config', 'rules')
    mkdirSync(from)
    mkdirSync(to, { recursive: true })
    writeFileSync(join(from, 'a.yml'), 'old a')
    writeFileSync(join(from, 'b.yml'), 'b')
    writeFileSync(join(to, 'a.yml'), 'new a')
    expect(moveRules(from, to)).toBe(1)
    expect(read(join(to, 'a.yml'))).toBe('new a')
    expect(read(join(to, 'b.yml'))).toBe('b')
  })
})
