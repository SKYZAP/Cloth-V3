import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import YAML from 'yaml'
import type { PlanFile, PlanProposal } from '@shared/types'

/*
 * Plans from Plan mode, kept as Markdown in the config folder (~/.cloth/plans) next to settings, agents and rules:
 * files people can read, keep, share or hand to another tool. Each present_plan writes one; presenting a revised
 * plan with the same title in the same chat replaces it.
 */

export const PLANS_DIR = 'plans'

const slugify = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'plan'

const day = (at: number) => {
  const d = new Date(at)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const FILE_VERB = { add: 'Add', change: 'Change', remove: 'Remove' } as const

/** A plan as a readable document: its goal, steps, files, state diagram and notes. */
export function planMarkdown(plan: PlanProposal, meta: { chatId: string | null; at: number }): string {
  const fm: Record<string, unknown> = { title: plan.title, created: new Date(meta.at).toISOString() }
  if (meta.chatId) fm.chat = meta.chatId
  const parts = [`---\n${YAML.stringify(fm, { lineWidth: 0 }).trim()}\n---`, `# ${plan.title}`]
  if (plan.goal?.trim()) parts.push(plan.goal.trim())
  parts.push('## Steps', plan.steps.map((s, i) => `${i + 1}. ${s}`).join('\n'))
  if (plan.files?.length) parts.push('## Files', plan.files.map((f) => `- ${FILE_VERB[f.change]} \`${f.path}\``).join('\n'))
  if (plan.diagram?.trim()) parts.push('## States', '```mermaid\n' + plan.diagram.trim() + '\n```')
  if (plan.notes?.trim()) parts.push('## Notes', plan.notes.trim())
  return parts.join('\n\n') + '\n'
}

function readFront(text: string): Record<string, unknown> {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)
  if (!m) return {}
  try {
    return (YAML.parse(m[1]) as Record<string, unknown> | null) ?? {}
  } catch {
    return {}
  }
}

/** Save a plan; returns its file name in the plans folder. */
export function savePlan(dir: string, plan: PlanProposal, meta: { chatId: string | null; at?: number }): string {
  const at = meta.at ?? Date.now()
  mkdirSync(dir, { recursive: true })
  const base = `${day(at)}-${slugify(plan.title)}`
  let file = `${base}.md`
  for (let i = 2; existsSync(join(dir, file)); i++) {
    // The same chat presenting the same plan again (revised): replace it.
    if (meta.chatId && readFront(readFileSync(join(dir, file), 'utf8')).chat === meta.chatId) break
    file = `${base}-${i}.md`
  }
  writeFileSync(join(dir, file), planMarkdown(plan, { chatId: meta.chatId, at }))
  return file
}

/** Every saved plan, newest first. */
export function listPlans(dir: string): PlanFile[] {
  let names: string[] = []
  try {
    names = readdirSync(dir).filter((n) => n.toLowerCase().endsWith('.md'))
  } catch {
    return []
  }
  const out: PlanFile[] = []
  for (const file of names) {
    try {
      const path = join(dir, file)
      const text = readFileSync(path, 'utf8')
      const fm = readFront(text)
      const title = String(fm.title ?? '').trim() || /^#\s+(.+)$/m.exec(text)?.[1]?.trim() || file.replace(/\.md$/i, '')
      const created = Date.parse(String(fm.created ?? '')) || statSync(path).mtimeMs
      const steps = (/## Steps\s*\n([\s\S]*?)(\n## |\s*$)/.exec(text)?.[1].match(/^\d+\.\s/gm) ?? []).length
      out.push({ file, title, chatId: typeof fm.chat === 'string' ? fm.chat : null, createdAt: Math.round(created), steps })
    } catch {
      /* unreadable: left out */
    }
  }
  return out.sort((a, b) => b.createdAt - a.createdAt)
}

/** One plan's Markdown, without its front matter. Only file names in the plans folder are read. */
export function readPlan(dir: string, file: string): string {
  if (!/^[\w.-]+\.md$/i.test(file) || file.startsWith('.')) throw new Error('Not a plan file')
  return readFileSync(join(dir, file), 'utf8').replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n+/, '')
}
