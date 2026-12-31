import type { HubFileGroup, HubFiles, HubModel, LemonadeModel } from '@shared/types'
import { isPrismTernaryRef, lemonadeRole } from '@shared/lemonade'
import { lemonadeNeedGB, placeFor, plainModelName, type LocalChoice, type LocalPlan, type MemoryRoom, type Place } from '@shared/local-plan'
import { TAG_LABEL, choiceTags, hubTags, joinTags, lemonadeTags, type Tag } from './tags'

export type FoundOn = 'Lemonade' | 'Hugging Face'

export interface Found {
  key: string
  name: string
  tags: Tag[]
  on: FoundOn[]
  maker: string | null
  sizeGB: number | null
  place: Place | null
  choice?: LocalChoice
  catalog?: LemonadeModel
  hub?: HubModel
  same?: Found[]
}

const QUANT = /(?<=^|[-_. :/\\])(?:UD[-_ ])?(?:P?TQ\d[-_ ]\d|PQ\d[-_ ]\d|I?Q\d(?:[-_ ]K)?(?:[-_ ](?:XXS|XS|XL|S|M|L|\d)(?![a-z0-9]))?|BF16|F16|F32|MXFP4(?:[-_ ]MOE)?)(?=$|[-_. /\\])/gi

export function quantIn(text: string | null | undefined): string | null {
  const last = text?.match(QUANT)?.pop()
  return last ? last.toUpperCase().replace(/[-_ ]+/g, '_').replace(/^UD_/, 'UD-') : null
}

const sameQuant = (a: string, b: string) => a.toUpperCase().replace(/[-_ ]+/g, '_') === b.toUpperCase().replace(/[-_ ]+/g, '_')

export const familyName = (name: string): string => {
  const bare = plainModelName(name).replace(QUANT, ' ').replace(/([-_. ])[-_. ]+/g, '$1').replace(/[-_. ]+$/, '').replace(/[-_ ]i1$/i, '')
  return bare.replace(/^([a-z][a-z0-9]*)[-_ ](?=\1)/i, '') || name
}

export const modelKey = (name: string): string => familyName(name).toLowerCase().replace(/[-_. ]gguf\b/g, '').replace(/[^a-z0-9.]+/g, '')

export function groupFound(list: Found[]): Found[] {
  const groups = new Map<string, Found[]>()
  for (const f of list) groups.set(modelKey(f.name), [...(groups.get(modelKey(f.name)) ?? []), f])
  return [...groups.values()].map((all) => {
    const lead = all.find((f) => f.choice) ?? all.find((f) => f.catalog) ?? all[0]
    const rest = all.filter((f) => f !== lead)
    return {
      ...lead,
      name: familyName(lead.name),
      tags: joinTags(...all.map((f) => f.tags)),
      on: (['Lemonade', 'Hugging Face'] as const).filter((s) => all.some((f) => f.on.includes(s))),
      place: lead.place === 'too-big' && rest.some((f) => f.place !== 'too-big') ? null : lead.place,
      sizeGB: lead.place === 'too-big' && rest.some((f) => f.place !== 'too-big') ? null : lead.sizeGB,
      ...(rest.length ? { same: rest } : {})
    }
  })
}

const MOST_REPOS = 4

export function reposOf(found: Found): HubModel[] {
  const all = [found, ...(found.same ?? [])]
  const out = new Map<string, HubModel>()
  for (const f of all) {
    const id = f.hub?.id ?? f.choice?.featured?.repo ?? (!f.catalog?.recipe || f.catalog.recipe === 'llamacpp' ? f.catalog?.checkpoint?.split(':')[0] : undefined)
    if (!id || !/^[^/\\:]+\/[^/\\:]+$/.test(id) || out.has(id.toLowerCase())) continue
    out.set(id.toLowerCase(), f.hub ?? { id, author: id.split('/')[0], name: familyName(f.name), downloads: 0, likes: 0, gated: false, params: null, architecture: null, contextLength: null, reasoning: f.tags.includes('thinking') ? 'toggle' : null })
  }
  return [...out.values()].slice(0, MOST_REPOS)
}

export interface Version {
  id: string
  name: string
  maker: string | null
  sizeGB: number | null
  tooBig: boolean
  slow: boolean
  best: boolean
  installed: string | null
  from?: Found
  hub?: HubModel
  group?: HubFileGroup
  projector?: { path: string; size: number }
}

const GB = 1024 ** 3

