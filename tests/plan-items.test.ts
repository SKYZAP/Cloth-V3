import { describe, expect, it } from 'vitest'
import { newOpenSpecRun } from '../src/main/agent/openspec'
import { planMarkdown } from '../src/main/agent/plans'
import { buildItem, buildSteps, chatItem, checksOf, currentStep, decisionOf, groupItems, humanName, openspecItems, readPlanDoc, readTerms, taskProgress, taskRows, ticketRows, type PlanItem } from '../src/renderer/src/lib/planItems'
import { parseTicket } from '../src/shared/tickets'
import type { PlanFile, SpecWorkflow } from '../src/shared/types'

const none = new Set<string>()
const flow = (stage: SpecWorkflow['stage']): SpecWorkflow => ({ kind: 'spec-ship', stage, slug: 'x' })
const saved = (file: string, chatId: string | null): PlanFile => ({ file, title: file, chatId, createdAt: 1, steps: 2 })
const item = (name: string): PlanItem => ({ kind: 'plan', id: name, name, at: 1, done: 0, total: 0, finished: false })

describe('names', () => {
  it('turns folder and file names into words', () => {
    expect(humanName('add-gift-cards')).toBe('Add gift cards')
    expect(humanName('2026-12-05-add-order-states.md')).toBe('Add order states')
    expect(buildItem({ slug: 'order-search', title: null, at: 1, built: true, done: 0, total: 0 })).toMatchObject({ name: 'Order search', finished: true })
  })
})

describe('what this chat is working on', () => {
  const plans = [saved('new.md', 'c'), saved('old.md', 'c')]
  it('is the running work first, then the newest plan, then the finished build', () => {
    expect(chatItem({ id: 'c', workflow: flow('build') }, plans)).toEqual({ kind: 'build', id: '' })
    expect(chatItem({ id: 'c', openspec: newOpenSpecRun(), workflow: flow('done') }, plans)).toEqual({ kind: 'change', id: '' })
    expect(chatItem({ id: 'c', workflow: flow('done') }, plans)).toEqual({ kind: 'plan', id: 'new.md' })
    expect(chatItem({ id: 'd', workflow: flow('done') }, plans)).toEqual({ kind: 'build', id: '' })
    expect(chatItem({ id: 'd' }, plans)).toBeNull()
  })
})

describe('tickets as rows', () => {
  const tickets = [
    parseTicket('t/02-table.md', '# 02: Show it\nBlocked by: 01\n- [ ] Reads **well**\n  in the dark\n'),
    parseTicket('t/01-status.md', '# 01: Work it out\nBlocked by: none\n- [x] Right\n- [x] Fast\n'),
    parseTicket('t/03-filter.md', '# 03: Filter it\nBlocked by: 02\n- [ ] Counts\n')
  ]
  it('says what is done, ready, being worked on and waiting, and for what', () => {
    expect(ticketRows(tickets, none, none).map((r) => [r.title, r.status, r.waitsFor])).toEqual([
      ['Work it out', 'done', []],
      ['Show it', 'ready', []],
      ['Filter it', 'waiting', ['Show it']]
    ])
    const running = ticketRows(tickets, new Set(['02']), none)
    expect(running[1].status).toBe('doing')
    expect(taskProgress(running, false)).toEqual({ done: 1, doing: 1, total: 3 })
    expect(ticketRows(tickets, none, none, true).every((r) => r.status === 'done')).toBe(true)
  })
  it('reads each check, joined over lines', () => {
    expect(checksOf(tickets[0].text)).toEqual([{ text: 'Reads well in the dark', met: false }])
  })
  it('names the ticket being built, else the step the build is at', () => {
    const steps = buildSteps(flow('build'))
    expect(currentStep(ticketRows(tickets, new Set(['02']), none), steps)).toBe('Show it')
    expect(currentStep([], steps)).toBe('Build it')
    expect(currentStep([], buildSteps(flow('done')))).toBeNull()
  })
})

