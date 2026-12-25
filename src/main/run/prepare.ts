import { warned } from '@shared/failures'
import type { ModelRef } from '@shared/types'
import { PLAN_CONTEXT } from '@shared/local-plan'
import { LEMONADE_PROVIDER_ID, type LemonadeService } from './lemonade'
import type { RunService } from './run'

const POLL_MS = 500

export async function prepareLocalModel(s: { runs: RunService; lemonade: LemonadeService }, ref: ModelRef, signal?: AbortSignal): Promise<void> {
  if (ref.providerId === LEMONADE_PROVIDER_ID) {
    await s.lemonade.ensureRunning()
    const model = (await s.lemonade.models(false)).find((m) => m.id === ref.modelId)
    if (!model) throw new Error(`${ref.modelId} is not on this computer. Download it first.`)
    if (model.loaded) return
    const own = model.recipeOptions?.ctx_size
    await s.lemonade.load({ modelName: model.id, ctxSize: typeof own === 'number' && own > 0 ? own : Math.min(PLAN_CONTEXT, model.maxContextWindow ?? PLAN_CONTEXT) })
    await s.lemonade.syncProvider()
    return
  }
  const runner = s.runs.list().find((r) => `run-${r.id}` === ref.providerId)
  if (!runner) return
  if (!runner.useInChats) throw new Error(`Turn on “Use in chats” for ${runner.name} first`)
  await s.runs.ensureRunning(runner.id, { exclusiveVram: true })
  for (;;) {
    signal?.throwIfAborted()
    const st = s.runs.statusOf(runner.id)
    if (st.state === 'running') return
    if (st.state !== 'starting') throw new Error(st.error ?? `${runner.name} did not start`)
    await new Promise((r) => setTimeout(r, POLL_MS))
  }
}

async function loadStartModel(s: { runs: RunService; lemonade: LemonadeService }, ref: ModelRef): Promise<void> {
  if (ref.providerId === LEMONADE_PROVIDER_ID) return prepareLocalModel(s, ref)
  const runner = s.runs.list().find((r) => `run-${r.id}` === ref.providerId)
  if (runner) await s.runs.ensureRunning(runner.id)
}

export async function loadStartModels(s: { runs: RunService; lemonade: LemonadeService }, keys: string[]): Promise<void> {
  for (const key of keys) {
    const cut = key.indexOf('::')
    if (cut < 1) continue
    await loadStartModel(s, { providerId: key.slice(0, cut), modelId: key.slice(cut + 2) }).catch(warned(`loading ${key.slice(cut + 2)} at start`))
  }
}
