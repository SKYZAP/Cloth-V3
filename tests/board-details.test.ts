import { describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cardState, type TicketPipeline } from '../src/shared/boards'
import { criteriaIn, detailsBrief, keywords, likelyFiles, linksIn, relatedSpecs, ticketDetails } from '../src/main/boards/details'
import { reviewOf } from '../src/main/boards/boards'

function project(): string {
  const dir = mkdtempSync(join(tmpdir(), 'cloth-bd-'))
  for (const f of ['src/billing/invoice-export.ts', 'src/billing/invoice.ts', 'src/auth/login.ts', 'tests/invoice-export.test.ts', 'docs/specs/invoice-pdf/spec.md', 'docs/specs/dark-mode/spec.md']) {
    mkdirSync(join(dir, f, '..'), { recursive: true })
    writeFileSync(join(dir, f), f.endsWith('spec.md') ? `# ${f.includes('invoice') ? 'Invoice PDF export' : 'Dark mode'}\n` : 'x\n')
  }
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'pipe' })
  execFileSync('git', ['add', '-A'], { cwd: dir, stdio: 'pipe' })
  return dir
}

const pipe = (p: Partial<TicketPipeline>): TicketPipeline => ({ stage: 'new', status: 'queued', goal: '', requirements: [], outOfScope: [], sendBacks: 0, agents: { planner: null, reviewer: null, implementer: null }, updatedAt: 0, ...p })

describe('ticket details', () => {
  it('reads criteria, links and keywords from what the tracker wrote', () => {
    const d = 'Export invoices.\n\n## Acceptance criteria\n- A PDF per invoice\n- Totals match\n\n## Notes\n- not a criterion\n- [ ] Works offline\nSee https://example.com/design.'
    expect(criteriaIn(d)).toEqual(['A PDF per invoice', 'Totals match', 'Works offline'])
    expect(linksIn(d)).toEqual(['https://example.com/design'])
    expect(keywords('Add PDF export for the invoices')).toEqual(['pdf', 'export', 'invoices'])
  })

  it('infers earlier specs and likely files from the code folder', async () => {
    const dir = project()
    expect(relatedSpecs(dir, keywords('Invoice export as PDF'))).toEqual(['docs/specs/invoice-pdf'])
    const files = await likelyFiles(dir, keywords('Invoice export'))
    expect(files[0]).toBe('src/billing/invoice-export.ts')
    expect(files).not.toContain('src/auth/login.ts')
    expect(files.indexOf('tests/invoice-export.test.ts')).toBeGreaterThan(files.indexOf('src/billing/invoice-export.ts'))
  })

  it('marks where each detail came from, and your edits win', async () => {
    const dir = project()
    const base = { title: 'Invoice export', description: 'Let people download invoices.', folder: dir }
    const d = await ticketDetails({ ...base, pipeline: pipe({ goal: 'Let people download invoices.', requirements: ['A button on each invoice'] }) })
    expect(d.goal).toEqual({ value: 'Let people download invoices.', source: 'tracker' })
    expect(d.acceptance).toMatchObject({ value: ['A button on each invoice'], source: 'inferred', from: 'the requirements agent' })
    expect(d.files.source).toBe('inferred')
    const edited = await ticketDetails({ ...base, pipeline: null, edits: { files: ['src/billing/invoice.ts'], acceptance: [] } })
    expect(edited.files).toEqual({ value: ['src/billing/invoice.ts'], source: 'you' })
    expect(edited.acceptance).toEqual({ value: [], source: 'you' })
    expect(detailsBrief(edited)).toContain('Files it probably touches (set by the user): src/billing/invoice.ts')
  }, 20_000)
})

describe('card states', () => {
  it('colours a card from its agents, then a linked PR', () => {
    expect(cardState({ stage: 'new', pipeline: null, linkedPr: null })).toBe('todo')
    expect(cardState({ stage: 'build', pipeline: pipe({ stage: 'build', status: 'running' }) })).toBe('building')
    expect(cardState({ stage: 'rev', pipeline: pipe({ stage: 'rev', status: 'needsYou' }) })).toBe('review')
    expect(cardState({ stage: 'build', pipeline: pipe({ stage: 'build', status: 'error' }) })).toBe('failing')
    const pr = { number: 1, url: '', checks: 'pass' as const, merging: false }
    expect(cardState({ stage: 'pr', pipeline: pipe({ stage: 'pr', status: 'running', pr }) })).toBe('review')
    expect(cardState({ stage: 'pr', pipeline: pipe({ stage: 'pr', status: 'running', pr: { ...pr, review: 'approved' } }) })).toBe('done')
    expect(cardState({ stage: 'pr', pipeline: pipe({ stage: 'pr', status: 'running', pr: { ...pr, checks: 'fail' } }) })).toBe('failing')
    const linked = { number: 2, url: '', title: '', branch: '', checks: 'fail' as const, review: 'none' as const, draft: false }
    expect(cardState({ stage: 'new', pipeline: null, linkedPr: linked })).toBe('failing')
    expect(cardState({ stage: 'new', pipeline: null, linkedPr: { ...linked, checks: 'pending' } })).toBe('review')
  })

  it("maps GitHub's review decision", () => {
    expect([reviewOf('APPROVED'), reviewOf('CHANGES_REQUESTED'), reviewOf('REVIEW_REQUIRED'), reviewOf(undefined)]).toEqual(['approved', 'changes', 'pending', 'none'])
  })
})

describe('likely files in part of a repository', () => {
  it('lists only the folder’s own files', async () => {
    const dir = project()
    const files = await likelyFiles(join(dir, 'src', 'billing'), keywords('Invoice export'))
    expect(files).toEqual(['invoice-export.ts', 'invoice.ts'])
  })
})
