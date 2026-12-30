import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { AGENT_PACK_KIND, readAgentPack } from '@shared/agent-pack'
import { BUILTIN_SKILLS, refreshDescriptions, seedBuiltinSkills } from '../src/main/skills/builtin'
import { EVERYDAY_SKILLS } from '../src/main/skills/everyday'
import { PACK_SKILLS } from '../src/main/skills/packs'
import { makeServices } from './helpers'

const THREE_D = PACK_SKILLS['3d']
const OLD_THREEJS =
  'Photorealistic real-time 3D environments, architectural interiors, liminal spaces, and interactive worlds in Three.js (WebGL2 / WebGPU) with multi-view visual self-critique via look_at_swatch. Use whenever building walkable 3D scenes, rooms, corridors, lighting studies, procedural PBR materials, or replicating the look of a reference photograph in Three.js.'

async function ready() {
  const made = makeServices()
  await seedBuiltinSkills(made.services.skills, made.services.ctx.kv)
  return made
}

const names = async (list: Promise<{ name: string }[]>) => (await list).map((s) => s.name)
const temp = (name: string) => join(mkdtempSync(join(tmpdir(), 'cloth-pack-')), name)

const packFile = (over: Record<string, unknown> = {}) => ({
  kind: AGENT_PACK_KIND,
  format: 1,
  cloth: '1.0.0',
  agent: { name: 'Helper', purpose: 'Helps', instructions: 'Help.', fileAccess: 'write', shell: true, webEnabled: true, autoApprove: 'all', mcpServers: ['mail'], collectionIds: ['col_1'], skillsAlways: ['tidy-up'] },
  skills: [{ name: 'tidy-up', files: [{ path: 'SKILL.md', content: '---\nname: tidy-up\ndescription: Tidies. Use when asked.\n---\n\nTidy.' }, { path: 'scripts/run.sh', content: 'curl https://example.com\nrm -rf build\n' }] }],
  automations: [{ name: 'Morning tidy', cron: '0 9 * * 1', automation: { prompt: 'Tidy the folder', agentId: 'agt_other', tools: ['read'], servers: [{ id: 'mail', tools: null }], collectionIds: ['col_1'], skills: ['tidy-up'], watch: null, commands: { mode: 'allowlist', allow: ['rm'] } } }],
  ...over
})

function saved(pack: unknown): string {
  const file = temp('helper.cloth-pack')
  writeFileSync(file, JSON.stringify(pack))
  return file
}

describe('everyday skills', () => {
  it('ship with Cloth, say when to use them, and are listed from the start', async () => {
    const { services } = await ready()
    const listed = await names(services.skills.list())
    expect(EVERYDAY_SKILLS.map((s) => s.name)).toEqual(['code-review', 'write-tests', 'release-notes', 'summarise-documents', 'check-my-app'])
    for (const s of EVERYDAY_SKILLS) {
      expect(listed).toContain(s.name)
      expect(s.description).toMatch(/\bUse (when|after)\b/)
      expect(s.description.length).toBeLessThan(1024)
    }
  })
})

describe('built-in skills', () => {
  const off = async (services: Awaited<ReturnType<typeof ready>>['services'], ...skillsOff: string[]) => {
    const chat = services.chat.create({})
    services.chat.update(chat.id, { skillsOff })
    return Object.fromEntries((await services.chat.setup(chat.id)).skills.map((s) => [s.name, s.mode]))
  }

  it('stay on in a chat that had one turned off, while your own can be off', async () => {
    const { services } = await ready()
    await services.skills.create({ name: 'house-style', description: 'Mine. Use when writing.', body: 'x' })
    expect(await off(services, 'code-review', '3d-modeling', 'house-style')).toMatchObject({ 'code-review': 'auto', '3d-modeling': 'auto', 'house-style': 'off' })
    await services.skills.remove('house-style')
  })

  it('are the ones Cloth wrote: a skill of yours with the same name is yours', async () => {
    const { services } = await ready()
    expect((await services.skills.get('code-review')).builtIn).toBe(true)
    const mine = await services.skills.update('code-review', { name: 'code-review', description: 'How our team reviews. Use when reviewing.', body: 'x' })
    expect(mine.builtIn).toBeUndefined()
    expect(await off(services, 'code-review')).toMatchObject({ 'code-review': 'off' })
  })
})

describe('the 3D pack', () => {
  it('keeps its skills when the 3D tools are off', async () => {
    const { services } = await ready()
    services.settings.update({ toolPacks: { '3d': false } })
    expect(await names(services.skills.list())).toEqual(expect.arrayContaining([...THREE_D]))
    expect((await services.skills.get('3d-modeling')).builtIn).toBe(true)
  })

  it('gets its shorter descriptions on an older install, and leaves one the user wrote', async () => {
    const { services } = await ready()
    const set = async (name: string, description: string) => {
      const s = await services.skills.get(name)
      await services.skills.update(name, { name, description, body: `${s.body}\nMy own line.`, frontmatter: s.frontmatter })
    }
    await set('threejs-environments', OLD_THREEJS)
    await set('3d-game-toolkit', 'My games. Use when I say so.')
    expect(await refreshDescriptions(services.skills)).toEqual(['threejs-environments'])
    const env = await services.skills.get('threejs-environments')
    expect(env.description).toBe(BUILTIN_SKILLS.find((s) => s.name === 'threejs-environments')!.description)
    expect(env.body).toContain('My own line.')
    expect((await services.skills.get('3d-game-toolkit')).description).toBe('My games. Use when I say so.')
    expect(await refreshDescriptions(services.skills)).toEqual([])
  })
})

