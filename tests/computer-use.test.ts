import { describe, expect, it } from 'vitest'
import { ComputerController } from '../src/main/computer/tool'
import { buildXvfbRunArgs, createContainerComputerController } from '../src/main/computer/xvfb'
import type { Input, Point } from '../src/main/computer/input'
import type { ScreenDisplay } from '../src/main/computer/coords'

describe('Batched and UI-grounded computer use', () => {
  it('supports ui_tree inspection, grounded element clicking, and multi-action batch with a single screenshot', async () => {
    const calls: string[] = []
    let captures = 0
    let cursor: Point = { x: 10, y: 10 }
    const input: Input = {
      move: async (x, y) => {
        cursor = { x, y }
        calls.push(`move:${x},${y}`)
      },
      down: async () => {},
      up: async () => {},
      click: async (btn, count) => {
        calls.push(`click:${btn}:${count}`)
      },
      drag: async () => {},
      scroll: async () => {},
      typeText: async (text) => {
        calls.push(`type:${text}`)
      },
      key: async (k) => {
        calls.push(`key:${k}`)
      },
      holdKey: async () => {},
      cursor: async () => ({ ...cursor }),
      releaseAll: async () => {}
    }
    const display: ScreenDisplay = {
      id: 1,
      primary: true,
      bounds: { x: 0, y: 0, width: 1000, height: 600 },
      scaleFactor: 1,
      os: { x: 0, y: 0, width: 1000, height: 600 },
      pixels: { width: 1000, height: 600 },
      shot: { width: 1000, height: 600 }
    }
    const controller = new ComputerController({
      platform: 'win32',
      input: async () => input,
      displays: () => [display],
      capture: async () => {
        captures++
        return { data: 'AAAA', mimeType: 'image/png', width: 1000, height: 600, thumbnail: 'data:image/jpeg;base64,AA' }
      },
      zoom: async () => ({ data: 'AAAA', mimeType: 'image/png', width: 200, height: 200, thumbnail: '' }),
      uiTree: async (_d, q) =>
        [
          { name: 'Search box', role: 'Edit', rect: [100, 50, 300, 90] as [number, number, number, number], center: [200, 70] as [number, number] },
          { name: 'Submit', role: 'Button', rect: [320, 50, 400, 90] as [number, number, number, number], center: [360, 70] as [number, number] }
        ].filter((e) => !q || e.name.toLowerCase().includes(q.toLowerCase())),
      host: {
        permissions: async () => null,
        begin: async () => {},
        end: () => {},
        clothWindowAt: () => false,
        clothFocused: () => false,
        stopKeys: () => 'Ctrl+Alt+Esc'
      },
      sleep: async () => {}
    })

    const tool = controller.tool({
      owner: 'chat1',
      consent: { granted: () => true, ask: async () => true }
    })

    // 1. ui_tree inspection
    const tree = await tool.execute('t1', { action: 'ui_tree', text: 'Submit' })
    const treeText = tree.content.map((c) => (c.type === 'text' ? c.text : '')).join('\n')
    expect(treeText).toContain('[Button] "Submit" center=[360, 70]')
    expect(captures).toBe(0)

    // 2. Grounded element click
    await tool.execute('t2', { action: 'left_click', element: 'Submit' })
    expect(calls).toContain('move:360,70')
    expect(captures).toBe(1)

    // 3. Batch of 3 actions takes ONLY 1 additional screenshot!
    calls.length = 0
    const batched = await tool.execute('t3', {
      action: 'batch',
      actions: [
        { action: 'left_click', element: 'Search box' },
        { action: 'type', text: 'hello' },
        { action: 'key', text: 'Return' }
      ]
    })
    expect(calls).toEqual(['move:200,70', 'click:left:1', 'type:hello', 'key:Return'])
    expect(captures).toBe(2)
    expect(JSON.stringify(batched.content)).toContain('Ran 3 batched actions')
  })

  it('builds localhost-only Docker Xvfb/noVNC args and executes containerized xdotool/scrot computer actions', async () => {
    const { args, novncUrl } = buildXvfbRunArgs({ containerName: 'cloth-gui-test', vncPort: 6088, width: 1280, height: 720 })
    expect(args).toContain('127.0.0.1:6088:6080')
    expect(novncUrl).toContain('http://127.0.0.1:6088/vnc.html')

    const executed: string[] = []
    const { controller } = createContainerComputerController({
      containerName: 'cloth-gui-test',
      exec: async (cmdArgs) => {
        const sh = cmdArgs[cmdArgs.length - 1]
        executed.push(sh)
        return { code: 0, stdout: sh.includes('base64') ? 'AAAA' : '', stderr: '' }
      }
    })
    const tool = controller.tool({ owner: 'auto1', consent: { granted: () => true, ask: async () => true } })
    const out = await tool.execute('c1', { action: 'left_click', coordinate: [400, 300] })
    expect(executed.some((c) => c.includes('xdotool mousemove 400 300'))).toBe(true)
    expect(executed.some((c) => c.includes('xdotool click'))).toBe(true)
    expect(executed.some((c) => c.includes('scrot'))).toBe(true)
    expect(out.content.some((c) => c.type === 'image')).toBe(true)
  })
})
