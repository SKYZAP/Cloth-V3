import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { languageServers, mcpFromCodexToml, OnboardingService, scanFolder } from '../src/main/onboarding'
import { mayAsk, setupStep, type OnboardingState } from '../src/shared/onboarding'
import { makeServices } from './helpers'

const tmp = () => mkdtempSync(join(tmpdir(), 'cloth-onboarding-'))
const write = (file: string, text = '') => {
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(file, text)
}

describe('scanFolder', () => {
  it('counts languages, reads frameworks and finds projects inside', async () => {
    const root = tmp()
    write(join(root, '.git', 'HEAD'), 'ref: refs/heads/main\n')
    write(join(root, 'AGENTS.md'), '# rules')
    write(join(root, 'web', 'package.json'), JSON.stringify({ dependencies: { react: '^19.0.0' } }))
    for (let i = 0; i < 6; i++) write(join(root, 'web', 'src', `c${i}.tsx`))
    write(join(root, 'web', 'src', 'types.d.ts'))
    write(join(root, 'api', 'pyproject.toml'), '[project]\ndependencies = ["fastapi>=0.110"]\n')
    for (let i = 0; i < 3; i++) write(join(root, 'api', `m${i}.py`))
    for (let i = 0; i < 50; i++) write(join(root, 'web', 'node_modules', 'x', `f${i}.js`))

    const scan = await scanFolder(root)
    expect(scan.git).toEqual({ branch: 'main' })
    expect(scan.instructions).toBe('AGENTS.md')
    expect(scan.languages.map((l) => [l.id, l.files])).toEqual([
      ['typescript', 6],
      ['python', 3]
    ])
    expect(scan.frameworks.sort()).toEqual(['FastAPI', 'React'])
    expect(scan.subprojects.sort()).toEqual(['api', 'web'])
  })

  it('rejects a folder that is gone', async () => {
    await expect(scanFolder(join(tmp(), 'missing'))).rejects.toThrow(/no longer exists/)
  })
})

describe('languageServers', () => {
  const savedPath = process.env.PATH
  afterEach(() => {
    process.env.PATH = savedPath
  })

  it('reports the bundled servers and languages without one', () => {
    const list = languageServers(['typescript', 'python', 'csharp'])
    expect(list.map((l) => l.status)).toEqual(['bundled', 'bundled', 'none'])
  })

  it('Java: jdtls found on PATH, or missing with where to get it', () => {
    const bin = tmp()
    process.env.PATH = bin
    const java21 = () => ({ major: 21 })
    expect(languageServers(['java'], undefined, java21)).toEqual([{ id: 'java', status: 'missing', program: 'jdtls', url: expect.stringContaining('eclipse.jdt.ls'), installable: false, needs: null }])
    write(join(bin, process.platform === 'win32' ? 'jdtls.cmd' : 'jdtls'), '')
    expect(languageServers(['java'], undefined, java21)).toMatchObject([{ id: 'java', status: 'found', program: 'jdtls', needs: null }])
    expect(languageServers(['java'], undefined, () => ({ major: 17 }))[0].needs).toMatchObject({ name: 'Java 21 or newer' })
  })

  it("doesn't count Kotlin files as Java", async () => {
    const root = tmp()
    write(join(root, 'App.kt'))
    write(join(root, 'Main.java'))
    const scan = await scanFolder(root)
    expect(scan.languages.map((l) => [l.id, l.files])).toEqual([['java', 1]])
  })
})

describe('mcpFromCodexToml', () => {
  it('reads stdio and http servers with their env', () => {
    const servers = mcpFromCodexToml(
      [
        'model = "o3"',
        '[mcp_servers.context7]',
        'command = "npx"',
        'args = ["-y", "@upstash/context7-mcp"]',
        '[mcp_servers.context7.env]',
        'API_KEY = "secret"',
        '[mcp_servers."remote"]',
        "url = 'https://example.com/mcp'",
        '[profiles.fast]',
        'command = "ignored"'
      ].join('\n')
    )
    expect(servers).toEqual([
      { name: 'context7', config: { transport: 'stdio', command: 'npx', args: ['-y', '@upstash/context7-mcp'], env: { API_KEY: 'secret' } } },
      { name: 'remote', config: { transport: 'http', command: '', args: [], env: {}, url: 'https://example.com/mcp' } }
    ])
  })
})

