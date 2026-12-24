import { describe, expect, it } from 'vitest'
import { promptFromSteps, suggestedCommands } from '@shared/automation-steps'
import { automationProblem, lastRun, mayDo, missedWords } from '../src/renderer/src/pages/automation/words'

const plain = { tools: [], servers: [], knowledge: [], skills: [], commands: null }

describe('the steps of a drafted automation', () => {
  it('become a numbered task that ends with when to tell you', () => {
    expect(promptFromSteps(['Read the log', ' ', 'List the errors'], 'Only when there are errors')).toBe('1. Read the log\n2. List the errors\n\nWhen to tell me: Only when there are errors')
    expect(promptFromSteps(['Read the log'], '')).toBe('Read the log')
  })

  it('suggests only narrow commands', () => {
    expect(suggestedCommands(['npm  test', 'npm test', 'git status', 'git', 'rm -rf x', 'ls; rm x', 'node -e 1', 'sudo ls', 4])).toEqual(['npm test', 'git status'])
    expect(suggestedCommands('npm test')).toEqual([])
  })
})

describe('what the automation pages say', () => {
  it('names what it may do', () => {
    expect(mayDo(plain)).toBe('It may only think and write')
    expect(mayDo({ ...plain, tools: ['read', 'web_search'], commands: { mode: 'allowlist', allow: ['npm test'] } })).toBe('It may read files, run npm test and read the web')
  })

  it('says what is missing before it can be saved', () => {
    const ok = { prompt: 'Check', scheduleOk: true, watch: null, commands: null, folder: false }
    expect(automationProblem(ok)).toBeNull()
    expect(automationProblem({ ...ok, prompt: ' ' })).toMatch(/what it should do/)
    expect(automationProblem({ ...ok, commands: { mode: 'allowlist', allow: ['npm test'] } })).toMatch(/folder/)
  })

  it('shows a missed run as the last thing that happened', () => {
    const now = Date.now()
    expect(lastRun(undefined, null, now).text).toBe('Not run yet')
    expect(lastRun(undefined, now - 1000, now).text).toBe('Missed')
  })

  it('says how many were missed and why', () => {
    const now = Date.now()
    expect(missedWords([{ name: 'Backups', count: 1, last: now, why: 'asleep' }], now, 'this Mac').title).toBe('1 run was missed while this Mac was asleep')
    expect(missedWords([{ name: 'Backups', count: 3, last: now, why: 'closed' }], now, 'this Mac')).toMatchObject({ title: '3 runs were missed while Cloth was closed', detail: expect.stringContaining('2 earlier') })
  })
})
