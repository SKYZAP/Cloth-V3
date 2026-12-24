import { describe, expect, it } from 'vitest'
import { makeServices } from './helpers'
import type { ChatOrigin, ChatSession } from '../src/shared/types'
import { countWaiting, groupChats, ordered, shortList, shownGroup, splitPinned } from '../src/shared/chat-order'

const base = makeServices().services.chat.create({})

describe('the project the sidebar shows', () => {
  const ids = new Set(['a', 'b'])
  it('follows the open chat until another project is picked', () => {
    expect(shownGroup(null, { projectId: 'a' }, ids)).toBe('a')
    expect(shownGroup('b', { projectId: 'a' }, ids)).toBe('b')
    expect(shownGroup('chats', { projectId: 'a' }, ids)).toBe('chats')
  })
  it('falls back when the picked project was deleted, and to Other chats without a project', () => {
    expect(shownGroup('gone', { projectId: 'a' }, ids)).toBe('a')
    expect(shownGroup('gone', { projectId: 'gone' }, ids)).toBe('chats')
    expect(shownGroup(null, undefined, ids)).toBe('chats')
  })
})

describe('ordering chats by hand', () => {
  it('saves a sort key without counting as activity, keeps it through other changes, and clears it', () => {
    const { services } = makeServices()
    const a = services.chat.create({})
    const b = services.chat.create({})
    const c = services.chat.create({})
    const before = new Map(services.chat.list().map((x) => [x.id, x.updatedAt]))
    const list = services.chat.reorder([c.id, a.id, b.id])
    const order = (id: string) => list.find((x) => x.id === id)?.sortOrder
    expect([order(c.id), order(a.id), order(b.id)]).toEqual([0, 1, 2])
    for (const x of list) expect(x.updatedAt).toBe(before.get(x.id))
    expect(services.chat.update(a.id, { title: 'Renamed' }).sortOrder).toBe(1)
    const cleared = services.chat.reorder([], [a.id, b.id, c.id])
    expect(cleared.every((x) => (x.sortOrder ?? null) === null)).toBe(true)
  })

  it('lists chats never placed by hand first, newest first, then the placed ones in their order', () => {
    const chat = (id: string, updatedAt: number, sortOrder: number | null) => ({ id, updatedAt, sortOrder })
    const out = ordered([chat('old', 1, null), chat('second', 50, 1), chat('first', 60, 0), chat('new', 9, null)])
    expect(out.map((x) => x.id)).toEqual(['new', 'old', 'first', 'second'])
  })
})

it('a chat made or renamed on another device reaches the list at once', () => {
  const { services, events } = makeServices()
  const { id } = services.chat.create({})
  services.chat.update(id, { title: 'From the phone' })
  const chat = events.filter((e) => e.channel === 'chat').map((e) => e.payload)
  expect(chat).toEqual([{ sessionId: id, type: 'setup' }, { sessionId: id, type: 'title', title: 'From the phone' }])
})

describe('pinned chats', () => {
  it('pinning is stored without counting as activity, survives other changes, and unpins', () => {
    const { services } = makeServices()
    const p = services.projects.create({ name: 'Work' })
    const a = services.chat.create({ projectId: p.id })
    const pinned = services.chat.pin(a.id, true)
    expect(pinned.pinnedAt).toBeTypeOf('number')
    expect(pinned.updatedAt).toBe(a.updatedAt)
    expect(services.chat.update(a.id, { title: 'Renamed' }).pinnedAt).toBe(pinned.pinnedAt)
    expect(services.chat.get(a.id).pinnedAt).toBe(pinned.pinnedAt)
    expect(services.chat.pin(a.id, false).pinnedAt ?? null).toBeNull()
  })

  it('pinned chats come first, in the order they were pinned, wherever they live', () => {
    const chat = (id: string, projectId: string | null, pinnedAt: number | null) => ({ id, projectId, pinnedAt })
    const { pinned, rest } = splitPinned([chat('loose', null, null), chat('inFolder', 'p1', 20), chat('looseTop', null, 10), chat('other', 'p1', null)])
    expect(pinned.map((x) => x.id)).toEqual(['looseTop', 'inFolder'])
    expect(rest.map((x) => x.id)).toEqual(['loose', 'other'])
  })
})

describe('the chat list', () => {
  const chat = (id: string, more: Partial<ChatSession> = {}): ChatSession => ({ ...base, id, title: id, ...more })
  const job = (id: string, parentId: string, more: Partial<ChatSession> = {}) => {
    const origin: ChatOrigin = { kind: 'job', parentId, toolCallId: 't', job: id, access: 'reader' }
    return chat(id, { origin, ...more })
  }
  const known = new Set(['p1', 'p2'])
  const ids = (list: { id: string }[] | undefined) => list?.map((c) => c.id)

  it('puts chats in their project, jobs under the chat that started them, and the rest in no project', () => {
    const g = groupChats([chat('a', { projectId: 'p1', updatedAt: 1 }), chat('b', { projectId: 'p1', updatedAt: 9 }), job('tests', 'a', { projectId: 'p1' }), chat('gone', { projectId: 'deleted' }), chat('old', { archivedAt: 5 }), chat('top', { projectId: 'p2', pinnedAt: 3 })], known)
    expect(ids(g.byProject.get('p1'))).toEqual(['b', 'a'])
    expect(ids(g.jobsOf.get('a'))).toEqual(['tests'])
    expect(ids(g.loose)).toEqual(['gone'])
    expect(ids(g.pinned)).toEqual(['top'])
    expect(g.byProject.has('p2')).toBe(false)
  })

  it('a filter keeps results under their project, and shows a matching job even when its chat does not match', () => {
    const g = groupChats([chat('Menu page', { projectId: 'p1' }), chat('Icons', { projectId: 'p1' }), job('Check the menu', 'Icons', { projectId: 'p1' }), chat('Dinner', { preview: 'a MENU for Saturday' })], known, ' menu ')
    expect(ids(g.byProject.get('p1'))?.sort()).toEqual(['Check the menu', 'Menu page'])
    expect(ids(g.loose)).toEqual(['Dinner'])
  })

  it('shows the first few and says how many more, but never hides one that needs you', () => {
    const many = Array.from({ length: 18 }, (_, i) => ({ id: `c${i}` }))
    const { shown, more } = shortList(many, 5, (c) => c.id === 'c14')
    expect(ids(shown)).toEqual(['c0', 'c1', 'c2', 'c3', 'c4', 'c14'])
    expect(more).toBe(12)
    expect(shortList(many.slice(0, 6), 5, () => false)).toEqual({ shown: many.slice(0, 6), more: 0 })
  })

  it('counts the chats and jobs that need you', () => {
    const list = [chat('a'), chat('b')]
    expect(countWaiting(list, new Map([['a', [chat('j')]]]), new Set(['j', 'b', 'elsewhere']))).toBe(2)
  })
})
