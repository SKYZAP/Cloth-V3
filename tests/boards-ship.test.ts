import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fauxAssistantMessage } from '@earendil-works/pi-ai'
import { registerFauxProvider } from '@earendil-works/pi-ai/compat'
import { ticketStep } from '@shared/boards'
import { splitDiff } from '../src/main/boards/changes'
import { BoardService } from '../src/main/boards/boards'
import { commitType, criteriaOf, movesIn, outOfScopeOf, ticketSlug } from '../src/main/boards/ship'
import { diagramIn } from '../src/main/agent/workflow'
import { makeServices, until } from './helpers'
import { buildIt, call, DIAGRAM, reviewIt, settled, specsOf, specText, useModel, writeSpec, type Services } from './helpers-boards'

let faux: ReturnType<typeof registerFauxProvider>
beforeEach(() => void (faux = registerFauxProvider({ api: 'openai-completions', provider: 'faux' })))
afterEach(() => faux.unregister())

const SLUG = 'mb-1-add-notes'
const TITLE = 'Add notes'

async function board(settings: Parameters<Services['boards']['saveSettings']>[1] = {}) {
  const made = makeServices()
  useModel(made.services)
  const repo = mkdtempSync(join(tmpdir(), 'cloth-ship-'))
  writeFileSync(join(repo, 'readme.md'), 'hello\n')
  const o = await made.services.boardHub.connect({ kind: 'cloth' })
  made.services.boards.saveSettings(o.projectId!, { repo, ...settings })
  const start = () => made.services.boards.createTicket({ title: TITLE, goal: 'Notes exist.', auto: true })
  return { ...made, repo, start }
}

const next = async (services: Services, step: () => unknown) => {
  const before = services.boards.overview().tickets[0].pipeline!.updatedAt
  await step()
  await until(() => {
    const p = services.boards.overview().tickets[0]?.pipeline
    return !!p && p.updatedAt >= before && (p.status === 'needsYou' || p.status === 'error')
  }, { timeout: 20_000 })
  return settled(services, TITLE)
}

describe('reading a spec', () => {
  it('finds the criteria, the scope and the state machine', () => {
    const spec = `${specText(['Given a, when b, then c', 'Second one'], { out: ['Sync', 'Search'] })}`
    expect(criteriaOf(spec)).toEqual(['Given a, when b, then c', 'Second one'])
    expect(outOfScopeOf(spec)).toEqual(['Sync', 'Search'])
    expect(diagramIn(spec)).toBe(DIAGRAM)
    expect(diagramIn('```mermaid\ngraph TD\n```')).toBeNull()
    expect(movesIn('stateDiagram-v2\nstate "Not signed in" as Out\n[*] --> Out\nOut --> In : signs in')).toEqual(['Start → Not signed in', 'Not signed in → In: signs in'])
  })

  it('names the spec folder after the ticket and picks a commit type', () => {
    expect(ticketSlug('CL-12', 'Fix: the “Save” button!')).toBe('cl-12-fix-the-save-button')
    expect([commitType('Fix the broken link'), commitType('Write a README'), commitType('Add tests'), commitType('Add notes')]).toEqual(['fix', 'docs', 'test', 'feat'])
  })
})

