import type { FeaturedLocalModel, LemonadeModel, Runner, RunnerStatus, SystemUsage } from '@shared/types'
import { lemonadeRole } from '@shared/lemonade'
import { featuredNeedGB, lemonadeNeedGB, plainModelName } from '@shared/local-plan'
import { active, live, progressKey, stopped, type Progress } from '../run/shared'
import { gb } from './words'

export type LocalRow = {
  key: string
  name: string
  use: 'chat' | 'image' | 'other'
  what: string
  gbUsed: number | null
  loaded: boolean
  starting: boolean
  onDisk: boolean
  dl: Progress | null
  error: string | null
} & ({ kind: 'runner'; runner: Runner; status: RunnerStatus } | { kind: 'lemonade'; model: LemonadeModel })

const OTHER_WHAT = { embedding: 'finds related text for Knowledge', reranking: 'sorts Knowledge results', other: 'not used by Cloth' }

export function localRows(input: {
  runners: Runner[]
  statuses: Record<string, RunnerStatus>
  progress: Record<string, Progress>
  models: LemonadeModel[]
  pulls: Record<string, Progress>
  usage: SystemUsage | null
  featured: FeaturedLocalModel[]
}): LocalRow[] {
  const out: LocalRow[] = []
  for (const runner of input.runners) {
    const status = input.statuses[runner.id] ?? stopped(runner.id)
    const progress = input.progress[progressKey('model', runner.id)]
    const mode = runner.mode ?? 'chat'
    const f = input.featured.find((x) => x.id === runner.builtin)
    const measured = input.usage?.loaded.find((l) => l.id === runner.id)
    out.push({
      key: `r:${runner.id}`,
      kind: 'runner',
      name: runner.name,
      use: mode === 'chat' ? 'chat' : 'other',
      what: mode === 'chat' ? ['chat', f && 'tools', runner.mmprojPath && 'reads images'].filter(Boolean).join(', ') : OTHER_WHAT[mode === 'embedding' ? 'embedding' : 'reranking'],
      gbUsed: measured?.aboutMiB ? measured.aboutMiB / 1024 : f ? featuredNeedGB(f, runner.contextSize) : null,
      loaded: status.state === 'running',
      starting: status.state === 'starting',
      onDisk: !!runner.modelPath,
      dl: active(progress),
      error: status.state === 'error' ? (status.error ?? 'It stopped with an error') : progress?.state === 'error' ? (progress.error ?? 'The download stopped') : null,
      runner,
      status
    })
  }
  for (const model of input.models) {
    const pull = input.pulls[model.id]
    const dl = active(pull)
    if (!model.downloaded && !model.loaded && !dl && pull?.state !== 'error') continue
    const role = lemonadeRole(model)
    const labels = model.labels.map((l) => l.toLowerCase())
    out.push({
      key: `l:${model.id}`,
      kind: 'lemonade',
      name: plainModelName(model.id),
      use: role === 'chat' || role === 'image' ? role : 'other',
      what:
        role === 'chat'
          ? ['chat', labels.includes('tool-calling') && 'tools', (labels.includes('vision') || model.mmproj) && 'reads images'].filter(Boolean).join(', ')
          : role === 'image'
            ? 'makes images'
            : OTHER_WHAT[role],
      gbUsed: !model.sizeGB ? null : role === 'chat' ? lemonadeNeedGB(model) : model.sizeGB,
      loaded: model.loaded,
      starting: false,
      onDisk: model.downloaded || model.loaded,
      dl,
      error: pull?.state === 'error' ? (pull.error ?? 'The download stopped') : null,
      model
    })
  }
  return out
}

const rank = (r: LocalRow) => (r.loaded || r.starting ? 0 : r.dl ? 1 : r.onDisk ? 2 : 3)
const byUse = (r: LocalRow) => (r.use === 'chat' ? 0 : 1)

export function groupRows(rows: LocalRow[]): { ready: LocalRow[]; other: LocalRow[] } {
  const shown = rows.filter((r) => r.onDisk || r.dl || r.error || (r.kind === 'runner' && !r.runner.builtin))
  const order = (a: LocalRow, b: LocalRow) => byUse(a) - byUse(b) || rank(a) - rank(b) || a.name.localeCompare(b.name, undefined, { numeric: true })
  return { ready: shown.filter((r) => r.use !== 'other').sort(order), other: shown.filter((r) => r.use === 'other').sort(order) }
}

export const rowLine = (r: LocalRow) => [r.gbUsed ? gb(r.gbUsed) : null, r.what].filter(Boolean).join(', ')

export function rowState(r: LocalRow): string {
  if (r.dl) return r.dl.total ? `Downloading, ${Math.floor((r.dl.received / r.dl.total) * 100)}%` : 'Downloading'
  if (r.starting) return 'Loading'
  if (r.loaded) return 'In use'
  if (r.error) return 'Error'
  return r.onDisk ? 'On disk' : 'No model file'
}

export const isLive = (r: LocalRow) => (r.kind === 'runner' ? live(r.status) : r.loaded)
