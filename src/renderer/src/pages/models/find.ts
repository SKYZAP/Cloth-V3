import type { HubModel, LemonadeModel } from '@shared/types'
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

export const fitting = (plan: LocalPlan, catalog: LemonadeModel[]): Found[] => plan.choices.filter((c) => !c.installed).map((c) => fromChoice(c, catalog))

const matches = (words: string[], text: string) => words.every((w) => text.includes(w))

export type Source = 'all' | FoundOn

export interface Here {
  key: string
  name: string
  tags: Tag[]
  on: FoundOn[]
  onDisk: boolean
  downloading: boolean
}

export type Hit = Pick<Here, 'key' | 'name' | 'tags' | 'on'> & { found?: Found }

export const foundKey = (f: Found): string | null =>
  f.choice?.source === 'runner' ? `r:${f.choice.id}` : f.choice?.ref ? `l:${f.choice.ref.modelId}` : f.catalog ? `l:${f.catalog.id}` : null

export const rowMatches = (r: Pick<Here, 'name' | 'tags'>, words: string): boolean =>
  matches(words.toLowerCase().split(/\s+/).filter(Boolean), `${r.name} ${r.name.replace(/[-_.]+/g, ' ')} ${r.tags.map((t) => TAG_LABEL[t]).join(' ')}`.toLowerCase())

export function searchHits(input: { here: Here[]; offers: Found[]; words: string; source: Source; started: Record<string, FoundOn[]> }): Hit[] {
  const { words, source, started } = input
  const here = input.here
    .filter((r) => (words ? (r.onDisk || r.downloading || !!started[r.key]) && rowMatches(r, words) : r.downloading || !!started[r.key]))
    .map((r): Hit => ({ key: r.key, name: r.name, tags: r.tags, on: started[r.key] ?? r.on }))
  const shown = new Set(here.map((h) => h.key))
  const rest = input.offers.filter((f) => !shown.has(foundKey(f) ?? '')).map((f): Hit => ({ key: f.key, name: f.name, tags: f.tags, on: f.on, found: f }))
  return [...here, ...rest].filter((h) => source === 'all' || h.on.includes(source))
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
  return [...both, ...interleave(out.filter((f) => f.on.length === 1), rest)]
}

function interleave<T>(a: T[], b: T[]): T[] {
  const out: T[] = []
  for (let i = 0; i < Math.max(a.length, b.length); i++) out.push(...a.slice(i, i + 1), ...b.slice(i, i + 1))
  return out
}
