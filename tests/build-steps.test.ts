import { describe, expect, it } from 'vitest'
import { buildSteps } from '../src/renderer/src/lib/buildSteps'
import { specOutline } from '../src/renderer/src/lib/specDoc'
import { workflowSaid } from '../src/main/agent/workflow'
import type { UiMessage } from '../src/shared/types'

const notes = (...a: Parameters<typeof buildSteps>) => buildSteps(...a).map((s) => `${s.label}: ${s.state}, ${s.note}`)

describe('the three steps of a Build', () => {
  it('says whose turn it is while the spec is written', () => {
    expect(notes({ stage: 'grill' }, true, false)[0]).toBe('Spec: now, Working on it')
    expect(notes({ stage: 'grill' }, false, false)[0]).toBe('Spec: now, Needs your answer')
    expect(notes({ stage: 'grill' }, false, true)).toEqual(['Spec: now, Needs your OK', 'Build: next, Starts when you approve', 'Review: next, Runs by itself'])
  })

  it('counts older spec and ticket stages as the spec', () => {
    expect(notes({ stage: 'tickets' }, false, true)[0]).toBe('Spec: now, Needs your OK')
  })

  it('moves on, and says when the review will ask first', () => {
    expect(notes({ stage: 'build', autoContinue: false }, true, false)).toEqual(['Spec: done, You approved it', 'Build: now, Working on it', 'Review: next, Starts when you approve the build'])
    expect(buildSteps({ stage: 'done' }, false, false).every((s) => s.state === 'done')).toBe(true)
  })
})

describe('the outline of a spec', () => {
  it('reads its title and what it leaves out', () => {
    expect(specOutline('# Spec: Team **accounts**\n\n## Criteria\n- a\n\n## Out of scope\n- Billing for each team\n  with a second line\n- [SSO](x.md)\n\n## Testing\n- b')).toEqual({ title: 'Team accounts', leftOut: ['Billing for each team', 'SSO'] })
  })

  it('makes nothing up when they are missing', () => {
    expect(specOutline('Some text\n\n## Out of scope\nNone.')).toEqual({ title: null, leftOut: [] })
    expect(specOutline('')).toEqual({ title: null, leftOut: [] })
  })
})

it('does not take the start line of an old or new Build for something the person said', () => {
  const said = (text: string) => workflowSaid([{ id: 'm', role: 'user', createdAt: 1, workflowStage: 'grill', blocks: [{ type: 'text', text }] } as UiMessage])
  expect(said('Started Spec → Ship')).toEqual([])
  expect(said('Started a Build')).toEqual([])
  expect(said('Add team accounts')).toEqual(['Add team accounts'])
})
