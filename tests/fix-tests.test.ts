import { describe, expect, it } from 'vitest'
import { untestedFixes } from '../scripts/check-fix-tests.mjs'

const commit = (subject: string, files: string[], body = '') => ({ hash: 'abc1234', subject, body, files })

describe('fix commits need a test', () => {
  it('flags a fix that changes no test', () => {
    expect(untestedFixes([commit('fix(chat): titles drop guillemets', ['src/main/agent/chat-text.ts'])])).toHaveLength(1)
  })

  it('accepts a fix with a test or a journey change', () => {
    expect(untestedFixes([commit('fix(chat): titles drop guillemets', ['src/main/agent/chat-text.ts', 'tests/chat-titles.test.ts'])])).toEqual([])
    expect(untestedFixes([commit('fix(verify): wait for the palette', ['.claude/skills/verify-cloth/scripts/journeys.mjs'])])).toEqual([])
  })

  it('accepts a fix whose body says why it has no test', () => {
    expect(untestedFixes([commit('fix(lemonade): quit waits for it', ['src/main/run/lemonade.ts'], 'Untested: needs a real Lemonade process')])).toEqual([])
    expect(untestedFixes([commit('fix(lemonade): quit waits for it', ['src/main/run/lemonade.ts'], 'Untested:')])).toHaveLength(1)
  })

  it('leaves other kinds of commit and build-only fixes alone', () => {
    expect(untestedFixes([commit('feat(chat): themes', ['src/a.ts']), commit('fix(build): sign the Mac app', ['electron-builder.yml']), commit('fix(ci): cache npm', ['.github/workflows/tests.yml'])])).toEqual([])
  })
})
