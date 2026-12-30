import { createHash, randomUUID } from 'node:crypto'
import { readFile, stat, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { abilityDetails } from '@shared/abilities'
import { AGENT_PACK_FORMAT, AGENT_PACK_KIND, PACK_LIMITS, packAgent, readAgentPack, safePackPath, type AgentPack, type AgentPackAdded, type AgentPackChoices, type AgentPackPreview, type PackSkill } from '@shared/agent-pack'
import type { AgentService } from '../agent/agents'
import { scanSkillFiles } from '../skills/insights'
import { packOfSkill } from '../skills/packs'
import { parseSkillMd, slugify, type SkillService } from '../skills/skills'
import type { WorkflowService } from '../workflows/workflows'
import { validateCron } from '../workflows/workflows'

const HELD = 5

export class AgentPackService {
  private held = new Map<string, { file: string; pack: AgentPack }>()

  constructor(private deps: { agents: AgentService; skills: SkillService; workflows: WorkflowService; version: string }) {}

  async choices(agentId: string): Promise<AgentPackChoices> {
    const agent = this.deps.agents.get(agentId)
    const off = new Set(agent.skillsOff)
    const automations = this.deps.workflows.list().filter((w) => w.automation?.agentId === agentId)
    const wanted = new Set([...agent.skillsAlways, ...automations.flatMap((w) => w.automation?.skills ?? [])])
    const skills = (await this.deps.skills.list()).filter((s) => !off.has(s.name) && !packOfSkill(s.name))
    return {
      skills: skills
        .map((s) => ({ name: s.name, description: s.description, always: wanted.has(s.name) }))
        .sort((a, b) => Number(b.always) - Number(a.always) || a.name.localeCompare(b.name)),
      automations: automations.map((w) => ({ id: w.id, name: w.name }))
    }
  }

  async write(agentId: string, include: { skills: string[]; automations: string[] }, file: string): Promise<{ file: string; leftOut: string[] }> {
    const agent = this.deps.agents.get(agentId)
    const leftOut: string[] = []
    const skills: PackSkill[] = []
    for (const name of [...new Set(include.skills)]) {
      const read = await this.readSkill(name)
      skills.push(read.skill)
      leftOut.push(...read.leftOut)
    }
    const names = new Set(skills.map((s) => s.name))
    const automations = include.automations.map((id) => {
      const w = this.deps.workflows.get(id)
      if (w.automation?.agentId !== agentId) throw new Error(`${w.name} doesn’t use ${agent.name}`)
      const watch = w.automation.watch?.kind === 'url' ? w.automation.watch : null
      return {
        name: w.name,
        cron: w.cron,
        automation: { prompt: w.automation.prompt, agentId: null, tools: w.automation.tools, servers: [], collectionIds: [], skills: w.automation.skills.filter((s) => names.has(s)), ...(w.automation.deliver && w.automation.deliver !== 'knowledge' ? { deliver: w.automation.deliver } : {}), watch, commands: null }
      }
    })
    const pack: AgentPack = { kind: AGENT_PACK_KIND, format: AGENT_PACK_FORMAT, cloth: this.deps.version, agent: packAgent(agent), skills, automations }
    pack.agent.skillsAlways = (pack.agent.skillsAlways ?? []).filter((s) => names.has(s))
    pack.agent.skillsOff = []
    const body = JSON.stringify(pack, null, 2)
    readAgentPack(body)
    await writeFile(file, body)
    return { file, leftOut }
  }

  private async readSkill(name: string): Promise<{ skill: PackSkill; leftOut: string[] }> {
    const skill = await this.deps.skills.get(name)
    const files: PackSkill['files'] = []
    const leftOut: string[] = []
    for (const path of skill.files) {
      const full = join(skill.dir, path)
      const data = safePackPath(path) && (await stat(full)).size <= PACK_LIMITS.fileBytes ? await readFile(full) : null
      if (!data || data.includes(0)) leftOut.push(`${name}/${path}`)
      else files.push({ path, content: data.toString('utf8') })
    }
    return { skill: { name, files }, leftOut }
  }

  async preview(file: string): Promise<AgentPackPreview> {
    if ((await stat(file)).size > PACK_LIMITS.bytes) throw new Error('This file is too large to be an agent')
    const pack = readAgentPack(await readFile(file, 'utf8'))
    for (const s of pack.skills) if (packOfSkill(s.name)) throw new Error(`The skill ${s.name} comes with Cloth and can’t be replaced by a file`)
    const token = randomUUID()
    this.held.set(token, { file, pack })
    if (this.held.size > HELD) this.held.delete(this.held.keys().next().value!)

    const plan = await this.plan(pack)
    const notes: string[] = []
    notes.push('It uses the model you pick in the chat.')
    if (pack.automations.length) notes.push('Its automations are added switched off. Turn them on in Automations when you have read them.')
    if (pack.agent.knowledgeEnabled) notes.push('It was made to search Knowledge. That starts off, so turn it on in the agent and choose the collections.')
    notes.push('It asks before it changes anything, and gets no access to your connected apps or collections until you choose them.')
    return {
      token,
      file: basename(file),
      agent: { name: pack.agent.name, savedAs: this.freeName(pack.agent.name), purpose: pack.agent.purpose ?? '', instructions: pack.agent.instructions ?? '', can: abilityDetails({ ...pack.agent, ...this.setup(pack) }) },
      skills: plan.map(({ skill, state, savedAs }) => {
        const texts = new Map(skill.files.map((f) => [f.path, f.content]))
        return { name: skill.name, description: String(parseSkillMd(texts.get('SKILL.md') ?? '').frontmatter.description ?? ''), files: skill.files.map((f) => f.path), state, savedAs, findings: scanSkillFiles(texts) }
      }),
      automations: pack.automations.map((a) => ({ name: a.name, prompt: a.automation.prompt, cron: a.cron, watches: a.automation.watch?.kind === 'url' ? a.automation.watch.url : null })),
      notes
    }
  }

  private setup(pack: AgentPack) {
    const a = pack.agent
    return {
      fileAccess: a.fileAccess ?? 'read',
      shell: a.shell ?? false,
      webEnabled: a.webEnabled ?? false,
      knowledgeEnabled: false,
      imagesEnabled: a.imagesEnabled ?? false,
      subagents: a.subagents ?? false,
      mcpServers: [] as string[],
      disabledTools: a.disabledTools ?? []
    }
  }

  private freeName(name: string): string {
    const taken = new Set(this.deps.agents.list().map((a) => a.name.toLowerCase()))
    if (!taken.has(name.toLowerCase())) return name
    for (let i = 2; ; i++) if (!taken.has(`${name} ${i}`.toLowerCase())) return `${name} ${i}`
  }

  private async plan(pack: AgentPack): Promise<{ skill: PackSkill; state: 'new' | 'same' | 'renamed'; savedAs: string }[]> {
    const have = new Set((await this.deps.skills.list()).map((s) => s.name))
    const taken = new Set([...have, ...pack.skills.map((s) => s.name)])
    const out: { skill: PackSkill; state: 'new' | 'same' | 'renamed'; savedAs: string }[] = []
    for (const skill of pack.skills) {
      if (!have.has(skill.name)) out.push({ skill, state: 'new', savedAs: skill.name })
      else if (await this.sameAsMine(skill)) out.push({ skill, state: 'same', savedAs: skill.name })
      else {
        let name = ''
        for (let i = 2; !name || taken.has(name); i++) name = `${slugify(skill.name).slice(0, 60)}-${i}`
        taken.add(name)
        out.push({ skill, state: 'renamed', savedAs: name })
      }
    }
    return out
  }

  private async sameAsMine(skill: PackSkill): Promise<boolean> {
    const digest = (files: PackSkill['files']) => {
      const h = createHash('sha256')
      for (const f of [...files].sort((a, b) => (a.path < b.path ? -1 : 1))) h.update(f.path).update('\0').update(f.content).update('\0')
      return h.digest('hex')
    }
    return digest((await this.readSkill(skill.name)).skill.files) === digest(skill.files)
  }

  async add(token: string): Promise<AgentPackAdded> {
    const held = this.held.get(token)
    if (!held) throw new Error('Open the file again before adding it')
    this.held.delete(token)
    const { pack } = held
    const plan = await this.plan(pack)
    const saved = new Map(plan.map((p) => [p.skill.name, p.savedAs]))
    const rename = (list: string[] | undefined) => (list ?? []).map((n) => saved.get(n)).filter((n): n is string => !!n)
    const madeSkills: string[] = []
    const madeAutomations: string[] = []
    let agentId: string | null = null
    try {
      for (const { skill, state, savedAs } of plan) {
        if (state === 'same') continue
        const { frontmatter, body } = parseSkillMd(skill.files.find((f) => f.path === 'SKILL.md')!.content)
        const { name: _n, description, ...rest } = frontmatter
        await this.deps.skills.create({ name: savedAs, description: String(description ?? ''), body, frontmatter: rest }, { files: skill.files.filter((f) => f.path !== 'SKILL.md') })
        madeSkills.push(savedAs)
      }
      const agent = this.deps.agents.create({ ...pack.agent, ...this.setup(pack), autoApprove: 'none', collectionIds: [], model: null, skillsOff: [], skillsAlways: rename(pack.agent.skillsAlways) }, { source: 'file', note: `Added from ${basename(held.file)}` })
      agentId = agent.id
      for (const a of pack.automations) {
        const wf = this.deps.workflows.createAutomation({ name: a.name, automation: { ...a.automation, agentId: agent.id, skills: rename(a.automation.skills) }, cron: a.cron && validateCron(a.cron).ok ? a.cron : null, cronEnabled: false })
        madeAutomations.push(wf.id)
      }
      return { agentId: agent.id, agentName: agent.name, skills: madeSkills, automations: madeAutomations }
    } catch (err) {
      for (const id of madeAutomations) this.deps.workflows.remove(id)
      if (agentId) this.deps.agents.remove(agentId)
      for (const name of madeSkills) await this.deps.skills.remove(name)
      throw err
    }
  }
}
