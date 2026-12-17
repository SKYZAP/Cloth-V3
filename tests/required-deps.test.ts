import { describe, expect, it } from 'vitest'
import { requiredBy, type Dependency } from '@shared/deps'

const dep = (id: Dependency['id'], optional = false): Dependency => ({ id, name: id, source: 'system', status: 'missing', version: null, usedFor: '', optional })

describe('which dependencies onboarding asks for', () => {
  it('asks for Python and Node only when a chosen language needs them', () => {
    expect(requiredBy(dep('python', true), new Set(['python']))).toBe(true)
    expect(requiredBy(dep('python', true), new Set(['typescript']))).toBe(false)
    expect(requiredBy(dep('node', true), new Set(['javascript']))).toBe(true)
    expect(requiredBy(dep('node', true), new Set())).toBe(false)
  })

  it('always asks for git and gh, and otherwise follows optional', () => {
    expect(requiredBy(dep('git', true), new Set())).toBe(true)
    expect(requiredBy(dep('gh', true), new Set())).toBe(true)
    expect(requiredBy(dep('docker', true), new Set())).toBe(false)
    expect(requiredBy(dep('bash'), new Set())).toBe(true)
  })
})
