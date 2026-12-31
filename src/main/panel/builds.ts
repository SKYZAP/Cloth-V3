import { stat } from 'node:fs/promises'
import type { BuildFolder } from '@shared/types'
import { absent } from '@shared/failures'
import { OLD_SPECS_PATH, SPECS_PATH, specOutline } from '@shared/spec-doc'
import { parseTicket, ticketStatus } from '@shared/tickets'
import { inside, listDir, readWorkspaceFile } from './files'

const NONE: ReadonlySet<string> = new Set()

async function buildFolder(root: string, base: string, slug: string): Promise<BuildFolder | null> {
  const dir = base ? `${base}/${slug}` : slug
  const entries = await listDir(root, dir)
  const has = (name: string) => entries.some((e) => !e.dir && e.name === name)
  const spec = has('spec.md')
  const ticketDir = entries.some((e) => e.dir && e.name === 'tickets')
  if (!spec && !ticketDir && !has('mockup.html')) return null
  const text = async (path: string) => (await readWorkspaceFile(root, path)).text ?? ''
  const files = ticketDir ? (await listDir(root, `${dir}/tickets`)).filter((e) => !e.dir && /\.md$/i.test(e.name)) : []
  const tickets = await Promise.all(files.map(async (f) => parseTicket(base ? f.path : `${SPECS_PATH}/${f.path}`, await text(f.path))))
  const built = has('as-built.md')
  const at = (await stat(inside(root, built ? `${dir}/as-built.md` : spec ? `${dir}/spec.md` : dir))).mtimeMs
  return {
    slug,
    title: spec ? specOutline(await text(`${dir}/spec.md`)).title : null,
    at: Math.round(at),
    built,
    done: built ? tickets.length : tickets.filter((t) => ticketStatus(t, NONE) === 'done').length,
    total: tickets.length
  }
}

export async function listBuilds(root: string, specs: string | null): Promise<BuildFolder[]> {
  const under = async (from: string, base: string) => {
    const dirs = (await listDir(from, base).catch(absent([]))).filter((e) => e.dir)
    return (await Promise.all(dirs.map((d) => buildFolder(from, base, d.name)))).filter((b): b is BuildFolder => b !== null)
  }
  const [now, old] = await Promise.all([specs ? under(specs, '') : [], under(root, OLD_SPECS_PATH)])
  return [...now, ...old.filter((o) => !now.some((n) => n.slug === o.slug))].sort((a, b) => b.at - a.at)
}