describe('OnboardingService imports', () => {
  const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, APPDATA: process.env.APPDATA }
  let home: string
  beforeEach(() => {
    home = tmp()
    process.env.HOME = home
    process.env.USERPROFILE = home
    process.env.APPDATA = join(home, 'AppData', 'Roaming')
    write(join(home, '.claude', 'agents', 'reviewer.md'), '---\nname: reviewer\ndescription: Reviews diffs\n---\nYou review code carefully.\n')
    write(join(home, '.claude', 'skills', 'tidy', 'SKILL.md'), '---\nname: tidy\ndescription: Tidies code\n---\nTidy it.\n')
    write(join(home, '.cursor', 'mcp.json'), JSON.stringify({ mcpServers: { github: { command: 'npx', args: ['-y', 'gh-mcp'], env: { GITHUB_TOKEN: 'ghp_secret' } } } }))
  })
  afterEach(() => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  })

  it('lists what other tools have without sending MCP secrets', async () => {
    const { services } = makeServices()
    const sources = await new OnboardingService(services).sources()
    const claude = sources.find((s) => s.id === 'claude-code')!
    expect(claude.skills.map((s) => s.name)).toEqual(['tidy'])
    expect(claude.agents.map((a) => a.name)).toEqual(['reviewer'])
    const cursor = sources.find((s) => s.id === 'cursor')!
    expect(cursor.mcp).toEqual([{ name: 'github', summary: 'npx -y gh-mcp', imported: false }])
    expect(JSON.stringify(sources)).not.toContain('ghp_secret')
  })

  it('imports skills, agents and MCP servers (switched on and started), and nothing it did not find', async () => {
    const { services } = makeServices()
    const started = vi.spyOn(services.mcpClients, 'ensure').mockResolvedValue(undefined)
    const ob = new OnboardingService(services)
    const [claude] = await ob.sources()
    const r = await ob.importItems({ skills: [claude.skills[0].dir, join(home, 'elsewhere')], agents: [claude.agents[0].file, join(home, 'x.md')], mcp: [{ source: 'cursor', name: 'github' }, { source: 'cursor', name: 'nope' }] })
    expect(r).toEqual({ skills: ['tidy'], agents: ['reviewer'], mcp: ['github'], errors: [] })
    expect(services.agents.list().find((a) => a.name === 'reviewer')?.instructions).toBe('You review code carefully.')
    const client = services.settings.get().mcpClients.find((c) => c.name === 'github')!
    expect(client).toMatchObject({ command: 'npx', args: ['-y', 'gh-mcp'], env: { GITHUB_TOKEN: 'ghp_secret' }, enabled: true, approval: 'ask' })
    expect(started).toHaveBeenCalledWith([client.id])
    expect((await ob.importItems({ skills: [], agents: [], mcp: [{ source: 'cursor', name: 'github' }] })).mcp).toEqual([])
  })

  describe('GitHub Copilot', () => {
    const savedCopilotHome = process.env.COPILOT_HOME
    afterEach(() => {
      if (savedCopilotHome === undefined) delete process.env.COPILOT_HOME
      else process.env.COPILOT_HOME = savedCopilotHome
    })
    const vscodeUser = () =>
      process.platform === 'win32' ? join(home, 'AppData', 'Roaming', 'Code', 'User') : process.platform === 'darwin' ? join(home, 'Library', 'Application Support', 'Code', 'User') : join(home, '.config', 'Code', 'User')

    beforeEach(() => {
      delete process.env.COPILOT_HOME
      write(join(home, '.copilot', 'mcp-config.json'), JSON.stringify({ mcpServers: { context7: { type: 'local', command: 'npx', args: ['-y', 'ctx7'], env: { KEY: 'cli_secret' }, tools: ['*'] } } }))
      write(
        join(vscodeUser(), 'mcp.json'),
        [
          '{',
          '  // VS Code writes comments and trailing commas',
          '  "servers": {',
          '    "remote": { "type": "http", "url": "https://example.com/mcp", "headers": { "Authorization": "Bearer vs_secret" } },',
          '    "context7": { "type": "stdio", "command": "other" },',
          '    "prompted": { "type": "stdio", "command": "x", "env": { "KEY": "${input:key}" } },',
          '  },',
          '  "inputs": [{ "type": "promptString", "id": "key" }],',
          '}'
        ].join('\n')
      )
      write(join(home, '.copilot', 'agents', 'docs-writer.agent.md'), '---\ndescription: Writes docs\n---\nYou write clear docs.\n')
      write(join(home, '.copilot', 'skills', 'polish', 'SKILL.md'), '---\nname: polish\ndescription: Polishes UI\n---\nPolish it.\n')
    })

    it('finds the MCP servers of the Copilot CLI and VS Code, its agents and its skills, without sending secrets', async () => {
      const { services } = makeServices()
      const copilot = (await new OnboardingService(services).sources()).find((s) => s.id === 'copilot')!
      expect(copilot.name).toBe('GitHub Copilot')
      expect(copilot.mcp).toEqual([
        { name: 'context7', summary: 'npx -y ctx7', imported: false },
        { name: 'remote', summary: 'https://example.com/mcp', imported: false }
      ])
      expect(copilot.agents.map((a) => a.name)).toEqual(['docs-writer'])
      expect(copilot.skills.map((s) => s.name)).toEqual(['polish'])
      expect(JSON.stringify(copilot)).not.toMatch(/cli_secret|vs_secret/)
    })

    it('imports them like any other tool', async () => {
      const { services } = makeServices()
      vi.spyOn(services.mcpClients, 'ensure').mockResolvedValue(undefined)
      const ob = new OnboardingService(services)
      const copilot = (await ob.sources()).find((s) => s.id === 'copilot')!
      const r = await ob.importItems({ skills: [copilot.skills[0].dir], agents: [copilot.agents[0].file], mcp: [{ source: 'copilot', name: 'remote' }, { source: 'copilot', name: 'prompted' }] })
      expect(r).toEqual({ skills: ['polish'], agents: ['docs-writer'], mcp: ['remote'], errors: [] })
      expect(services.agents.list().find((a) => a.name === 'docs-writer')).toMatchObject({ purpose: 'Writes docs', instructions: 'You write clear docs.' })
      expect(services.settings.get().mcpClients.find((c) => c.name === 'remote')).toMatchObject({ transport: 'http', url: 'https://example.com/mcp', headers: { Authorization: 'Bearer vs_secret' }, approval: 'ask' })
    })

    it('follows COPILOT_HOME', async () => {
      const elsewhere = tmp()
      process.env.COPILOT_HOME = elsewhere
      write(join(elsewhere, 'agents', 'moved.agent.md'), '---\nname: moved\n---\nMoved agent.\n')
      const { services } = makeServices()
      const copilot = (await new OnboardingService(services).sources()).find((s) => s.id === 'copilot')!
      expect(copilot.path).toBe(elsewhere)
      expect(copilot.agents.map((a) => a.name)).toEqual(['moved'])
    })
  })

  it('needs a model before building the best-practice library', async () => {
    const { services } = makeServices()
    await expect(new OnboardingService(services).bestPractices({ languages: ['python'], frameworks: [], cadence: 'monthly' })).rejects.toThrow(/Connect a model/)
  })

  it('sets up one best-practice library however often setup runs, even when its saved ids are lost', async () => {
    const { services } = makeServices()
    services.settings.update({ defaultModel: { providerId: 'faux', modelId: 'none' } })
    services.workflows.run = async () => undefined as never
    const ob = new OnboardingService(services)
    const first = await ob.bestPractices({ languages: ['python'], frameworks: [], cadence: 'monthly' })
    expect(services.settings.get().onboarding?.bestPractices).toEqual(first)
    const again = await ob.bestPractices({ languages: ['python', 'typescript'], frameworks: [], cadence: 'weekly' })
    services.settings.update({ onboarding: { completedAt: null, skipped: [], step: 'langs' } })
    const lost = await ob.bestPractices({ languages: ['python'], frameworks: [], cadence: 'monthly' })
    expect(again).toEqual(first)
    expect(lost).toEqual(first)
    expect(services.rag.listCollections().filter((c) => c.name === 'Best practices')).toHaveLength(1)
    expect(services.workflows.list().filter((w) => w.name === 'Refresh best practices')).toHaveLength(1)
  })

  it('replaces a refreshed note of the same title instead of adding another', async () => {
    const { services } = makeServices()
    const col = services.rag.createCollection({ name: 'Notes', description: '' })
    await services.rag.ingestText(col.id, 'Old copy', 'kept')
    await services.rag.ingestText(col.id, 'Python best practices', 'Use ruff.', { replace: true })
    await services.rag.ingestText(col.id, 'Python best practices', 'Use ruff and uv.', { replace: true })
    const docs = services.rag.listDocuments(col.id)
    expect(docs.map((d) => d.title).sort()).toEqual(['Old copy', 'Python best practices'])
  })
})