export function versionsOf(found: Found, repos: { hub: HubModel; files: HubFiles }[], here: Here[] = []): Version[] {
  const out: Version[] = []
  const add = (v: Omit<Version, 'best' | 'installed'>) => {
    if (out.some((x) => sameQuant(x.name, v.name))) return
    const mine = here.find((h) => (v.from && foundKey(v.from) === h.key) || (h.quant && sameQuant(h.quant, v.name)))
    out.push({ ...v, best: false, installed: mine?.key ?? null })
  }
  for (const f of [found, ...(found.same ?? [])]) {
    if (!f.choice && !f.catalog) continue
    add({ id: f.key, name: f.choice?.featured?.quant ?? quantIn(f.catalog?.checkpoint) ?? 'Standard', maker: f.maker, sizeGB: f.sizeGB, tooBig: f.place === 'too-big', slow: f.place === 'ram', from: f })
  }
  for (const { hub, files } of repos) {
    const projector = [...files.projectors].sort((a, b) => a.size - b.size)[0]
    for (const g of files.groups) add({ id: `${hub.id}:${g.quant}`, name: g.quant, maker: hub.author, sizeGB: g.size / GB, tooBig: g.fit === 'too-big', slow: g.fit === 'ram', hub, group: g, ...(projector ? { projector } : {}) })
  }
  const best = out.find((v) => v.from && !v.tooBig) ?? out.find((v) => v.group?.recommended && !v.tooBig)
  if (best) best.best = true
  return out.sort((a, b) => (a.sizeGB ?? 0) - (b.sizeGB ?? 0))
}

const plain = (name: string) => plainModelName(name).toLowerCase().replace(/[^a-z0-9.]+/g, '')
const repoOf = (checkpoint: string | undefined) => checkpoint?.split(':')[0].toLowerCase()

const LEAST_GB_PER_BILLION = 0.3

function hubPlace(m: HubModel, room: MemoryRoom | null): Place | null {
  if (!room || !m.params || isPrismTernaryRef(m.id)) return null
  const least = (m.params / 1e9) * LEAST_GB_PER_BILLION
  return placeFor(least, room) === 'too-big' ? 'too-big' : null
}

function fromCatalog(m: LemonadeModel, room: MemoryRoom | null): Found {
  const need = m.sizeGB ? (lemonadeRole(m) === 'chat' ? lemonadeNeedGB(m) : m.sizeGB) : null
  return {
    key: `f:${m.id}`,
    name: plainModelName(m.id),
    tags: lemonadeTags(m),
    on: ['Lemonade'],
    maker: m.checkpoint?.includes('/') ? m.checkpoint.split('/')[0] : null,
    sizeGB: m.sizeGB ?? null,
    place: need && room ? placeFor(need, room) : null,
    catalog: m
  }
}

export function fromChoice(c: LocalChoice, catalog: LemonadeModel[]): Found {
  const m = c.source === 'lemonade' ? catalog.find((x) => x.id === c.id) : undefined
  return {
    key: `c:${c.key}`,
    name: c.name,
    tags: m ? lemonadeTags(m) : choiceTags(c),
    on: [c.source === 'lemonade' ? 'Lemonade' : 'Hugging Face'],
    maker: (m?.checkpoint ?? c.featured?.repo)?.split('/')[0] ?? null,
    sizeGB: c.downloadGB,
    place: c.place,
    choice: c,
    ...(m ? { catalog: m } : {})
  }
}

export const fitting = (plan: LocalPlan, catalog: LemonadeModel[]): Found[] => groupFound(plan.choices.filter((c) => !c.installed).map((c) => fromChoice(c, catalog)))

const matches = (words: string[], text: string) => words.every((w) => text.includes(w))

export type Source = 'all' | FoundOn

export interface Here {
  key: string
  name: string
  tags: Tag[]
  on: FoundOn[]
  onDisk: boolean
  downloading: boolean
  quant?: string | null
}

export type Hit = Pick<Here, 'key' | 'name' | 'tags' | 'on'> & { here: Here[]; found?: Found }

export const foundKey = (f: Found): string | null =>
  f.choice?.source === 'runner' ? `r:${f.choice.id}` : f.choice?.ref ? `l:${f.choice.ref.modelId}` : f.catalog ? `l:${f.catalog.id}` : null

