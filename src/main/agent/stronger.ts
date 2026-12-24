import { readFile, stat } from 'node:fs/promises'
import { basename } from 'node:path'
import type { ChatSession, ModelRef, Provider, Settings, StrongerModel, StuckOffer, UiMessage } from '@shared/types'
import { warn } from '@shared/failures'
import { newId } from '../core/context'
import { hostOf, isLocalUrl } from '../providers/catalog'
import type { ProviderService } from '../providers/providers'
import { stuckTitle, type StuckSignal } from './stuck'
import { isLocalModel } from './private-chat'
import { confine } from './workspace'

const MAX_FILES = 4
const MAX_FILE_CHARS = 24_000
const MAX_PROBLEM_CHARS = 4_000
const MAX_MESSAGE_CHARS = 16_000
const MAX_OTHERS = 12
const SECRET_FILE = /(^|\/)(\.env[^/]*|\.netrc|\.npmrc|\.pypirc|id_[a-z0-9]+|[^/]*\.(pem|key|p12|pfx|keystore|jks|kdbx)|[^/]*(secret|credential|password|token)[^/]*)$/i
const THIS_COMPUTER = /^(localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|\[?::1\]?)$/
const PRIVATE_FOLDER = /(^|\/)\.(ssh|aws|gnupg|kube|docker|azure)\//i

const SYSTEM =
  'A smaller model working on someone’s computer is stuck and asked you once. It has the tools and will apply what you say; you can’t run anything or ask back. Say what is wrong, then give the exact fix: the code to change (with file names) or the commands to run. If what you were given isn’t enough to be sure, say what to check first. Be brief.'

const sameRef = (a: ModelRef | null | undefined, b: ModelRef) => !!a && a.providerId === b.providerId && a.modelId === b.modelId
const sizeOf = (id: string) => Math.max(0, ...[...id.toLowerCase().matchAll(/(?:^|[^a-z0-9.])(\d+(?:\.\d+)?)b(?![a-z])/g)].map((m) => Number(m[1])))

export function strongerModels(providers: Provider[], current: ModelRef, settings: Pick<Settings, 'agentTiers' | 'defaultModel' | 'starredModels'>): StrongerModel[] {
  const tier = (id: string) => settings.agentTiers.find((t) => t.id === id)?.model
  const found = providers
    .filter((p) => p.enabled && (p.hasApiKey || p.authType === 'oauth' || p.authType === 'ambient' || isLocalUrl(p.baseUrl)))
    .flatMap((p) => {
      return p.models
        .filter((m) => !m.embedding && !m.image)
        .map((m) => {
          const ref = { providerId: p.id, modelId: m.id }
          const near = isLocalModel(providers, ref)
          const host = hostOf(p.baseUrl) ?? p.name
          return { ref, name: m.name || m.id, provider: p.name, host: isLocalUrl(p.baseUrl) && !near ? `a cloud service, through ${p.name}` : host, local: near && THIS_COMPUTER.test(host), near, price: (m.pricing ?? m.listPrice)?.output ?? 0 }
        })
    })
    .filter((m) => !sameRef(current, m.ref) && (!m.near || sizeOf(m.ref.modelId) > sizeOf(current.modelId)))
  const rank = (m: (typeof found)[number]) =>
    sameRef(tier('heavy'), m.ref) ? 0 : sameRef(tier('careful'), m.ref) ? 1 : sameRef(settings.defaultModel, m.ref) ? 2 : settings.starredModels.includes(`${m.ref.providerId}::${m.ref.modelId}`) ? 3 : m.near ? 5 : 4
  return found
    .sort((a, b) => rank(a) - rank(b) || b.price - a.price || sizeOf(b.ref.modelId) - sizeOf(a.ref.modelId) || a.name.localeCompare(b.name))
    .map(({ price: _price, near: _near, ...m }) => m)
}

