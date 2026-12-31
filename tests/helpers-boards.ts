import { fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai'
import type { BoardTicket } from '@shared/boards'
import { specsDir } from '../src/main/agent/specs'
import { until, type makeServices } from './helpers'

export type Services = ReturnType<typeof makeServices>['services']

export const DIAGRAM = 'stateDiagram-v2\n  [*] --> Missing\n  Missing --> Written: the agent writes the file'

export const specText = (criteria: string[], opts: { diagram?: boolean; out?: string[] } = {}) =>
  [
    '# Notes',
    '## Problem',
    'There are no notes.',
    '## Acceptance criteria',
    ...criteria.map((c, i) => `- **AC-${i + 1}**: ${c}`),
    ...(opts.diagram === false ? [] : ['## State machine', '```mermaid', DIAGRAM, '```']),
    '## Out of scope',
    ...(opts.out ?? ['Editing notes']).map((o) => `- ${o}`),
    '## Checklist',
    ...criteria.map((_, i) => `- [ ] AC-${i + 1}`)
  ].join('\n')

export const call = (name: string, args: Parameters<typeof fauxToolCall>[1]) => fauxAssistantMessage([fauxToolCall(name, args)], { stopReason: 'toolUse' })

export const specsOf = (services: Services) => {
  const { settings } = services.boards.overview()
  return specsDir(services.ctx.configDir, settings!.repo!)
}

export const writeSpec = (specs: string, slug: string, text = specText(['Given the project, when it is built, then notes.txt exists'])) => [
  call('write', { path: `${specs}/${slug}/spec.md`, content: text }),
  call('finish_stage', { slug, summary: ['One criterion.', 'Assumed: plain text', 'Unverified: nothing'] })
]

export const buildIt = (specs: string, slug: string, content = 'from the agent\n') => [
  call('write', { path: 'notes.txt', content }),
  call('write', { path: `${specs}/${slug}/as-built.md`, content: '# As built\nnotes.txt holds the notes.\n' }),
  call('write', { path: `${specs}/${slug}/proof.md`, content: '# Proof\nAC-1: read notes.txt, it says so.\nNo verification skill: a folder of notes has nothing to run.\n' }),
  call('finish_stage', { summary: ['Added notes.txt.', 'npm test: passed', 'Assumed: nothing', 'Unverified: nothing'] })
]

export const reviewIt = (findings: { axis: string; fix: boolean; title: string; status: string }[] = []) => [call('finish_stage', { summary: ['Checked every criterion.', 'Assumed: nothing', 'Unverified: nothing'], findings, rounds: 1, attention: [] })]

export function useModel(services: Services): void {
  const provider = services.providers.create({ name: 'faux', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:1/v1' })
  services.settings.update({ defaultModel: { providerId: provider.id, modelId: 'faux-1' } })
}

export async function settled(services: Services, title: string): Promise<BoardTicket> {
  const find = () => services.boards.overview().tickets.find((t) => t.title === title)
  await until(() => ['needsYou', 'error', 'paused'].includes(find()?.pipeline?.status ?? ''), { timeout: 20_000 })
  return find()!
}
