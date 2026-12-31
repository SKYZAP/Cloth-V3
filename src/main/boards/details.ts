import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { goalOf, type Detail, type TicketDetails, type TicketDetailsEdit, type TicketPipeline } from '@shared/boards'
import { OLD_SPECS } from '../agent/specs'
import { git, repoRoot } from '../panel/git'

const STOP = new Set('a an and are as at be by for from has have in into is it its of on or that the this to was were will with when add make fix use new can should not without show allow update support change'.split(' '))

export function keywords(text: string): string[] {
  const words = text.toLowerCase().replace(/[^a-z0-9\s-]/g, ' ').split(/[\s-]+/).filter((w) => w.length >= 3 && !STOP.has(w))
  return [...new Set(words)].slice(0, 8)
}

export function criteriaIn(description: string): string[] {
  const lines = description.split(/\r?\n/)
  const out: string[] = []
  let under = false
  for (const raw of lines) {
    const line = raw.trim()
    if (/^(#+\s*|\*\*)?(acceptance criteria|acceptance|criteria|definition of done)\b/i.test(line)) {
      under = true
      continue
    }
    if (under && /^#+\s|^\*\*[^*]+\*\*\s*$/.test(line)) under = false
    const check = /^[-*]\s*\[[ xX]\]\s*(.+)$/.exec(line)
    const bullet = /^(?:[-*•]|\d+[.)])\s+(.+)$/.exec(line)
    if (check) out.push(check[1].trim())
    else if (under && bullet) out.push(bullet[1].trim())
  }
  return [...new Set(out)].slice(0, 20)
}

export function linksIn(description: string): string[] {
  return [...new Set(description.match(/https?:\/\/[^\s)<>\]"']+/g) ?? [])].map((u) => u.replace(/[.,;:]+$/, '')).slice(0, 12)
}

export function relatedSpecs(folder: string, words: string[], specs: string | null = null): string[] {
  if (!words.length) return []
  const need = Math.min(2, words.length)
  const scored: [string, number][] = []
  for (const [dir, shown] of [...(specs ? [[specs, specs]] : []), [join(folder, ...OLD_SPECS.split('/')), OLD_SPECS]]) {
    if (!existsSync(dir)) continue
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (!e.isDirectory()) continue
      const spec = join(dir, e.name, 'spec.md')
      let head = e.name.replace(/-/g, ' ')
      if (existsSync(spec)) head += ' ' + readFileSync(spec, 'utf8').slice(0, 600)
      const text = head.toLowerCase()
      const hits = words.filter((w) => text.includes(w)).length
      if (hits >= need) scored.push([`${shown}/${e.name}`, hits])
    }
  }
  return scored.sort((a, b) => b[1] - a[1]).slice(0, 5).map(([p]) => p)
}

export async function likelyFiles(folder: string, words: string[]): Promise<string[]> {
  if (!words.length || !(await repoRoot(folder))) return []
  const r = await git(folder, ['-c', 'core.quotepath=false', 'ls-files', '-z'], { timeoutMs: 20_000 })
  if (r.code !== 0) return []
  const scored: [string, number][] = []
  for (const f of r.stdout.split('\0')) {
    if (!f || /(^|\/)(node_modules|dist|build|vendor)\/|\.(lock|svg|png|jpg|ico|map)$|lock\.json$/.test(f)) continue
    const path = f.toLowerCase()
    const name = path.split('/').pop()!
    let score = 0
    for (const w of words) if (name.includes(w)) score += 3
    else if (path.includes(w)) score += 1
    if (!score) continue
    if (/(^|\/)(tests?|__tests__)\/|\.(test|spec)\./.test(path)) score -= 1
    if (/\.(md|txt)$/.test(path)) score -= 2
    if (score > 0) scored.push([f, score])
  }
  return scored.sort((a, b) => b[1] - a[1] || a[0].length - b[0].length).slice(0, 8).map(([p]) => p)
}

export async function ticketDetails(input: { title: string; description: string; pipeline: TicketPipeline | null; folder: string | null; specs?: string | null; edits?: TicketDetailsEdit }): Promise<TicketDetails> {
  const { title, description, pipeline: p, folder, edits = {} } = input
  const you = <T>(value: T): Detail<T> => ({ value, source: 'you' })
  const fromTracker = goalOf(description)
  const goal: Detail<string> =
    edits.goal !== undefined ? you(edits.goal) : p?.goal ? { value: p.goal, source: fromTracker && p.goal === fromTracker ? 'tracker' : 'you' } : fromTracker ? { value: fromTracker, source: 'tracker' } : { value: title, source: 'inferred', from: 'the title' }
  const written = criteriaIn(description)
  const acceptance: Detail<string[]> =
    edits.acceptance !== undefined ? you(edits.acceptance) : p?.requirements.length ? { value: p.requirements, source: 'inferred', from: 'the spec' } : written.length ? { value: written, source: 'tracker' } : { value: [], source: 'inferred' }
  const words = keywords(`${title} ${edits.goal ?? ''}`)
  const specs: Detail<string[]> = edits.specs !== undefined ? you(edits.specs) : { value: folder ? relatedSpecs(folder, words, input.specs) : [], source: 'inferred', from: 'earlier specs' }
  const files: Detail<string[]> = edits.files !== undefined ? you(edits.files) : { value: folder ? await likelyFiles(folder, words) : [], source: 'inferred', from: 'file names in the code folder' }
  return { goal, acceptance, links: { value: linksIn(description), source: 'tracker' }, specs, files }
}

export function detailsBrief(d: TicketDetails): string {
  const mark = (x: Detail<unknown>) => (x.source === 'you' ? ' (set by the user)' : x.source === 'inferred' ? ' (inferred, may be wrong)' : '')
  const lines: string[] = []
  if (d.acceptance.value.length) lines.push(`Acceptance criteria${mark(d.acceptance)}:`, ...d.acceptance.value.map((c) => `- ${c}`))
  if (d.links.value.length) lines.push('Links in the ticket:', ...d.links.value.map((l) => `- ${l}`))
  if (d.specs.value.length) lines.push(`Earlier specs on the same subject${mark(d.specs)}: ${d.specs.value.join(', ')}`)
  if (d.files.value.length) lines.push(`Files it probably touches${mark(d.files)}: ${d.files.value.join(', ')}`)
  return lines.join('\n')
}
