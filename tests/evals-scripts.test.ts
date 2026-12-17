import { describe, expect, it } from 'vitest'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Runner } from '@shared/types'
import { buildTools, type ToolScope } from '../src/main/agent/tools'
import { gradeDeterministic } from '../src/main/evals'
import { buildCommand } from '../src/main/run/run'
import { makeServices } from './helpers'

describe('Evals, sandboxed run_script and speculative decoding', () => {
  it('grades deterministic eval assertions cleanly', () => {
    const pass = gradeDeterministic('{"status":"ok","count":3}', { id: 'c1', prompt: 'p', contains: ['status'], notContains: ['error'], jsonValid: true, regex: '"count":\\s*\\d+' })
    expect(pass.passed).toBe(true)
    expect(pass.score).toBe(1)

    const fail = gradeDeterministic('error: nope', { id: 'c2', prompt: 'p', contains: ['ok'], notContains: ['error'], jsonValid: true })
    expect(fail.passed).toBe(false)
    expect(fail.failures.length).toBe(3)
  })

  it('executes sandboxed run_script with cloth SDK and blocks process/require access', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cloth-script-'))
    try {
      writeFileSync(join(dir, 'data.json'), JSON.stringify({ items: [10, 20, 30] }))
      const { services } = makeServices()
      const scope: ToolScope = { collectionIds: [], skillsEnabled: false, customTools: true, workspace: dir, sessionId: 's1' }
      const tools = buildTools({ rag: services.rag, skills: services.skills, web: services.web, custom: services.custom }, scope)
      const rs = tools.find((t) => t.name === 'run_script')!

      const out = await rs.execute('c1', {
        code: `
          const raw = await cloth.readFile('data.json');
          const sum = JSON.parse(raw).items.reduce((a, b) => a + b, 0);
          cloth.log('computed', sum);
          return { sum, hasProcess: typeof process !== 'undefined', hasRequire: typeof require !== 'undefined' };
        `
      })
      const txt = out.content.map((c) => (c.type === 'text' ? c.text : '')).join('\n')
      expect(txt).toContain('"sum": 60')
      expect(txt).toContain('"hasProcess": false')
      expect(txt).toContain('"hasRequire": false')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('emits speculative decoding flags (-md / --spec-draft-n-max) in buildCommand', () => {
    const runner: Runner = {
      id: 'r_spec',
      name: 'Speculative',
      builtin: null,
      serverPath: 'llama-server',
      modelPath: '/models/main.gguf',
      mmprojPath: null,
      alias: 'main',
      port: 8091,
      contextSize: 8192,
      gpuLayers: -1,
      flashAttention: true,
      sampling: {},
      device: null,
      extraArgs: '',
      useInChats: true,
      reasoning: 'default',
      draftModelPath: '/models/draft-0.5b.gguf',
      draftMax: 8,
      idleMinutes: 10,
      source: null,
      createdAt: 0,
      updatedAt: 0
    }
    const cmd = buildCommand(runner, '/bin/llama-server')
    expect(cmd.args).toContain('-md')
    expect(cmd.args).toContain('/models/draft-0.5b.gguf')
    expect(cmd.args).toContain('--spec-draft-n-max')
    expect(cmd.args).toContain('8')
  })
})
