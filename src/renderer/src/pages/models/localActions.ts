import { warned } from '@shared/failures'
import type { LocalChoice } from '@shared/local-plan'
import { buildLemonadeLlamaArgs, isPrismTernaryRef, parseLemonadeLlamaArgs } from '@shared/lemonade'
import type { KvQuant } from '@shared/run-memory'
import type { HubFileGroup, HubModel, LemonadeConfig, LemonadeLoadInput, LemonadeModel, ModelRef, Runner } from '@shared/types'
import { api } from '@/lib/api'
import { attempt, useApp } from '@/lib/store'
import { confirmAction } from '@/components/ui'
import { fileSize, message } from '../run/shared'
import { useLemonade } from './lemonade'
import { useLocal } from './local'
import { refOf, type LocalRow } from './localRows'
import { makeRoom, type LoadedPart, type MemoryNow } from './room'
import { starKeyOf } from './rows'
import { HERE, gb } from './words'

export const isLlama = (m: LemonadeModel) => !m.recipe || m.recipe === 'llamacpp'

export function savedContext(m: LemonadeModel, config: LemonadeConfig | null): number {
  const own = m.recipeOptions?.ctx_size
  const wanted = typeof own === 'number' && own > 0 ? own : (config?.ctxSize ?? Math.min(m.contextWindow ?? 32768, 32768))
  return Math.min(wanted, m.maxContextWindow ?? wanted)
}

export interface Tune {
  backend: string
  kvQuant: KvQuant
  temp: string
  extra: string
  width: string
  height: string
  steps: string
}

const text = (v: unknown) => (typeof v === 'number' || typeof v === 'string' ? String(v) : '')

export function savedTune(opts: Record<string, unknown>): Tune {
  const args = parseLemonadeLlamaArgs(text(opts.llamacpp_args))
  return { backend: text(opts.llamacpp_backend), kvQuant: args.kvQuant, temp: text(args.temp), extra: args.extra, width: text(opts.width), height: text(opts.height), steps: text(opts.steps) }
}

const numberOr = (s: string): number | undefined => {
  const clean = s.replace(/[,\s]/g, '')
  return clean && Number.isFinite(Number(clean)) ? Number(clean) : undefined
}

export function loadInput(m: LemonadeModel, config: LemonadeConfig | null, ctx?: number, tune?: Tune): LemonadeLoadInput {
  const saved = m.recipeOptions ?? {}
  if (m.recipe === 'sd-cpp' && tune) {
    const kept = { cfgScale: numberOr(text(saved.cfg_scale)), flowShift: numberOr(text(saved.flow_shift)), samplingMethod: text(saved.sampling_method) || undefined, sdcppArgs: text(saved.sdcpp_args) || undefined }
    return { modelName: m.id, ...kept, width: numberOr(tune.width), height: numberOr(tune.height), steps: numberOr(tune.steps), saveOptions: true }
  }
  if (!isLlama(m)) return { modelName: m.id }
  const backend = tune ? tune.backend : text(saved.llamacpp_backend)
  const args = tune ? buildLemonadeLlamaArgs({ ...parseLemonadeLlamaArgs(text(saved.llamacpp_args)), kvQuant: tune.kvQuant, temp: numberOr(tune.temp), extra: tune.extra }) : text(saved.llamacpp_args)
  return {
    modelName: m.id,
    ctxSize: ctx ?? savedContext(m, config),
    ...(backend ? { llamacppBackend: backend } : {}),
    ...(args ? { llamacppArgs: args } : {}),
    ...(ctx || tune ? { saveOptions: true } : {})
  }
}

export async function loadLemonade(m: LemonadeModel, ctx?: number, tune?: Tune): Promise<boolean> {
  const ok = await attempt(async () => {
    if (m.loaded) await api.lemonade.unload(m.id)
    await api.lemonade.load(loadInput(m, useLemonade.getState().config, ctx, tune))
    return true
  })
  await useLemonade.getState().refresh().catch(warned('reading the Lemonade state'))
  return !!ok
}

export async function unloadParts(parts: LoadedPart[]): Promise<void> {
  for (const p of parts) await attempt<unknown>(() => (p.key.startsWith('r:') ? api.runs.stop(p.key.slice(2)) : api.lemonade.unload(p.key.slice(2))))
}

export async function setLoaded(row: LocalRow, on: boolean, now: MemoryNow | null): Promise<void> {
  if (!on) return void (row.kind === 'lemonade' ? await unloadLemonade(row.model.id) : await attempt(() => api.runs.stop(row.runner.id)))
  const first = now && row.gbUsed ? makeRoom(row.gbUsed, now, row.key) : []
  await unloadParts(first)
  if (first.length) useApp.getState().toast(`Unloaded ${first.map((l) => l.name).join(' and ')} to make room.`, 'ok')
  if (row.kind === 'lemonade') await loadLemonade(row.model)
  else await attempt(() => api.runs.start(row.runner.id))
}

export async function deleteLocal(row: LocalRow): Promise<boolean> {
  const yes = await confirmAction(row.kind === 'lemonade' ? `Its ${row.model.sizeGB ? `${gb(row.model.sizeGB)} of ` : ''}files are deleted from ${HERE}. You can download it again from Local.` : 'Its settings and log are removed. The model file stays on disk.', {
    title: `Delete ${row.name}?`,
    confirmLabel: 'Delete',
    danger: true
  })
  if (!yes) return false
  const ok = await attempt(() => (row.kind === 'lemonade' ? api.lemonade.deleteModel(row.model.id) : api.runs.remove(row.runner.id)).then(() => true))
  if (!ok) return false
  const key = starKeyOf(refOf(row))
  const { settings, updateSettings } = useApp.getState()
  if (settings?.startModels.includes(key)) await updateSettings({ startModels: settings.startModels.filter((k) => k !== key) })
  if (row.kind === 'runner') useLocal.getState().removed(row.runner.id)
  await useLemonade.getState().refresh().catch(warned('reading the Lemonade state'))
  return true
}

export function cancelDownload(row: LocalRow): void {
  void attempt(() => (row.kind === 'runner' ? api.runs.cancelDownload(row.runner.id) : api.lemonade.cancelPull(row.model.id)))
}

export function startDownload(row: LocalRow): void {
  if (row.kind === 'runner') void finished(api.runs.downloadModel(row.runner.id).then((r) => useLocal.getState().replace(r)))
  else void downloadCatalog(row.model.id)
}

export function downloadCatalog(id: string): Promise<boolean> {
  return finished(api.lemonade.pull({ modelName: id }).then(() => refreshAll()))
}

export async function downloadHub(model: HubModel, group: HubFileGroup, projector: string | null): Promise<{ runner: Runner } | { name: string } | null> {
  if (model.image) {
    const name = await attempt(() => api.lemonade.addImageModel({ repo: model.id, file: group.files[0].path }))
    return name ? { name } : null
  }
  if (isPrismTernaryRef(model.id) || isPrismTernaryRef(group.quant)) {
    const runner = await attempt(() => api.runs.addHubModel({ repo: model.id, quant: group.quant, projector, name: model.name, params: model.params }))
    return runner ? { runner } : null
  }
  const name = await attempt(() =>
    api.lemonade.addHubModel({
      repo: model.id,
      quant: group.quant,
      file: group.files[0].path,
      projector,
      name: model.name,
      reasoning: !!model.reasoning,
      embedding: /embed|bge-|e5-|nomic-embed/i.test(model.id),
      reranking: /rerank/i.test(model.id)
    })
  )
  return name ? { name } : null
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
