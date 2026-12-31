import { api } from '@/lib/api'
import { warned } from '@shared/failures'
import { OLD_SPECS_PATH, SPECS_PATH, decisionsOf, specOutline } from '@shared/spec-doc'
import { parseTicket, type Ticket } from '@shared/tickets'
import { decisionOf, humanName, readTerms, splitTitle, type Term } from './planItems'

export interface DocFile {
  path: string
  text: string
}
export interface SpecDocs {
  glossary: DocFile | null
  adrs: DocFile[]
  mockup: DocFile | null
  spec: DocFile | null
  built: DocFile | null
  tickets: Ticket[]
  folder: string | null
}
export const NO_DOCS: SpecDocs = { folder: null, glossary: null, adrs: [], mockup: null, spec: null, built: null, tickets: [] }

const LONGER = '\n\n*(The file is longer: open it in Files to read the rest.)*'

const lister = (sessionId: string) => (dir: string) => api.panel.list(sessionId, dir).catch(warned('listing files', []))

const reader = (sessionId: string) => async (path: string): Promise<DocFile> => {
  const f = await api.panel.read(sessionId, path).catch(warned('reading a file', null))
  return { path, text: f?.kind === 'text' ? (f.text ?? '') + (f.truncated ? LONGER : '') : '' }
}

const markdown = (e: { dir: boolean; name: string }) => !e.dir && /\.md$/i.test(e.name)

export async function loadSpecDocs(sessionId: string, slug: string | null): Promise<SpecDocs> {
  const read = reader(sessionId)
  const root = await lister(sessionId)('')
  const docs = root.some((e) => e.dir && e.name === 'docs') ? await lister(sessionId)('docs') : []
  const under = (dir: string) => (docs.some((e) => e.dir && e.path === dir) ? lister(sessionId)(dir) : [])
  const adrs = (await under('docs/adr')).filter(markdown)
  const folder = async (base: string, entries: ReturnType<typeof under> | ReturnType<ReturnType<typeof lister>>) => ((await entries).some((e) => e.dir && e.name === slug) ? `${base}/${slug}` : null)
  const home = slug ? ((await folder(SPECS_PATH, lister(sessionId)(SPECS_PATH))) ?? (await folder(OLD_SPECS_PATH, under(OLD_SPECS_PATH)))) : null
  const feature = home ? await lister(sessionId)(home) : []
  const tickets = feature.some((e) => e.dir && e.name === 'tickets') ? (await lister(sessionId)(`${home}/tickets`)).filter(markdown) : []
  const one = (entries: { name: string; path: string }[], name: string) => {
    const hit = entries.find((e) => e.name === name)
    return hit ? read(hit.path) : null
  }
  const [glossary, records, mockup, spec, built, work] = await Promise.all([
    one(root, 'GLOSSARY.md'),
    Promise.all(adrs.map((e) => read(e.path))),
    one(feature, 'mockup.html'),
    one(feature, 'spec.md'),
    one(feature, 'as-built.md'),
    Promise.all(tickets.map(async (e) => parseTicket(e.path, (await read(e.path)).text)))
  ])
  return { glossary, adrs: records, mockup, spec, built, tickets: work, folder: home }
}

export type DocIcon = 'spec' | 'mockup' | 'decisions' | 'glossary' | 'built' | 'design'
export interface PlanPage {
  id: string
  label: string
  icon: DocIcon
  count?: number
  text?: string
  terms?: Term[]
  folds?: { title: string; body: string }[]
  mockup?: DocFile
}

export interface BuildView {
  title: string | null
  built: boolean
  tickets: Ticket[]
  pages: PlanPage[]
  folder: string | null
}

export async function loadBuild(sessionId: string, slug: string | null): Promise<BuildView> {
  const d = await loadSpecDocs(sessionId, slug)
  const decisions = decisionsOf(slug, d.adrs, [d.spec?.text, d.built?.text])
  const terms = d.glossary ? readTerms(d.glossary.text) : []
  const words = d.glossary ? splitTitle(d.glossary.text).body : ''
  const pages: PlanPage[] = [
    ...(d.spec ? [{ id: 'spec', label: 'Spec', icon: 'spec' as const, text: splitTitle(d.spec.text).body }] : []),
    ...(d.mockup ? [{ id: 'mockup', label: 'Mockup', icon: 'mockup' as const, mockup: d.mockup }] : []),
    ...(decisions.length ? [{ id: 'decisions', label: 'Decisions', icon: 'decisions' as const, count: decisions.length, folds: decisions.map((r) => decisionOf(r.path, r.text)) }] : []),
    ...(words ? [{ id: 'glossary', label: 'Glossary', icon: 'glossary' as const, ...(terms.length ? { count: terms.length, terms } : { text: words }) }] : []),
    ...(d.built ? [{ id: 'built', label: 'As built', icon: 'built' as const, text: splitTitle(d.built.text).body }] : [])
  ]
  return { title: d.spec ? specOutline(d.spec.text).title : null, built: !!d.built, tickets: d.tickets, pages, folder: d.folder }
}

export interface ChangeView {
  tasks: string
  pages: PlanPage[]
}

const CHANGE_DOCS: Partial<Record<string, { label: string; icon: DocIcon }>> = { 'proposal.md': { label: 'Proposal', icon: 'spec' }, 'design.md': { label: 'Design', icon: 'design' } }

export async function loadChange(sessionId: string, name: string): Promise<ChangeView> {
  const read = reader(sessionId)
  const base = `openspec/changes/${name}`
  const top = await lister(sessionId)(base)
  const text = async (path: string) => (await read(path)).text
  const files = top.filter(markdown)
  const known = Object.keys(CHANGE_DOCS).filter((f) => files.some((e) => e.name === f))
  const extra = files.filter((e) => e.name !== 'tasks.md' && !known.includes(e.name)).map((e) => e.name)
  const caps = top.some((e) => e.dir && e.name === 'specs') ? (await lister(sessionId)(`${base}/specs`)).filter((e) => e.dir) : []
  const page = async (file: string): Promise<PlanPage> => ({ id: file, ...(CHANGE_DOCS[file] ?? { label: humanName(file), icon: 'spec' }), text: splitTitle(await text(`${base}/${file}`)).body })
  const [tasks, main, specs, others] = await Promise.all([
    files.some((e) => e.name === 'tasks.md') ? text(`${base}/tasks.md`) : '',
    Promise.all(known.map(page)),
    Promise.all(caps.map(async (c) => ({ title: humanName(c.name), body: splitTitle(await text(`${base}/specs/${c.name}/spec.md`)).body }))),
    Promise.all(extra.map(page))
  ])
  return { tasks, pages: [...main, ...(specs.length ? [{ id: 'specs', label: 'Specs', icon: 'built' as const, count: specs.length, folds: specs }] : []), ...others] }
}

export async function loadSpec(sessionId: string, name: string): Promise<string> {
  return splitTitle((await reader(sessionId)(`openspec/specs/${name}/spec.md`)).text).body
}
