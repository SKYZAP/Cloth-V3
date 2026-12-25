import { memoryRoom, plainModelName } from '@shared/local-plan'
import { estimateLemonadeMemory } from '@shared/run-memory'
import type { Hardware, LemonadeConfig, LemonadeModel, LemonadeStatus, SystemUsage } from '@shared/types'

export interface LoadedPart {
  key: string
  name: string
  gb: number
}

export interface MemoryNow {
  totalGB: number
  freeGB: number
  otherGB: number
  onCard: boolean
  loaded: LoadedPart[]
}

export function memoryNow(input: { hardware: Hardware | null; usage: SystemUsage | null; status: LemonadeStatus | null; models: LemonadeModel[]; config: LemonadeConfig | null }): MemoryNow {
  const { hardware, usage, status } = input
  const room = hardware ? memoryRoom(hardware) : null
  const onCard = !!room && room.gpuGB > 0 && !room.shared
  const loaded: LoadedPart[] = [
    ...(usage?.loaded ?? []).filter((l) => !onCard || l.onGpu !== false).map((l) => ({ key: `r:${l.id}`, name: l.name, gb: l.aboutMiB / 1024 })),
    ...(status?.loadedModels ?? [])
      .filter((l) => !onCard || !/npu|cpu/i.test(l.device ?? ''))
      .flatMap((l) => {
        const m = input.models.find((x) => x.id === l.model_name)
        const mib = m ? estimateLemonadeMemory(m, l.recipe_options, input.config?.ctxSize).totalMiB : 0
        return mib ? [{ key: `l:${l.model_name}`, name: plainModelName(l.model_name), gb: mib / 1024 }] : []
      })
  ]
  const totalGB = (onCard ? (hardware?.gpus[0]?.totalMiB ?? 0) : (usage?.ramTotalMiB ?? hardware?.ramMiB ?? 0)) / 1024
  const byModels = Math.min(totalGB, loaded.reduce((n, l) => n + l.gb, 0))
  const usedGB = Math.min(totalGB, onCard ? byModels : Math.max(byModels, (usage?.ramUsedMiB ?? 0) / 1024))
  return { totalGB, freeGB: totalGB - usedGB, otherGB: usedGB - byModels, onCard, loaded }
}

export function makeRoom(needGB: number, now: Pick<MemoryNow, 'freeGB' | 'loaded'>, key: string): LoadedPart[] {
  let free = now.freeGB
  const out: LoadedPart[] = []
  for (const l of now.loaded.filter((x) => x.key !== key).sort((a, b) => b.gb - a.gb)) {
    if (needGB <= free) break
    out.push(l)
    free += l.gb
  }
  return needGB <= free ? out : []
}