export const rowMatches = (r: Pick<Here, 'name' | 'tags'>, words: string): boolean =>
  matches(words.toLowerCase().split(/\s+/).filter(Boolean), `${r.name} ${r.name.replace(/[-_.]+/g, ' ')} ${r.tags.map((t) => TAG_LABEL[t]).join(' ')}`.toLowerCase())

export function searchHits(input: { here: Here[]; offers: Found[]; words: string; source: Source; started: Record<string, FoundOn[]> }): Hit[] {
  const { words, source, started } = input
  const mine = input.here.filter((r) => r.onDisk || r.downloading || !!started[r.key]).map((r) => ({ ...r, on: started[r.key] ?? r.on }))
  const groups = new Map<string, Hit>()
  const put = (key: string, here: Here[], found?: Found) => {
    const was = groups.get(key)
    const all = [...(was?.here ?? []), ...here.filter((h) => !was?.here.some((x) => x.key === h.key))]
    const on = [...all.flatMap((h) => h.on), ...(found?.on ?? [])]
    groups.set(key, {
      key: `m:${key}`,
      name: found?.name ?? was?.name ?? familyName(here[0].name),
      tags: joinTags(...all.map((h) => h.tags), found?.tags ?? []),
      on: (['Lemonade', 'Hugging Face'] as const).filter((s) => on.includes(s)),
      here: all,
      ...(found ? { found } : {})
    })
  }
  for (const r of mine) if (words ? rowMatches(r, words) : r.downloading || !!started[r.key]) put(modelKey(r.name), [r])
  for (const f of input.offers) {
    const keys = [f, ...(f.same ?? [])].map(foundKey)
    put(modelKey(f.name), mine.filter((r) => modelKey(r.name) === modelKey(f.name) || keys.includes(r.key)), f)
  }
  return [...groups.values()].filter((h) => source === 'all' || h.on.includes(source))
}

export function searchCatalog(query: string, catalog: LemonadeModel[]): LemonadeModel[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const text = (m: LemonadeModel) => `${m.id} ${m.id.replace(/[-_.]+/g, ' ')} ${m.checkpoint ?? ''} ${m.labels.join(' ')}`.toLowerCase()
  return catalog.filter((m) => !m.downloaded && !m.loaded && matches(words, text(m))).sort((a, b) => Number(!!b.suggested) - Number(!!a.suggested) || a.id.localeCompare(b.id, undefined, { numeric: true }))
}

export function joinFound(input: { query: string; catalog: LemonadeModel[]; hub: HubModel[]; plan: LocalPlan | null }): Found[] {
  const room = input.plan?.room ?? null
  const words = input.query.toLowerCase().split(/\s+/).filter(Boolean)
  const offers = (input.plan ? [...input.plan.choices, ...input.plan.big] : []).filter((c) => !c.installed && c.source !== 'lemonade' && matches(words, c.name.toLowerCase())).map((c) => fromChoice(c, []))
  const out = [...offers, ...searchCatalog(input.query, input.catalog).map((m) => fromCatalog(m, room))]
  const taken = new Set<string>()
  const attach = (f: Found, m: HubModel) => {
    taken.add(m.id)
    f.hub = m
    f.tags = joinTags(f.tags, hubTags(m))
    f.maker = m.author
    if (!f.on.includes('Hugging Face')) f.on = [...f.on, 'Hugging Face']
  }
  for (const f of out) {
    const repo = repoOf(f.catalog?.checkpoint) ?? f.choice?.featured?.repo.toLowerCase()
    const exact = repo && input.hub.find((m) => m.id.toLowerCase() === repo && !taken.has(m.id))
    if (exact) attach(f, exact)
  }
  for (const f of out) {
    if (f.hub || f.choice) continue
    const same = input.hub.find((m) => !taken.has(m.id) && plain(m.name) === plain(f.name))
    if (same) attach(f, same)
  }
  const rest = input.hub
    .filter((m) => !taken.has(m.id))
    .map((m): Found => ({ key: `h:${m.id}`, name: plainModelName(m.name), tags: hubTags(m), on: ['Hugging Face'], maker: m.author, sizeGB: null, place: hubPlace(m, room), hub: m }))
  const both = out.filter((f) => f.on.length > 1)
  return groupFound([...both, ...interleave(out.filter((f) => f.on.length === 1), rest)])
}

function interleave<T>(a: T[], b: T[]): T[] {
  const out: T[] = []
  for (let i = 0; i < Math.max(a.length, b.length); i++) out.push(...a.slice(i, i + 1), ...b.slice(i, i + 1))
  return out
}
