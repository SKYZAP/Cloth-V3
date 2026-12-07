import { describe, expect, it } from 'vitest'
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { listPlans, planMarkdown, readPlan, savePlan } from '../src/main/agent/plans'

const plan = { title: 'Add order states', steps: ['Add a status column', 'Move orders through it'], notes: 'Old orders start as **placed**.', diagram: 'stateDiagram-v2\n  [*] --> Placed\n  Placed --> Shipped: ship' }
const at = new Date(2026, 11, 5, 10).getTime()

describe('plans', () => {
  it('writes a plan as Markdown: steps, then its state diagram, then notes', () => {
    const md = planMarkdown(plan, { chatId: 'chat_1', at })
    expect(md).toMatch(/^---\ntitle: Add order states\ncreated: .+\nchat: chat_1\n---\n\n# Add order states\n\n## Steps\n\n1\. Add a status column\n2\. Move orders through it/)
    expect(md).toContain('## States\n\n```mermaid\nstateDiagram-v2')
    expect(md.indexOf('## States')).toBeLessThan(md.indexOf('## Notes'))
  })

  it('writes the goal under the title and lists the files after the steps', () => {
    const md = planMarkdown({ ...plan, goal: 'Orders show where they are.', files: [{ path: 'src/orders.ts', change: 'change' }, { path: 'tests/orders.test.ts', change: 'add' }] }, { chatId: null, at })
    expect(md).toContain('# Add order states\n\nOrders show where they are.\n\n## Steps')
    expect(md).toContain('## Files\n\n- Change `src/orders.ts`\n- Add `tests/orders.test.ts`\n\n## States')
  })

  it('saves one file per plan, replacing a revision from the same chat, and lists them newest first', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cloth-plans-'))
    const a = savePlan(dir, plan, { chatId: 'chat_1', at })
    expect(a).toBe('2026-12-05-add-order-states.md')
    // Revised in the same chat: same file. The same title from another chat: a file of its own.
    expect(savePlan(dir, { ...plan, steps: ['Only one step'] }, { chatId: 'chat_1', at })).toBe(a)
    expect(savePlan(dir, plan, { chatId: 'chat_2', at: at + 1000 })).toBe('2026-12-05-add-order-states-2.md')
    expect(readdirSync(dir)).toHaveLength(2)
    expect(readFileSync(join(dir, a), 'utf8')).toContain('1. Only one step')
    const list = listPlans(dir)
    expect(list.map((p) => [p.file, p.chatId, p.steps])).toEqual([
      ['2026-12-05-add-order-states-2.md', 'chat_2', 2],
      ['2026-12-05-add-order-states.md', 'chat_1', 1]
    ])
    expect(readPlan(dir, a)).toMatch(/^# Add order states/)
  })

  it('reads only plan files inside the folder', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cloth-plans-'))
    expect(() => readPlan(dir, '../settings.json')).toThrow(/Not a plan file/)
    expect(() => readPlan(dir, '..\secrets.md')).toThrow(/Not a plan file/)
    expect(listPlans(join(dir, 'missing'))).toEqual([])
  })
})
