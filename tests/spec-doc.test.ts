import { describe, expect, it } from 'vitest'
import { decisionsOf, specOutline } from '../src/shared/spec-doc'
import { workflowSaid } from '../src/main/agent/workflow'
import type { UiMessage } from '../src/shared/types'

describe('the outline of a spec', () => {
  it('reads its title and what it leaves out', () => {
    expect(specOutline('# Spec: Team **accounts**\n\n## Criteria\n- a\n\n## Out of scope\n- Billing for each team\n  with a second line\n- [SSO](x.md)\n\n## Testing\n- b')).toEqual({ title: 'Team accounts', leftOut: ['Billing for each team', 'SSO'] })
  })

  it('makes nothing up when they are missing', () => {
    expect(specOutline('Some text\n\n## Out of scope\nNone.')).toEqual({ title: null, leftOut: [] })
    expect(specOutline('')).toEqual({ title: null, leftOut: [] })
  })
})

describe('the decisions of a spec', () => {
  const record = (name: string, text = '') => ({ path: `docs/adr/${name}`, text })
  const all = [record('README.md', 'docs/specs/search/'), record('0001-sqlite.md', 'Spec: docs/specs/search/spec.md'), record('0002-tokens.md'), record('0003-files.md'), record('0012-sort.md'), record('0004-more.md', 'Spec: docs/specs/search-v2/spec.md')]
  const names = (slug: string | null, ...docs: (string | null)[]) => decisionsOf(slug, all, docs).map((r) => r.path.slice(9, 13))

  it('are the ones that name the spec, or that it names', () => {
    expect(names('search', '# Search')).toEqual(['0001'])
    expect(names('search', 'See [tokens](../../adr/0002-tokens.md) and ADR 3.', null)).toEqual(['0001', '0002', '0003'])
    expect(names('search-v2')).toEqual(['0004'])
    expect(names('other', 'Nothing decided in 2002.')).toEqual([])
    expect(names(null, 'ADR 3')).toEqual([])
  })
})

it('does not take the start line of an old or new Build for something the person said', () => {
  const said = (text: string) => workflowSaid([{ id: 'm', role: 'user', createdAt: 1, workflowStage: 'grill', blocks: [{ type: 'text', text }] } as UiMessage])
  expect(said('Started Spec → Ship')).toEqual([])
  expect(said('Started a Build')).toEqual([])
  expect(said('Add team accounts')).toEqual(['Add team accounts'])
})
