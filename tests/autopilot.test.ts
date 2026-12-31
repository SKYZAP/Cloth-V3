import { describe, expect, it } from 'vitest'
import type { ReviewFinding, SpecWorkflow, StageGate } from '../src/shared/types'
import { autoAdvances, workflowReport } from '../src/main/agent/chat-text'
import { findingsLogLines, handoverText, stageNote, workflowSection } from '../src/main/agent/workflow'

const flow = (extra: Partial<SpecWorkflow> = {}): SpecWorkflow => ({ kind: 'spec-ship', stage: 'review', slug: 'due-dates', ...extra })
const gate = (stage: StageGate['stage'], findings?: ReviewFinding[]): StageGate => ({ stage, summary: ['done'], ...(findings ? { findings } : {}) })
const mustFix = (status?: 'open' | 'fixed'): ReviewFinding => ({ axis: 'break', fix: true, title: 'invalid date saved', ...(status ? { status } : {}) })

describe('Spec → Ship on its own', () => {
  it('goes on from the build and a review with nothing left to fix; the spec waits', () => {
    expect(autoAdvances(gate('spec'), flow())).toBe(false)
    expect(autoAdvances(gate('tickets'), flow())).toBe(false)
    expect(autoAdvances(gate('build'), flow())).toBe(true)
    expect(autoAdvances(gate('review', [mustFix('fixed'), { axis: 'standards', fix: false, title: 'name' }]), flow())).toBe(true)
    expect(autoAdvances(gate('grill'), flow())).toBe(false)
  })

  it('goes on from everything once stopping for approvals is off', () => {
    const stuck = { ...gate('build'), problems: ['a rule is broken'] }
    for (const g of [gate('review', [mustFix('open')]), gate('review', [mustFix()]), stuck, gate('grill')]) {
      expect(autoAdvances(g, flow())).toBe(false)
      expect(autoAdvances(g, flow({ autonomous: true }))).toBe(true)
    }
    expect(autoAdvances(undefined, flow({ autonomous: true }))).toBe(false)
  })

  it('is told to decide by itself, and never to commit', () => {
    expect(workflowSection(flow({ autonomous: true }))).toContain('there is no `ask_user` and no `ask_questions`')
    expect(workflowSection(flow())).not.toContain('Nobody stops to approve')
    expect(workflowSection(flow())).toContain('Never commit, push or open a pull request')
    expect(stageNote('done', 'x')).toContain('`ask_user`')
    expect(stageNote('done', 'x', true)).not.toContain('`ask_user`')
  })

  it('reports back when it finishes, stops for the person, or fails, and stays quiet when it goes on', () => {
    expect(workflowReport({ finished: gate('build'), onward: true, wrapped: false, slug: 'due-dates', reply: '' })).toBeNull()
    expect(workflowReport({ onward: false, wrapped: false, slug: null, reply: 'just chatting' })).toBeNull()
    expect(workflowReport({ onward: false, wrapped: true, slug: 'due-dates', reply: 'Shipped AC-1 to AC-5; all checks pass.' })).toEqual({ title: 'Build finished (due-dates)', body: 'Shipped AC-1 to AC-5; all checks pass.' })
    expect(workflowReport({ finished: gate('review', [mustFix('open'), mustFix('fixed')]), onward: false, wrapped: false, slug: 'due-dates', reply: '' })).toEqual({
      title: 'Build needs you (due-dates)',
      body: '1 finding to fix before shipping still open: pick what to fix.'
    })
    expect(workflowReport({ finished: gate('grill'), onward: false, wrapped: false, slug: null, reply: '' })?.body).toMatch(/spec is written/)
    expect(workflowReport({ error: 'Model overloaded', finished: gate('build'), onward: true, wrapped: false, slug: 'x', reply: '' })).toEqual({ title: 'Build stopped (x)', body: 'Model overloaded' })
  })
})

describe('the review stage', () => {
  it('runs two proven checks, reviews the diff itself, and fixes what is proven', () => {
    const text = workflowSection(flow()) ?? ''
    expect(text).toContain('start two checks in one turn (`task`, kind check')
    expect(text).toContain('- Spec: drive every criterion')
    expect(text).toContain('- Break: break it')
    expect(text).toContain('check what depends on what changed')
    expect(text).toContain('review the diff yourself')
    expect(text).not.toContain('second opinion')
    expect(text).toContain('a failure a real caller can reach')
    expect(text).toContain('the libraries\' public APIs')
    expect(text).toContain('no edits to existing test helpers or mocks')
    expect(text).toContain('At most two rounds')
    expect(text).toContain('Work on your own.')
    expect(stageNote('done', 'x')).toContain('Report in a short message')
    expect(stageNote('done', 'x')).toContain('specs/FINDINGS.md')
  })

  it('tells Build and Review whether the project has a verification skill', () => {
    expect(handoverText({ slug: 'x', gates: [], said: [], verify: null })).toContain('Verification skill: none yet')
    expect(handoverText({ slug: 'x', gates: [], said: [], verify: '.agents/skills/verify-app/SKILL.md' })).toContain('Verification skill: .agents/skills/verify-app/SKILL.md (read it')
    expect(handoverText({ slug: 'x', gates: [], said: [] })).not.toContain('Verification skill')
    expect(workflowSection(flow({ stage: 'build' }))).toMatch(/principle-prove-it-works[\s\S]*create-verification-skill/)
  })

  it("hands the review's proof, fixes and attention notes on to the wrap-up", () => {
    const review: StageGate = {
      stage: 'review',
      summary: ['checked'],
      findings: [{ axis: 'break', fix: true, title: 'invalid date saved', where: 'AC-2', status: 'fixed', proof: { command: 'node bin/todo.js add x --due 2026-02-30', observed: 'exit 0' } }],
      attention: ['the safety check only ran on the new file format']
    }
    const text = handoverText({ slug: 'x', gates: [review], said: [] })
    expect(text).toContain('Finding (break, fix before shipping, fixed): invalid date saved (AC-2); shown by `node bin/todo.js add x --due 2026-02-30`')
    expect(text).toContain('Attention: the safety check only ran on the new file format')
  })

  it('logs each finding for the repeat check, with whether it was proven and fixed', () => {
    expect(
      findingsLogLines('due-dates', '2026-11-10', [
        { axis: 'break', fix: true, title: 'invalid date\n saved', where: 'AC-2', status: 'fixed', proof: { command: 'c', observed: 'o' } },
        { axis: 'spec', fix: true, title: 'AC-4 untested', status: 'open' },
        { axis: 'standards', fix: false, title: 'unclear name' }
      ])
    ).toEqual([
      '- 2026-11-10 due-dates: [break, must fix, fixed, proven] invalid date saved (AC-2)',
      '- 2026-11-10 due-dates: [spec, must fix, open] AC-4 untested',
      '- 2026-11-10 due-dates: [standards, optional] unclear name'
    ])
    expect(findingsLogLines('x', 'd', [])).toEqual([])
  })
})
