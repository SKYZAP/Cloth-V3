import { stat } from 'node:fs/promises'
import type { BuildFolder } from '@shared/types'
import { absent } from '@shared/failures'
import { specOutline } from '@shared/spec-doc'
import { parseTicket, ticketStatus } from '@shared/tickets'
import { inside, listDir, readWorkspaceFile } from './files'

const SPECS = 'docs/specs'
const NONE: ReadonlySet<string> = new Set()

async function buildFolder(root: string, slug: string): Promise<BuildFolder | null> {
  const dir = `${SPECS}/${slug}`
  const entries = await listDir(root, dir)
  const has = (name: string) => entries.some((e) => !e.dir && e.name === name)
  const spec = has('spec.md')
  const ticketDir = entries.some((e) => e.dir && e.name === 'tickets')
  if (!spec && !ticketDir && !has('mockup.html')) return null
  const text = async (path: string) => (await readWorkspaceFile(root, path)).text ?? ''
  const files = ticketDir ? (await listDir(root, `${dir}/tickets`)).filter((e) => !e.dir && /\.md$/i.test(e.name)) : []
  const tickets = await Promise.all(files.map(async (f) => parseTicket(f.path, await text(f.path))))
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

export async function listBuilds(root: string): Promise<BuildFolder[]> {
  const dirs = (await listDir(root, SPECS).catch(absent([]))).filter((e) => e.dir)
  const found = await Promise.all(dirs.map((d) => buildFolder(root, d.name)))
  return found.filter((b): b is BuildFolder => b !== null).sort((a, b) => b.at - a.at)
}