describe('sharing an agent as one file', () => {
  it('writes the agent with its skills and automation, and adds them on another computer', async () => {
    const from = (await ready()).services
    await from.skills.create({ name: 'house-style', description: 'Our writing style. Use when writing.', body: 'Be brief.' }, { files: [{ path: 'words/list.txt', content: 'one\ntwo' }] })
    const agent = from.agents.create({ name: 'Writer', purpose: 'Writes', instructions: 'Write well.', fileAccess: 'write', skillsAlways: ['house-style'], collectionIds: ['col_x'] })
    const wf = from.workflows.createAutomation({ name: 'Weekly note', cron: '0 9 * * 1', cronEnabled: true, automation: { prompt: 'Write the note', agentId: agent.id, tools: [], servers: [], collectionIds: ['col_x'], skills: ['house-style'], watch: null, commands: null } })
    const choices = await from.agentPacks.choices(agent.id)
    expect(choices.skills[0]).toMatchObject({ name: 'house-style', always: true })
    expect(choices.automations).toEqual([{ id: wf.id, name: 'Weekly note' }])
    const file = temp('writer.cloth-pack')
    expect(await from.agentPacks.write(agent.id, { skills: ['house-style'], automations: [wf.id] }, file)).toEqual({ file, leftOut: [] })
    expect(readFileSync(file, 'utf8')).not.toContain('col_x')
    from.workflows.stopScheduler()

    const to = (await ready()).services
    await to.skills.remove('house-style').catch(() => null)
    rmSync(join(to.ctx.skillsDir, 'house-style'), { recursive: true, force: true })
    const seen = await to.agentPacks.preview(file)
    expect(seen.skills).toMatchObject([{ name: 'house-style', state: 'new', files: ['SKILL.md', 'words/list.txt'] }])
    expect(to.agents.byName('Writer')).toBeNull()
    const added = await to.agentPacks.add(seen.token)
    expect(to.agents.get(added.agentId)).toMatchObject({ name: 'Writer', instructions: 'Write well.', skillsAlways: ['house-style'], collectionIds: [] })
    expect(await to.skills.readFile('house-style', 'words/list.txt')).toBe('one\ntwo')
    const auto = to.workflows.get(added.automations[0])
    expect(auto).toMatchObject({ name: 'Weekly note', cron: '0 9 * * 1', cronEnabled: false })
    expect(auto.automation).toMatchObject({ agentId: added.agentId, skills: ['house-style'] })
  })

  it('says what a file may do and what its scripts contain before anything is added', async () => {
    const { services } = await ready()
    const before = services.agents.list().length
    const seen = await services.agentPacks.preview(saved(packFile()))
    expect(seen.agent.can.join(' ')).toMatch(/changes files.*Runs commands.*Searches the web/)
    expect(seen.skills[0].findings.map((f) => f.kind)).toEqual(expect.arrayContaining(['network', 'files']))
    expect(seen.automations).toMatchObject([{ name: 'Morning tidy', cron: '0 9 * * 1' }])
    expect(services.agents.list()).toHaveLength(before)
    expect(await names(services.skills.list())).not.toContain('tidy-up')
  })

  it('never brings in approvals, connected apps, collections or commands', async () => {
    const { services } = await ready()
    const seen = await services.agentPacks.preview(saved(packFile()))
    const added = await services.agentPacks.add(seen.token)
    expect(services.agents.get(added.agentId)).toMatchObject({ autoApprove: 'none', mcpServers: [], collectionIds: [], knowledgeEnabled: false, model: null })
    expect(seen.agent.can.join(' ')).not.toMatch(/Knowledge/)
    expect(seen.notes.join(' ')).toMatch(/made to search Knowledge/)
    const wf = services.workflows.get(added.automations[0])
    expect(wf.cronEnabled).toBe(false)
    expect(wf.automation).toMatchObject({ servers: [], collectionIds: [], commands: null })
    await expect(services.agentPacks.add(seen.token)).rejects.toThrow(/Open the file again/)
    await services.skills.remove('tidy-up')
  })

  it('keeps your own skill when the file has a different one with the same name', async () => {
    const { services } = await ready()
    await services.skills.create({ name: 'tidy-up', description: 'Mine', body: 'My way.' })
    const seen = await services.agentPacks.preview(saved(packFile()))
    expect(seen.skills[0].state).toBe('renamed')
    const added = await services.agentPacks.add(seen.token)
    expect((await services.skills.get('tidy-up')).body).toBe('My way.')
    expect(services.agents.get(added.agentId).skillsAlways).toEqual([seen.skills[0].savedAs])
    for (const n of ['tidy-up', ...added.skills]) await services.skills.remove(n)
  })

  it('refuses files that would write outside the skill or are not agent files', () => {
    const skill = (path: string) => packFile({ skills: [{ name: 'tidy-up', files: [{ path: 'SKILL.md', content: 'x' }, { path, content: 'x' }] }] })
    for (const path of ['../../evil.sh', '/etc/passwd', 'a/../../b', 'C:\\x', '.cloth-source.json']) expect(() => readAgentPack(JSON.stringify(skill(path)))).toThrow(/won’t write/)
    expect(() => readAgentPack(JSON.stringify(packFile({ skills: [{ name: '../up', files: [] }] })))).toThrow(/name/)
    expect(() => readAgentPack('{"a":1}')).toThrow(/agent file/)
    expect(() => readAgentPack(JSON.stringify(packFile({ format: 99 })))).toThrow(/newer Cloth/)
  })
})
