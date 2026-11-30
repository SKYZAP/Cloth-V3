import { describe, expect, it } from 'vitest'
import type { ModelInfo, Provider } from '../src/shared/types'
import { modelSections, type ModelListSection, type ModelOption } from '../src/renderer/src/lib/model-list'

const provider = (id: string, name: string) => ({ id, name }) as Provider
const OPENAI = provider('openai', 'OpenAI')
const OPENROUTER = provider('openrouter', 'OpenRouter')

const option = (p: Provider, id: string, name = id, extra: Partial<ModelInfo> = {}): ModelOption => ({
  key: `${p.id}::${id}`,
  ref: { providerId: p.id, modelId: id },
  model: { id, name, contextWindow: 128_000, reasoning: false, vision: false, ...extra } as ModelInfo,
  provider: p,
  local: false
})

const OPTIONS = [
  option(OPENAI, 'gpt-6-luna', 'GPT-6 Luna', { reasoning: true }),
  option(OPENAI, 'gpt-4o', 'GPT-4o'),
  option(OPENROUTER, 'meta-llama/llama-4-maverick-17b-128e-instruct-fp8', 'Meta: Llama 4 Maverick 17B 128E Instruct (FP8)'),
  option(OPENROUTER, 'qwen/qwen3-coder-480b-a35b-instruct', 'Qwen3 Coder 480B')
]

/** Each section as "Title: model ids", with (provider) after rows that name their provider. */
const outline = (sections: ModelListSection[]) =>
  sections.map((s) => `${s.title ?? '-'}: ${s.rows.map((r) => (r.kind === 'model' ? r.option.model.id + (r.showProvider ? ` (${r.option.provider.name})` : '') : r.kind)).join(', ')}`)

const base = { options: OPTIONS, query: '', tests: [], starred: [] as string[], none: null, unavailable: null }

describe('model picker list', () => {
  it('puts favourites first, in the order they were starred, then the rest under their providers', () => {
    const sections = modelSections({ ...base, starred: ['openrouter::qwen/qwen3-coder-480b-a35b-instruct', 'openai::gpt-6-luna'] })
    expect(outline(sections)).toEqual([
      'Favourites: qwen/qwen3-coder-480b-a35b-instruct (OpenRouter), gpt-6-luna (OpenAI)',
      'OpenAI: gpt-4o',
      'OpenRouter: meta-llama/llama-4-maverick-17b-128e-instruct-fp8'
    ])
  })

  it('has no headings for one provider and no favourites, and one heading once something is starred', () => {
    const openaiOnly = OPTIONS.filter((o) => o.provider.id === 'openai')
    expect(outline(modelSections({ ...base, options: openaiOnly }))).toEqual(['-: gpt-6-luna, gpt-4o'])
    expect(outline(modelSections({ ...base, options: openaiOnly, starred: ['openai::gpt-4o'] }))).toEqual(['Favourites: gpt-4o (OpenAI)', 'OpenAI: gpt-6-luna'])
  })

  it('when searching, keeps matching favourites first and ranks the other matches best first, each naming its provider', () => {
    const sections = modelSections({ ...base, query: 'qwen', starred: ['openai::gpt-6-luna'] })
    expect(outline(sections)).toEqual(['-: qwen/qwen3-coder-480b-a35b-instruct (OpenRouter)'])
    const both = modelSections({ ...base, query: 'gpt', starred: ['openai::gpt-4o'] })
    expect(outline(both)).toEqual(['Favourites: gpt-4o (OpenAI)', 'Matches: gpt-6-luna (OpenAI)'])
  })

  it('shows the default and an unavailable current model on top, but not while searching', () => {
    const sections = modelSections({ ...base, none: 'Default model', unavailable: { providerId: 'gone', modelId: 'old-model' } })
    expect(outline(sections)[0]).toBe('-: none, unavailable')
    expect(outline(modelSections({ ...base, query: 'gpt', none: 'Default model' }))[0]).not.toContain('none')
  })

  it('applies the filters to favourites too, and leaves out a favourite that no longer exists', () => {
    const sections = modelSections({ ...base, tests: [(o) => o.model.reasoning], starred: ['openai::gpt-4o', 'gone::model'] })
    expect(outline(sections)).toEqual(['-: gpt-6-luna'])
  })
})
