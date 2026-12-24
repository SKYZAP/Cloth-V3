import type { EngineBackend, EngineBuild, EngineFlavour, EnginesState } from '@shared/types'
import { active, progressKey, type Progress } from './shared'

export const FLAVOUR: Record<EngineFlavour, { name: string; about: string }> = {
  prism: { name: 'PrismML', about: 'Also runs 1-bit models like Bonsai' },
  official: { name: 'Official', about: 'Newest model support' }
}

export const BACKEND: Record<EngineBackend, string> = {
  vulkan: 'Vulkan',
  rocm: 'ROCm',
  cuda: 'CUDA',
  cpu: 'CPU',
  metal: 'Metal'
}

export const PLATFORM_BACKENDS: EngineBackend[] = window.cloth.platform === 'darwin' ? ['metal'] : ['vulkan', 'rocm', 'cuda', 'cpu']

export const buildNumber = (tag: string) => Number(/b(\d+)/.exec(tag)?.[1] ?? 0)
export const tagLabel = (tag: string) => (tag === 'local' ? 'your own build' : tag)
export const shortTag = (tag: string) => tag.replace(/^prism-/, '').replace(/-[0-9a-f]{7}$/, '')

function installedOf(engines: EnginesState, flavour: EngineFlavour, backend: EngineBackend): EngineBuild | null {
  return engines.installed.filter((b) => b.flavour === flavour && b.backend === backend).sort((a, b) => buildNumber(b.tag) - buildNumber(a.tag))[0] ?? null
}

export function engineStatus(engines: EnginesState | null) {
  const cur = engines?.current ?? null
  const build = engines && cur ? installedOf(engines, cur.flavour, cur.backend) : null
  const latest = cur ? engines?.latest?.[cur.flavour] : undefined
  const update = build && build.tag !== 'local' && latest && latest.sizes[build.backend] !== undefined && buildNumber(latest.tag) > buildNumber(build.tag) ? latest : null
  return { cur, build, update }
}

export const engineProgress = (progress: Record<string, Progress>, flavour: EngineFlavour) => active(progress[progressKey('engine', `engine-${flavour}`)])
