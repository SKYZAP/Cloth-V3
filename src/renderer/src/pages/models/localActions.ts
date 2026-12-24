import { warned } from '@shared/failures'
import type { LocalChoice } from '@shared/local-plan'
import type { LemonadeConfig, LemonadeLoadInput, LemonadeModel, ModelRef } from '@shared/types'
import { api } from '@/lib/api'
import { attempt, useApp } from '@/lib/store'
import { confirmAction } from '@/components/ui'
import { fileSize, message } from '../run/shared'
import { useLemonade } from './lemonade'
import { useLocal } from './local'
import { HERE } from './words'

export const isLlama = (m: LemonadeModel) => !m.recipe || m.recipe === 'llamacpp'

export function savedContext(m: LemonadeModel, config: LemonadeConfig | null): number {
  const own = m.recipeOptions?.ctx_size
  const wanted = typeof own === 'number' && own > 0 ? own : (config?.ctxSize ?? Math.min(m.contextWindow ?? 32768, 32768))
  return Math.min(wanted, m.maxContextWindow ?? wanted)
}

export function loadInput(m: LemonadeModel, config: LemonadeConfig | null, ctx?: number): LemonadeLoadInput {
  if (!isLlama(m)) return { modelName: m.id }
  const saved = m.recipeOptions ?? {}
  return {
    modelName: m.id,
    ctxSize: ctx ?? savedContext(m, config),
    ...(typeof saved.llamacpp_backend === 'string' && saved.llamacpp_backend ? { llamacppBackend: saved.llamacpp_backend } : {}),
    ...(typeof saved.llamacpp_args === 'string' && saved.llamacpp_args ? { llamacppArgs: saved.llamacpp_args } : {}),
    ...(ctx ? { saveOptions: true } : {})
  }
}

export async function loadLemonade(m: LemonadeModel, ctx?: number): Promise<boolean> {
  const ok = await attempt(async () => {
    if (m.loaded) await api.lemonade.unload(m.id)
    await api.lemonade.load(loadInput(m, useLemonade.getState().config, ctx))
    return true
  })
  await useLemonade.getState().refresh().catch(warned('reading the Lemonade state'))
  return !!ok
}

export async function unloadLemonade(id: string): Promise<void> {
  await attempt(() => api.lemonade.unload(id))
  await useLemonade.getState().refresh().catch(warned('reading the Lemonade state'))
}

export async function chatWith(ref: ModelRef): Promise<void> {
  const chat = await attempt(() => api.chat.create({ model: ref }))
  if (!chat) return
  await useApp.getState().loadProviders().catch(warned('loading the providers'))
  useApp.getState().openChatById(chat.id)
}

async function refreshAll(): Promise<void> {
  await useLemonade.getState().refresh().catch(warned('reading the Lemonade state'))
  await useLocal.getState().load().catch(warned('loading local models'))
  await useApp.getState().loadProviders().catch(warned('loading the providers'))
}

export async function installLemonade(): Promise<boolean> {
  const info = await attempt(() => api.lemonade.installInfo())
  if (!info) return false
  const size = info.bytes ? fileSize(info.bytes) : null
  const yes = await confirmAction(`Lemonade Server ${info.version} runs models on ${HERE}. ${size ? `The download is ${size}.` : 'Its site does not say how big the download is.'}`, {
    title: 'Download Lemonade Server?',
    confirmLabel: size ? `Download ${size}` : 'Download'
  })
  if (!yes) return false
  const ok = await attempt(() => api.lemonade.install().then(() => api.lemonade.start()))
  await refreshAll()
  return !!ok
}

export async function switchLemonade(on: boolean): Promise<void> {
  await attempt(() => (on ? api.lemonade.start() : api.lemonade.stop()))
  await refreshAll()
}

const report = (err: unknown) => {
  if (!/cancel|abort/i.test(message(err))) useApp.getState().toast(message(err), 'error')
}

export const finished = (p: Promise<unknown>): Promise<boolean> =>
  p.then(
    () => true,
    (err: unknown) => {
      report(err)
      return false
    }
  )

export async function downloadChoice(c: LocalChoice): Promise<{ ref: ModelRef; done: Promise<boolean> } | null> {
  if (c.source === 'runner') {
    const done = finished(api.runs.downloadModel(c.id).then((r) => useLocal.getState().replace(r)))
    return c.ref ? { ref: c.ref, done } : null
  }
  if (c.source === 'lemonade') {
    const done = finished(api.lemonade.pull({ modelName: c.id }).then(() => refreshAll()))
    return c.ref ? { ref: c.ref, done } : null
  }
  const f = c.featured
  if (!f) return null
  const name = await attempt(() =>
    api.lemonade.addHubModel({
      repo: f.repo,
      quant: f.quant,
      file: f.modelFile,
      projector: f.mmprojFile,
      name: f.name,
      reasoning: true,
      recipeOptions: { ctx_size: f.contextSize, ...(f.llamacppArgs ? { llamacpp_args: f.llamacppArgs } : {}) }
    })
  )
  if (!name) return null
  const id = name.replace(/^user\./, '')
  return { ref: { providerId: 'run-lemonade', modelId: id }, done: pullEnd(id) }
}

function pullEnd(id: string): Promise<boolean> {
  return new Promise((resolve) => {
    const stop = useLemonade.subscribe((s, was) => {
      const p = s.pulls[id]
      if (p?.state === 'error') {
        stop()
        resolve(false)
      } else if (was.pulls[id] && !p) {
        stop()
        void refreshAll().then(() => resolve(useLemonade.getState().models.some((m) => m.id === id && m.downloaded)))
      }
    })
  })
}
