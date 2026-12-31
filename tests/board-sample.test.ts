import { describe, expect, it } from 'vitest'
import { SAMPLE_WORK_MS, type SampleState } from '@shared/board-sample'
import { askWord, boardColumn, type BoardTicket } from '@shared/boards'
import { SampleBoards } from '../src/main/boards/sample'
import { makeServices } from './helpers'

const column = (s: SampleState, id: string) => s.board?.tickets.find((t) => t.id === id)?.column

function setup() {
  const { services } = makeServices()
  let now = 1_000_000
  return { services, sample: new SampleBoards(services.ctx, () => now), pass: (ms: number) => (now += ms) }
}

describe('the sample board', () => {
  it('moves a ticket from to do to done as you act on it', () => {
    const { sample, pass } = setup()
    expect(column(sample.state(), 's1')).toBe('todo')
    expect(column(sample.play({ type: 'start', id: 's1' }), 's1')).toBe('working')
    pass(SAMPLE_WORK_MS)
    expect(sample.state().board?.tickets.find((t) => t.id === 's1')).toMatchObject({ column: 'you', ask: 'review' })
    expect(column(sample.play({ type: 'sendBack', id: 's1' }), 's1')).toBe('working')
    pass(SAMPLE_WORK_MS)
    expect(column(sample.play({ type: 'approve', id: 's1' }), 's1')).toBe('done')
  })

  it('takes an answer, a new ticket and a deletion, and remembers them', () => {
    const { services, sample } = setup()
    expect(sample.play({ type: 'answer', id: 's5', choice: 'Plain' }).board?.tickets.find((t) => t.id === 's5')).toMatchObject({ column: 'working', answer: 'Plain' })
    sample.play({ type: 'add', title: ' Try this ', goal: '' })
    sample.play({ type: 'delete', id: 's6' })
    expect(() => sample.play({ type: 'add', title: ' ', goal: '' })).toThrow(/title/)
    const tickets = new SampleBoards(services.ctx, () => 1_000_000).state().board!.tickets
    expect(tickets[0]).toMatchObject({ title: 'Try this', column: 'todo' })
    expect(tickets.some((t) => t.id === 's6')).toBe(false)
  })

  it('starts over when you ask for it again', () => {
    const { sample } = setup()
    sample.play({ type: 'delete', id: 's1' })
    expect(sample.state().board?.tickets).toHaveLength(5)
    expect(sample.restore().board?.tickets).toHaveLength(6)
  })

  it('never shows to someone with a board, open or closed', async () => {
    const { services, sample } = setup()
    await services.boardHub.connect({ kind: 'cloth' })
    expect(sample.state()).toMatchObject({ board: null, hasOwn: true })
    services.boardHub.disconnect()
    expect(sample.state()).toMatchObject({ board: null, hasOwn: true })
  })
})

describe('board columns', () => {
  const ticket = (stage: BoardTicket['stage'], pipeline: object | null) => ({ stage, pipeline, linkedPr: null }) as unknown as BoardTicket

  it('puts everything that waits for a person in one column', () => {
    expect(boardColumn(ticket('new', null))).toBe('todo')
    expect(boardColumn(ticket('build', null))).toBe('working')
    expect(boardColumn(ticket('build', { status: 'queued' }))).toBe('working')
    for (const status of ['needsYou', 'error', 'paused']) expect(boardColumn(ticket('build', { status }))).toBe('you')
  })

  it('names what each one needs', () => {
    expect(askWord(ticket('pr', { status: 'needsYou', stage: 'pr', pr: { checks: 'pass' } }))).toBe('Review')
    expect(askWord(ticket('pr', { status: 'needsYou', stage: 'pr', pr: { checks: 'fail' } }))).toBe('Fix')
    expect(askWord(ticket('req', { status: 'needsYou', stage: 'req', ship: { waiting: 'answers' } }))).toBe('Answer')
    expect(askWord(ticket('req', { status: 'needsYou', stage: 'req', ship: { waiting: 'spec' } }))).toBe('Read spec')
    expect(askWord(ticket('rev', { status: 'needsYou', stage: 'rev', ship: { waiting: 'problems' } }))).toBe('Review')
    expect(askWord(ticket('build', { status: 'error', stage: 'build' }))).toBe('See why')
  })
})
