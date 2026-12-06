import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { goalOf, type Detail, type TicketDetails, type TicketDetailsEdit, type TicketPipeline } from '@shared/boards'
import { git, repoRoot } from '../panel/git'

/*
 * A ticket's details. The tracker's description gives the goal, acceptance criteria and links when it has them;
 * the gaps are inferred: criteria from the requirements agent, earlier specs from docs/specs in the code folder,
 * likely files from the repository's file names. Each detail says where it came from, and your edits win.
 */

const STOP = new Set('a an and are as at be by for from has have in into is it its of on or that the this to was were will with when add make fix use new can should not without show allow update support change'.split(' '))

/** The words of a title worth searching for: lower case, 3+ letters, no stop words. */
export function keywords(text: string): string[] {
  const words = text.toLowerCase().replace(/[^a-z0-9\s-]/g, ' ').split(/[\s-]+/).filter((w) => w.length >= 3 && !STOP.has(w))
  return [...new Set(words)].slice(0, 8)
}

/** Acceptance criteria written in the description: under an "Acceptance criteria" heading, or as a checklist. */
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

/** Links in the description. */
export function linksIn(description: string): string[] {
  return [...new Set(description.match(/https?:\/\/[^\s)<>\]"']+/g) ?? [])].map((u) => u.replace(/[.,;:]+$/, '')).slice(0, 12)
}

/** Earlier specs (docs/specs/<slug>/spec.md) whose folder name or title shares at least two keywords, or one for a one-word title. */
export function relatedSpecs(folder: string, words: string[]): string[] {
  const dir = join(folder, 'docs', 'specs')
  if (!words.length || !existsSync(dir)) return []
  const need = Math.min(2, words.length)
  const scored: [string, number][] = []
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (!e.isDirectory()) continue
    const spec = join(dir, e.name, 'spec.md')
    let head = e.name.replace(/-/g, ' ')
    if (existsSync(spec)) head += ' ' + readFileSync(spec, 'utf8').slice(0, 600)
    const text = head.toLowerCase()
    const hits = words.filter((w) => text.includes(w)).length
    if (hits >= need) scored.push([`docs/specs/${e.name}`, hits])
  }
  return scored.sort((a, b) => b[1] - a[1]).slice(0, 5).map(([p]) => p)
}

/** Files whose paths share the most keywords, tests and docs last. */
export async function likelyFiles(folder: string, words: string[]): Promise<string[]> {
  if (!words.length || !(await repoRoot(folder))) return []
  // Run in the folder itself: only its files, relative to it (it may be one part of a bigger repository).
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

/** Put the details together: the tracker's first, inferred for the gaps, your edits over both. */
export async function ticketDetails(input: { title: string; description: string; pipeline: TicketPipeline | null; folder: string | null; edits?: TicketDetailsEdit }): Promise<TicketDetails> {
  const { title, description, pipeline: p, folder, edits = {} } = input
  const you = <T>(value: T): Detail<T> => ({ value, source: 'you' })
  const fromTracker = goalOf(description)
  const goal: Detail<string> =
    edits.goal !== undefined ? you(edits.goal) : p?.goal ? { value: p.goal, source: fromTracker && p.goal === fromTracker ? 'tracker' : 'you' } : fromTracker ? { value: fromTracker, source: 'tracker' } : { value: title, source: 'inferred', from: 'the title' }
  const written = criteriaIn(description)
  const acceptance: Detail<string[]> =
    edits.acceptance !== undefined ? you(edits.acceptance) : written.length ? { value: written, source: 'tracker' } : p?.requirements.length ? { value: p.requirements, source: 'inferred', from: 'the requirements agent' } : { value: [], source: 'inferred' }
  const words = keywords(`${title} ${edits.goal ?? ''}`)
  const specs: Detail<string[]> = edits.specs !== undefined ? you(edits.specs) : { value: folder ? relatedSpecs(folder, words) : [], source: 'inferred', from: 'earlier specs' }
  const files: Detail<string[]> = edits.files !== undefined ? you(edits.files) : { value: folder ? await likelyFiles(folder, words) : [], source: 'inferred', from: 'file names in the code folder' }
  return { goal, acceptance, links: { value: linksIn(description), source: 'tracker' }, specs, files }
}

/** The details as context for the agents that write requirements and build: what's known, and where it came from. */
export function detailsBrief(d: TicketDetails): string {
  const mark = (x: Detail<unknown>) => (x.source === 'you' ? ' (set by the user)' : x.source === 'inferred' ? ' (inferred, may be wrong)' : '')
  const lines: string[] = []
  if (d.acceptance.value.length) lines.push(`Acceptance criteria${mark(d.acceptance)}:`, ...d.acceptance.value.map((c) => `- ${c}`))
  if (d.links.value.length) lines.push('Links in the ticket:', ...d.links.value.map((l) => `- ${l}`))
  if (d.specs.value.length) lines.push(`Earlier specs on the same subject${mark(d.specs)}: ${d.specs.value.join(', ')}`)
  if (d.files.value.length) lines.push(`Files it probably touches${mark(d.files)}: ${d.files.value.join(', ')}`)
  return lines.join('\n')
}