describe('OpenSpec', () => {
  it('groups tasks by their headings and drops the numbers', () => {
    const rows = taskRows('# Tasks\n\n## 1. Store cards\n- [x] 1.1 Add the table\n- [ ] 1.2 Add the balance\n\n## 2. Sell a card\n- [ ] 2.1 Add the page\n')
    expect(rows.map((r) => [r.title, r.status, r.checks.map((c) => c.text)])).toEqual([
      ['Store cards', 'doing', ['Add the table', 'Add the balance']],
      ['Sell a card', 'ready', ['Add the page']]
    ])
    expect(taskProgress(rows)).toEqual({ done: 1, doing: 0, total: 3 })
    expect(taskRows('- [x] 1.1 One\n- [ ] 1.2 Two').map((r) => [r.title, r.status])).toEqual([['One', 'done'], ['Two', 'ready']])
    expect(taskRows('')).toEqual([])
  })
  it('reads both shapes the CLI prints, and nothing from anything else', () => {
    const { changes, specs } = openspecItems({ changes: { changes: [{ name: 'add-gift-cards', completedTasks: 3, totalTasks: 3, lastModified: '2026-12-22T10:00:00Z' }] }, specs: [{ id: 'paged-stock' }] })
    expect(changes).toMatchObject([{ id: 'add-gift-cards', name: 'Add gift cards', finished: true, at: Date.UTC(2026, 11, 22, 10) }])
    expect(specs).toMatchObject([{ kind: 'spec', name: 'Paged stock' }])
    expect(openspecItems({ changes: null, specs: 'x' })).toEqual({ changes: [], specs: [] })
  })
})

describe('the list', () => {
  const groups = [{ name: 'Plans', items: ['Track orders', 'Tidy checkout', 'Import stock', 'Home page', 'Emails'].map(item) }, { name: 'Builds', items: [item('Order search')] }, { name: 'Specs', items: [] }]
  it('shows three of a long group until it is opened, and leaves out empty groups', () => {
    expect(groupItems(groups, '', none).map((g) => [g.name, g.items.length, g.more])).toEqual([['Plans', 3, 2], ['Builds', 1, 0]])
    expect(groupItems(groups, '', new Set(['Plans']))[0]).toMatchObject({ more: 0, items: { length: 5 } })
  })
  it('never hides a single row behind Show more', () => {
    expect(groupItems([{ name: 'Plans', items: groups[0].items.slice(0, 4) }], '', none)[0]).toMatchObject({ more: 0, items: { length: 4 } })
  })
  it('finds a name in every group', () => {
    expect(groupItems(groups, ' order', none).flatMap((g) => g.items.map((i) => i.name))).toEqual(['Track orders', 'Order search'])
  })
})

describe('reading documents', () => {
  it('splits a saved plan into its goal, steps, files and the rest', () => {
    const md = planMarkdown({ title: 'Track orders', goal: 'Every order shows where it is.', steps: ['Add a status\nwith two lines', 'Show it'], files: [{ path: 'a.ts', change: 'add' }, { path: 'b.ts', change: 'remove' }], notes: 'Old orders stay.' }, { chatId: null, at: 0 })
    expect(readPlanDoc(md.replace(/^---[\s\S]*?---\n+/, ''))).toEqual({ goal: 'Every order shows where it is.', steps: ['Add a status\nwith two lines', 'Show it'], files: [{ path: 'a.ts', change: 'add' }, { path: 'b.ts', change: 'remove' }], rest: '## Notes\n\nOld orders stay.' })
  })
  it('keeps what it cannot split as text', () => {
    expect(readPlanDoc('# Mine\n\n## Steps\nJust do it.\n\n## Files\n- somewhere\n')).toEqual({ goal: '', steps: [], files: [], rest: '## Steps\nJust do it.\n\n## Files\n- somewhere' })
  })
  it('reads glossary terms in the shapes people write', () => {
    expect(readTerms('# Glossary\n\n**Order**: What a customer bought.\n_Avoid_: basket\n\n- **Refund:** Money given\n  back.\n\n**Status**\nWhere an order is.\n\n## Notes\nplain')).toEqual([
      { term: 'Order', meaning: 'What a customer bought.' },
      { term: 'Refund', meaning: 'Money given back.' },
      { term: 'Status', meaning: 'Where an order is.' }
    ])
  })
  it('names a decision without its number and drops the link to the spec', () => {
    expect(decisionOf('docs/adr/0001-work-it-out.md', '# ADR 0001: Work the status out\n\nTwo dates say it.\n\nSpec: docs/specs/x/spec.md\n')).toEqual({ title: 'Work the status out', body: 'Two dates say it.' })
    expect(decisionOf('docs/adr/0002-one-status.md', 'Staff ask about orders.')).toEqual({ title: 'One status', body: 'Staff ask about orders.' })
  })
})
