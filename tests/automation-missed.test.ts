import { afterEach, describe, expect, it } from 'vitest'
import { fauxAssistantMessage } from '@earendil-works/pi-ai'
import { registerFauxProvider } from '@earendil-works/pi-ai/compat'
import type { Automation, Settings, WorkflowEvent } from '../src/shared/types'
import { slotsBetween } from '../src/main/workflows/clock'
import { makeServices, until } from './helpers'

const HOUR = 3_600_000
const at = (hours: number, minutes = 0) => new Date(2031, 2, 3, hours, minutes).getTime()
const task: Automation = { prompt: 'Check the backups.', agentId: null, tools: [], servers: [], collectionIds: [], skills: [], watch: null, commands: null }

let faux: ReturnType<typeof registerFauxProvider> | null = null
let stop: (() => void) | null = null
afterEach(() => {
  stop?.()
  faux?.unregister()
  stop = null
  faux = null
})

function setup(missedRuns: Settings['missedRuns']) {
  const { services, events } = makeServices()
  const provider = services.providers.create({ name: 'faux', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:1/v1' })
  services.settings.update({ defaultModel: { providerId: provider.id, modelId: 'faux-1' }, missedRuns })
  faux = registerFauxProvider({ api: 'openai-completions', provider: 'faux' })
  faux.setResponses(Array.from({ length: 8 }, () => () => fauxAssistantMessage('Backups are fine.')))
  const { workflows } = services
  let now = at(8)
  workflows.clock.now = () => now
  workflows.settleDelayMs = 0
  stop = () => workflows.stopScheduler()
  const wf = workflows.createAutomation({ name: 'Backups', automation: task, cron: '0 * * * *', cronEnabled: true })
  const told = () => events.map((e) => e.payload as WorkflowEvent).filter((e): e is Extract<WorkflowEvent, { type: 'missed' }> => e.type === 'missed')
  const finished = (n: number) => until(() => workflows.runs(wf.id).length === n && workflows.runs(wf.id).every((r) => r.status !== 'running'))
  return { services, workflows, id: wf.id, told, finished, setNow: (t: number) => (now = t) }
}

describe('the times a schedule passed', () => {
  it('counts each one after the last look, and none when nothing passed', () => {
    expect(slotsBetween('0 * * * *', at(8), at(11, 30))).toEqual({ count: 3, first: at(9), last: at(11) })
    expect(slotsBetween('0 * * * *', at(8), at(8, 59))).toBeNull()
  })

  it('stops counting a schedule that passed very many times, but still knows the latest', () => {
    expect(slotsBetween('* * * * *', at(0), at(0) + 48 * HOUR)).toMatchObject({ count: 500, last: at(0) + 48 * HOUR })
  })
})

describe('missed runs', () => {
  it('runs on time once, however often it is woken', async () => {
    const { workflows, id, finished, setNow } = setup('ask')
    setNow(at(9, 1))
    await workflows.tick(id)
    await workflows.tick(id)
    await finished(1)
    expect(workflows.missedRuns()).toEqual([])
  })

  it('asks after sleep, and running it now clears it and cannot run it twice', async () => {
    const { workflows, id, told, finished, setNow } = setup('ask')
    setNow(at(11, 30))
    await workflows.tick(id)
    await until(() => told().length > 0)
    expect(told()[0]).toMatchObject({ notify: true, missed: [{ id, name: 'Backups', count: 3, last: at(11), why: 'asleep' }] })
    expect(workflows.runs(id)).toEqual([])

    workflows.runMissed(id)
    expect(() => workflows.runMissed(id)).toThrow(/already started or skipped/)
    await finished(1)
    expect(workflows.missedRuns()).toEqual([])
  })

  it('notices runs that passed while Cloth was closed, and tells you once', async () => {
    const { workflows, id, told, setNow } = setup('ask')
    workflows.stopScheduler()
    setNow(at(10, 1))
    workflows.startScheduler()
    expect(workflows.missedRuns()).toMatchObject([{ id, count: 2, why: 'closed' }])
    workflows.settleMissed()
    workflows.settleMissed()
    expect(told().map((e) => e.notify)).toEqual([true, false])
    workflows.skipMissed(id)
    expect(workflows.missedRuns()).toEqual([])
    expect(workflows.runs(id)).toEqual([])
  })

  it('runs once for many missed times when set to run once', async () => {
    const { workflows, id, finished, setNow } = setup('once')
    setNow(at(13, 30))
    await workflows.tick(id)
    await finished(1)
    workflows.settleMissed()
    await workflows.tick(id)
    expect(workflows.runs(id)).toHaveLength(1)
  })

  it('drops them when set to skip', async () => {
    const { services, workflows, id, setNow } = setup('ask')
    workflows.startScheduler()
    setNow(at(13, 30))
    await workflows.tick(id)
    expect(workflows.missedRuns()).toHaveLength(1)
    services.settings.update({ missedRuns: 'skip' })
    expect(workflows.missedRuns()).toEqual([])
    expect(workflows.runs(id)).toEqual([])
  })

  it('forgets them when the automation is turned off', async () => {
    const { workflows, id, setNow } = setup('ask')
    setNow(at(13, 30))
    await workflows.tick(id)
    workflows.saveAutomation(id, { cronEnabled: false })
    expect(workflows.missedRuns()).toEqual([])
  })
})

describe('an open list of automations', () => {
  it('hears about every rename and delete', () => {
    const { services, events } = makeServices()
    const { workflows } = services
    const wf = workflows.createAutomation({ name: 'Backups', automation: task, cron: null, cronEnabled: false })
    const changes = () => events.map((e) => e.payload as WorkflowEvent).filter((e) => e.type === 'changed' && e.workflowId === wf.id).length
    const before = changes()
    workflows.save(wf.id, { name: 'Nightly backups' })
    expect(changes()).toBe(before + 1)
    workflows.remove(wf.id)
    expect(changes()).toBe(before + 2)
  })
})