describe('a ticket through Spec → Ship', () => {
  it('waits for the spec to be approved, then builds, reviews and keeps every document on the ticket', async () => {
    const { services, repo, start } = await board({ approvals: true })
    faux.setResponses([...writeSpec(specsOf(services), SLUG), ...buildIt(specsOf(services), SLUG), ...reviewIt([{ axis: 'break', fix: true, title: 'Empty file crashed it', status: 'fixed' }])])
    await start()
    const waiting = await settled(services, TITLE)
    expect(waiting.pipeline).toMatchObject({ stage: 'req', status: 'needsYou', ship: { waiting: 'spec', slug: SLUG }, research: { assumptions: ['plain text'] } })
    expect(ticketStep(waiting.pipeline!, true)).toMatchObject({ step: 2, steps: ['Spec', 'You approve it', 'Build', 'Review', 'Ready'] })
    expect(services.boards.docs(waiting.id)).toMatchObject({ diagram: DIAGRAM, spec: expect.stringContaining('AC-1'), built: null })
    expect(existsSync(join(repo, 'docs'))).toBe(false)

    const t = await next(services, () => services.boards.resume(waiting.id))
    expect(t.pipeline).toMatchObject({ stage: 'pr', status: 'needsYou', files: 1, built: { summary: 'Added notes.txt.', testing: ['npm test: passed', 'Checked every criterion.'] } })
    expect(t.pipeline?.ship?.gates.map((g) => g.stage)).toEqual(['grill', 'build', 'review'])
    expect(services.boards.docs(t.id).built).toContain('notes.txt holds the notes')

    await services.boards.applyChanges(t.id)
    expect(readFileSync(join(specsOf(services), SLUG, 'spec.md'), 'utf8')).toContain('stateDiagram-v2')
    expect(readFileSync(join(specsOf(services), 'README.md'), 'utf8')).toContain(`(${SLUG}/spec.md)`)
    expect(readFileSync(join(specsOf(services), 'FINDINGS.md'), 'utf8')).toContain('Empty file crashed it')
    expect(readdirSync(repo).sort()).toEqual(['notes.txt', 'readme.md'])
    expect(services.boards.docs(t.id).spec).toContain('AC-1')
    services.boards.stop()
  }, 60_000)

  it('puts the agent’s questions on the ticket and carries on from the answers', async () => {
    const { services, start } = await board({ approvals: true })
    let heard = ''
    const [write, finish] = writeSpec(specsOf(services), SLUG)
    faux.setResponses([
      call('ask_questions', { round: 1, questions: [{ title: 'Which format?', recommendation: 'Plain text' }, { title: 'Where?', recommendation: 'The top folder' }] }),
      (ctx) => ((heard = JSON.stringify(ctx.messages)), write),
      finish
    ])
    await start()
    const asked = await settled(services, TITLE)
    expect(asked.pipeline).toMatchObject({ stage: 'req', ship: { waiting: 'answers', questions: { questions: [{ title: 'Which format?' }, { title: 'Where?' }] } } })
    const t = await next(services, () => services.boards.answer(asked.id, ['Markdown', null]))
    expect(heard).toContain('Which format? Markdown')
    expect(heard).toContain('Where? Yes: The top folder')
    expect(t.pipeline?.ship).toMatchObject({ waiting: 'spec' })
    expect(t.pipeline?.ship?.questions).toBeUndefined()
    services.boards.stop()
  }, 60_000)

  it('asks once more for a missing state machine, and for a stage that ended early', async () => {
    const { services, start } = await board({ approvals: true })
    const told: string[] = []
    const say = (answer: ReturnType<typeof call>) => (ctx: { messages: unknown[] }) => (told.push(JSON.stringify(ctx.messages.at(-1))), answer)
    const [first, finish] = writeSpec(specsOf(services), SLUG, specText(['A'], { diagram: false }))
    const [second] = writeSpec(specsOf(services), SLUG, specText(['A']))
    faux.setResponses([first, fauxAssistantMessage('Done.'), say(finish), say(second), finish])
    await start()
    const t = await settled(services, TITLE)
    expect(told[0]).toContain('without finishing the stage')
    expect(told[1]).toContain('no state machine')
    expect(t.pipeline?.ship?.waiting).toBe('spec')
    expect(services.boards.docs(t.id).diagram).toBe(DIAGRAM)
    services.boards.stop()
  }, 60_000)

  it('sends open problems back to Build, then to you, and finishes when you say so', async () => {
    const { services, start } = await board({ approvals: true, reviewRounds: 2 })
    const open = [{ axis: 'spec', fix: true, title: 'Notes are empty', status: 'open' }]
    let brief = ''
    const [again, ...rest] = buildIt(specsOf(services), SLUG, 'second\n')
    faux.setResponses([...writeSpec(specsOf(services), SLUG), ...buildIt(specsOf(services), SLUG), ...reviewIt(open), (ctx) => ((brief = JSON.stringify(ctx.messages)), again), ...rest, ...reviewIt(open)])
    await start()
    const spec = await settled(services, TITLE)
    const stuck = await next(services, () => services.boards.resume(spec.id))
    expect(brief).toContain('Notes are empty')
    expect(stuck.pipeline).toMatchObject({ stage: 'rev', status: 'needsYou', sendBacks: 2, ship: { waiting: 'problems' } })
    const t = await next(services, () => services.boards.resume(stuck.id))
    expect(t.pipeline).toMatchObject({ stage: 'pr', status: 'needsYou' })
    services.boards.stop()
  }, 60_000)

  it('builds again from your note when you send finished work back', async () => {
    const { services, repo, start } = await board()
    faux.setResponses([...writeSpec(specsOf(services), SLUG), ...buildIt(specsOf(services), SLUG), ...reviewIt()])
    await start()
    const done = await settled(services, TITLE)
    expect(() => services.boards.sendBack(done.id, ' ')).toThrow(/what should change/)
    let brief = ''
    const [again, ...rest] = buildIt(specsOf(services), SLUG, 'better\n')
    faux.setResponses([(ctx) => ((brief = JSON.stringify(ctx.messages)), again), ...rest, ...reviewIt()])
    const t = await next(services, () => services.boards.sendBack(done.id, 'Say it better'))
    expect(brief).toContain('After seeing the finished work: Say it better')
    expect(t.pipeline).toMatchObject({ stage: 'pr', status: 'needsYou' })
    await services.boards.applyChanges(t.id)
    expect(readFileSync(join(repo, 'notes.txt'), 'utf8')).toBe('better\n')
    services.boards.stop()
  }, 60_000)

  it('runs from the request to finished work on its own, and says what the review left open', async () => {
    const { services, start } = await board({ reviewRounds: 1 })
    let offered = ''
    const [write, finish] = writeSpec(specsOf(services), SLUG)
    faux.setResponses([(ctx) => ((offered = JSON.stringify(ctx.messages)), write), finish, ...buildIt(specsOf(services), SLUG), ...reviewIt([{ axis: 'spec', fix: true, title: 'Notes are empty', status: 'open' }])])
    await start()
    const t = await settled(services, TITLE)
    expect(offered).toContain('Nobody stops to approve')
    expect(offered).not.toContain('"name":"ask_questions"')
    expect(t.pipeline).toMatchObject({ stage: 'pr', status: 'needsYou', ship: { accepted: true } })
    expect(t.pipeline?.note).toContain('left 1 problem open')
    expect(ticketStep(t.pipeline!, false)).toEqual({ step: 4, steps: ['Spec', 'Build', 'Review', 'Ready'] })
    services.boards.stop()
  }, 60_000)

  it('uses the title as the goal when a started ticket has none', async () => {
    const { services } = await board()
    faux.setResponses(writeSpec(specsOf(services), SLUG))
    await services.boards.createTicket({ title: TITLE, goal: ' ', auto: true })
    expect((await settled(services, TITLE)).pipeline?.goal).toBe(TITLE)
    services.boards.stop()
  }, 60_000)

  it('starts tickets from before the spec step with a spec', async () => {
    const { services } = await board()
    const { tickets } = await services.boards.createTicket({ title: TITLE, goal: 'Notes exist.', auto: false })
    services.ctx.kv.set('boards.pipelines', {
      [`cloth:${tickets[0].id}`]: { projectId: services.boards.overview().projectId, key: 'MB-1', title: TITLE, stage: 'build', status: 'needsYou', goal: 'g', requirements: ['old'], outOfScope: [], sendBacks: 0, agents: { planner: null, reviewer: null, implementer: null }, updatedAt: 1 }
    })
    const fresh = new BoardService(services.ctx, { runtime: services.runtime, agents: services.agents, settings: services.settings, projects: services.projects })
    await fresh.sync()
    expect(fresh.overview().tickets[0].pipeline).toMatchObject({ stage: 'req', status: 'paused', requirements: [] })
    services.boards.stop()
  })
})

describe('splitting a diff', () => {
  it('gives each file its own part and counts its lines', () => {
    const text = 'diff --git a/a.ts b/a.ts\nindex 1..2 100644\n--- a/a.ts\n+++ b/a.ts\n@@ -1,2 +1,2 @@\n one\n-two\n+three\ndiff --git a/new file.md b/new file.md\nnew file mode 100644\n--- /dev/null\n+++ b/new file.md\t\n@@ -0,0 +1 @@\n+hi\ndiff --git a/old.ts b/old.ts\ndeleted file mode 100644\n--- a/old.ts\n+++ /dev/null\n@@ -1 +0,0 @@\n-bye\n'
    expect(splitDiff(text).map(({ diff: _, ...f }) => f)).toEqual([
      { path: 'a.ts', status: 'changed', added: 1, removed: 1 },
      { path: 'new file.md', status: 'added', added: 1, removed: 0 },
      { path: 'old.ts', status: 'removed', added: 0, removed: 1 }
    ])
  })
})
