import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { walkTestTool } from '../src/main/agent/look-tools'
import { SwatchService } from '../src/main/swatches/swatches'
import { judgeWalk, walkText, type WalkRun } from '../src/main/swatches/walk'
import { makeServices } from './helpers'

const level = {
  height: 2.7,
  bounds: { min: [0, 0] as [number, number], max: [6, 3] as [number, number] },
  colliders: [{ min: [2.9, 0, 0] as [number, number, number], max: [3.1, 2.7, 2] as [number, number, number] }]
}
const walked = (points: [number, number][], more: Partial<WalkRun> = {}): WalkRun => ({
  samples: points.map(([x, z], i) => ({ t: i * 16, x, y: 1.6, z })),
  frames: points.map(() => 16.7),
  hasHook: true,
  pictureMoved: true,
  stuck: [],
  ...more
})

describe('walk_test', () => {
  let workspace = ''
  afterEach(() => workspace && rmSync(workspace, { recursive: true, force: true }))

  it('passes a walk through the doorway and measures it', () => {
    const run = walked([[0.5, 2.5], [1.5, 2.5], [2.5, 2.5], [3.5, 2.5], [4.5, 2.5], [5.5, 2.5]])
    const report = judgeWalk(run, level)
    expect(report.metres).toBeCloseTo(5)
    expect(report.coverage).toBeCloseTo(6 / 18)
    expect(walkText('a.html', report, [], true)).toContain('OK walked a.html')
  })

  it('names the places where the player was inside a wall, outside or stuck', () => {
    const text = walkText('a.html', judgeWalk(walked([[2.5, 1], [3, 1], [3.5, 1], [9, 1]], { stuck: [{ x: 1, z: 2 }] }), level), ['boom'], true)
    expect(text).toContain('PROBLEMS')
    expect(text).toContain('inside a wall in 1 place: (3.0, 1.0)')
    expect(text).toContain('left the level')
    expect(text).toContain('stuck in 1 place: (1.0, 2.0)')
    expect(text).toContain('- boom')
  })

  it('says so when the page does not move or cannot be read', () => {
    expect(walkText('a', judgeWalk(walked([[1, 1], [1, 1]]), undefined), [], false)).toContain('holding W did not move the player')
    expect(walkText('a', judgeWalk(walked([], { frames: [16], hasHook: false, pictureMoved: false }), undefined), [], false)).toContain('window.clothWalk')
  })

  it('serves the workspace page to the walker and judges it with level.json', async () => {
    workspace = mkdtempSync(join(tmpdir(), 'cloth-walk-'))
    writeFileSync(join(workspace, 'game.html'), '<!doctype html><p>game</p>')
    writeFileSync(join(workspace, 'level.json'), JSON.stringify(level))
    const { services } = makeServices()
    const swatches = new SwatchService(services.ctx, services.settings, undefined, undefined, async (url, opts) => {
      expect(await (await fetch(url)).text()).toContain('game')
      expect(opts).toMatchObject({ start: '#go', seconds: 5 })
      return { run: walked([[2.5, 1], [3, 1]]), errors: [] }
    })
    const tool = walkTestTool(swatches, { collectionIds: [], skillsEnabled: false, workspace })
    const res = await tool.execute('1', { path: 'game.html', level: 'level.json', start: '#go', seconds: 5 })
    expect(res.content[0]).toMatchObject({ type: 'text', text: expect.stringContaining('inside a wall') })
    await expect(tool.execute('2', { path: '../x.html' })).rejects.toThrow()
    await expect(tool.execute('3', {})).rejects.toThrow('swatch id or a workspace HTML path')
  })
})