describe('main working folder', () => {
  it('is where new chats open, unless a folder, project or container is asked for', () => {
    const { services } = makeServices()
    const folder = tmp()
    services.settings.update({ defaultWorkspace: folder })
    expect(services.chat.create({}).workspace).toBe(folder)
    expect(services.chat.create({ workspace: null }).workspace).toBeNull()
    const project = services.projects.create({ name: 'P' })
    expect(services.chat.create({ projectId: project.id }).workspace).toBeNull()
    services.settings.update({ defaultWorkspace: join(folder, 'gone') })
    expect(services.chat.create({}).workspace).toBeNull()
  })
})

describe('first setup', () => {
  const state = (over: Partial<OnboardingState>): OnboardingState => ({ completedAt: null, skipped: [], step: 'welcome', ...over })

  it('starts with where Cloth runs, and goes on to the model once that is chosen', () => {
    expect(setupStep(null, null)).toBe('welcome')
    expect(setupStep('model', null)).toBe('welcome')
    expect(setupStep('model', state({ where: 'local' }))).toBe('model')
    expect(setupStep(null, state({ step: 'model', where: 'account' }))).toBe('model')
    expect(setupStep('welcome', state({ step: 'modes', where: 'local', completedAt: 1 }))).toBe('welcome')
  })

  it('picks up setups left half way by an older Cloth', () => {
    for (const step of ['model', 'folder', 'langs', 'deps', 'import', 'modes'] as const) expect(setupStep(null, state({ step }))).toBe('welcome')
    expect(setupStep('folder', state({ step: 'model', skipped: ['folder'] }))).toBe('folder')
    expect(setupStep('import', null)).toBe('import')
  })

  it('asks for languages and imports later, once, and only after the new setup', () => {
    expect(mayAsk(state({ where: 'local' }), 'langs')).toBe(false)
    expect(mayAsk(state({ completedAt: 1 }), 'langs')).toBe(false)
    expect(mayAsk(state({ completedAt: 1, where: 'local' }), 'langs')).toBe(true)
    expect(mayAsk(state({ completedAt: 1, where: 'local', asked: ['langs'] }), 'langs')).toBe(false)
    expect(mayAsk(state({ completedAt: 1, where: 'local', asked: ['langs'] }), 'import')).toBe(true)
  })
})