export function filesTouched(messages: UiMessage[]): string[] {
  const from = messages.findLastIndex((m) => m.role === 'user')
  const out: string[] = []
  const add = (p: unknown) => {
    if (typeof p !== 'string' || !p.trim()) return
    const path = p.trim().replace(/\\/g, '/').replace(/^\.\//, '')
    const at = out.indexOf(path)
    if (at >= 0) out.splice(at, 1)
    out.unshift(path)
  }
  for (const m of messages.slice(from + 1))
    for (const b of m.blocks) {
      if (b.type !== 'tool') continue
      const args = (b.trace.args ?? {}) as { path?: unknown; paths?: unknown }
      if (['read', 'write', 'edit'].includes(b.trace.name)) {
        if (Array.isArray(args.paths)) args.paths.forEach(add)
        add(args.path)
      }
      for (const c of b.trace.changes ?? []) add(c.path)
    }
  return out
}

async function fileText(root: string, path: string): Promise<string | null> {
  if (SECRET_FILE.test(path) || PRIVATE_FOLDER.test(path)) return null
  try {
    const abs = (await confine(root, path)).replace(/\\/g, '/')
    if (SECRET_FILE.test(abs) || PRIVATE_FOLDER.test(abs)) return null
    const st = await stat(abs)
    if (!st.isFile() || st.size > 1_000_000) return null
    const text = await readFile(abs, 'utf8')
    if (text.includes('\0')) return null
    return text.length > MAX_FILE_CHARS ? `${text.slice(0, MAX_FILE_CHARS)}\n… (cut here)` : text
  } catch (err) {
    warn(`reading ${basename(path)} for a stronger model`, err)
    return null
  }
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}\n… (cut here)` : s)

export interface Question {
  prompt: string
  files: string[]
  withError: boolean
}

export async function buildQuestion(messages: UiMessage[], root: string | null, problem: string): Promise<Question | null> {
  const last = messages.findLast((m) => m.role === 'user' && !m.workflowStage && !m.planApproval && !m.jobReports)
  const said = last?.blocks.map((b) => (b.type === 'text' ? b.text : '')).join('\n').trim()
  if (!said) return null
  const files: { path: string; text: string }[] = []
  for (const path of root ? filesTouched(messages) : []) {
    if (files.length >= MAX_FILES) break
    const text = await fileText(root!, path)
    if (text !== null) files.push({ path, text })
  }
  const trouble = problem.trim()
  const prompt = [
    `The person’s last message:\n${clip(said, MAX_MESSAGE_CHARS)}`,
    ...(trouble ? [`Where the smaller model is stuck (the last result it got):\n${clip(trouble, MAX_PROBLEM_CHARS)}`] : []),
    ...files.map((f) => `File ${f.path}:\n${f.text}`)
  ].join('\n\n---\n\n')
  return { prompt, files: files.map((f) => f.path), withError: !!trouble }
}

export interface StrongerDeps {
  providers(): ProviderService
  settings(): Settings
  session(id: string): ChatSession
  messages(id: string): UiMessage[]
  running(id: string): boolean
  stop(id: string): void
  send(id: string, text: string): Promise<void>
  attributed<T>(id: string, fn: () => T): T
  emit(id: string, offer: StuckOffer | null): void
}

const STOP_WAIT_MS = 15_000

export class StrongerOffers {
  private open = new Map<string, { offer: StuckOffer; prompt: string }>()
  private asking = new Set<string>()
  private turn = new Map<string, number>()
  private muted = new Set<string>()

  constructor(private deps: StrongerDeps) {}

  get(id: string): StuckOffer | null {
    return this.open.get(id)?.offer ?? null
  }

  begin(id: string): void {
    this.muted.delete(id)
    this.close(id)
  }

  dismiss(id: string): void {
    this.muted.add(id)
    this.drop(id)
  }

  close(id: string): void {
    if (!this.asking.has(id)) this.drop(id)
  }

  private drop(id: string): void {
    this.turn.set(id, (this.turn.get(id) ?? 0) + 1)
    if (this.open.delete(id)) this.deps.emit(id, null)
  }

  async consider(id: string, signal: StuckSignal): Promise<StuckOffer | null> {
    if (this.open.has(id) || this.asking.has(id) || this.muted.has(id)) return this.get(id)
    const turn = this.turn.get(id) ?? 0
    const session = this.deps.session(id)
    const current = session.model
    if (!current || session.privateChat) return null
    const providers = this.deps.providers().list()
    const provider = providers.find((p) => p.id === current.providerId)
    if (!provider || !isLocalModel(providers, current)) return null
    const models = strongerModels(providers, current, this.deps.settings())
    if (!models.length) return null
    const question = await buildQuestion(this.deps.messages(id), session.container ? null : session.workspace, signal.problem)
    if (!question || this.open.has(id) || (this.turn.get(id) ?? 0) !== turn) return this.get(id)
    const name = provider.models.find((m) => m.id === current.modelId)?.name || current.modelId
    const sent = `${SYSTEM}\n\n${question.prompt}`
    const offer: StuckOffer = {
      id: newId('stk_'),
      sessionId: id,
      title: stuckTitle(name, signal),
      model: models[0],
      others: models.slice(1, MAX_OTHERS + 1),
      files: question.files,
      withError: question.withError,
      tokens: Math.ceil(sent.length / 4),
      sent
    }
    this.open.set(id, { offer, prompt: question.prompt })
    this.deps.emit(id, offer)
    return offer
  }

  async ask(id: string, offerId: string, ref: ModelRef): Promise<void> {
    const held = this.open.get(id)
    if (!held || held.offer.id !== offerId) throw new Error('This offer is no longer open')
    const model = [held.offer.model, ...held.offer.others].find((m) => sameRef(m.ref, ref))
    if (!model) throw new Error('Pick one of the models in the offer')
    if (this.asking.has(id)) throw new Error('Already asking')
    if (this.deps.session(id).privateChat && !model.local) throw new Error('This is a private chat, so nothing was sent. Turn Private chat off to ask a cloud model.')
    this.asking.add(id)
    try {
      if (this.deps.running(id)) {
        this.deps.stop(id)
        for (const end = Date.now() + STOP_WAIT_MS; this.deps.running(id); await new Promise((r) => setTimeout(r, 50))) if (Date.now() > end) throw new Error('The chat did not stop, so nothing was sent. Stop it and try again.')
      }
      const { text } = await this.deps.attributed(id, () => this.deps.providers().complete(model.ref, { system: SYSTEM, prompt: held.prompt, maxTokens: 6000, thinking: 'medium' }))
      if (!text.trim()) throw new Error(`${model.name} gave no answer`)
      this.drop(id)
      await this.deps.send(id, `Advice from ${model.name}, asked once:\n\n${text.trim()}\n\nUse this advice to finish the task.`)
    } finally {
      this.asking.delete(id)
    }
  }
}
