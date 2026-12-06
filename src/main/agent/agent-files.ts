import { readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import YAML from 'yaml'
import { DEFAULT_AGENT_SETUP, type Agent, type AgentBuiltin } from '@shared/types'
import type { ConfigFiles } from '../core/config-files'

/*
 * Agents as files: ~/.cloth/agents/<name>.md, a Markdown file whose front matter says who the agent is and what
 * it may use, and whose body is its instructions. The same shape as Claude Code's and GitHub Copilot's agent files
 * (name, description, then the prompt), with Cloth's own settings as more front-matter keys.
 */

export const AGENTS_DIR = 'agents'

export type AgentConfig = Omit<Agent, 'id' | 'name' | 'builtin' | 'createdAt' | 'updatedAt'>

export interface AgentFile {
  id: string
  name: string
  builtin: AgentBuiltin | null
  config: Partial<AgentConfig>
  /** Its file name inside agents/. */
  file: string
  createdAt: number
  updatedAt: number
}

/** Front-matter keys besides name, description, id and builtin. */
const CONFIG_KEYS = ['model', 'thinking', 'tier', 'look', 'memory', ...Object.keys(DEFAULT_AGENT_SETUP)] as (keyof AgentConfig)[]

export function parseAgentFile(text: string, file: string): Omit<AgentFile, 'createdAt' | 'updatedAt'> | null {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text.replace(/^﻿/, ''))
  if (!m) return null
  const fm = (YAML.parse(m[1]) as Record<string, unknown> | null) ?? {}
  const name = String(fm.name ?? '').trim()
  if (!name) return null
  const config: Partial<AgentConfig> = { purpose: String(fm.description ?? '').trim(), instructions: m[2].trim() }
  for (const k of CONFIG_KEYS) if (fm[k] !== undefined) (config as Record<string, unknown>)[k] = fm[k]
  const stem = file.replace(/\.md$/i, '')
  return {
    // A file written by hand has no id: its name is one, as long as the file keeps it.
    id: typeof fm.id === 'string' && fm.id.trim() ? fm.id.trim() : `agt_file_${stem}`,
    name,
    builtin: typeof fm.builtin === 'string' ? (fm.builtin as AgentBuiltin) : null,
    config,
    file
  }
}

/** The file for an agent: only settings that differ from the defaults go in the front matter. */
export function agentFileText(a: Pick<AgentFile, 'id' | 'name' | 'builtin' | 'config'>): string {
  const fm: Record<string, unknown> = { name: a.name, description: a.config.purpose ?? '', id: a.id }
  if (a.builtin) fm.builtin = a.builtin
  const defaults = { model: null, thinking: null, tier: null, look: null, memory: false, ...DEFAULT_AGENT_SETUP } as Record<string, unknown>
  for (const k of CONFIG_KEYS) {
    const v = a.config[k]
    if (v !== undefined && JSON.stringify(v) !== JSON.stringify(defaults[k])) fm[k] = v
  }
  return `---\n${YAML.stringify(fm, { lineWidth: 0 }).trim()}\n---\n\n${(a.config.instructions ?? '').trim()}\n`
}

/** Every agent file that can be read; the others are listed as problems in Settings. */
export function readAgentFiles(files: ConfigFiles): AgentFile[] {
  const dir = files.path(AGENTS_DIR)
  let names: string[] = []
  try {
    names = readdirSync(dir).filter((n) => n.toLowerCase().endsWith('.md'))
  } catch {
    return []
  }
  const out: AgentFile[] = []
  const seen = new Set<string>()
  for (const file of names.sort()) {
    const rel = `${AGENTS_DIR}/${file}`
    const text = files.readText(rel)
    if (text === null) continue
    let parsed: ReturnType<typeof parseAgentFile> = null
    try {
      parsed = parseAgentFile(text, file)
    } catch (err) {
      files.setProblem(rel, `Couldn't read ${rel}: ${err instanceof Error ? err.message : String(err)}`)
      continue
    }
    if (!parsed) {
      files.setProblem(rel, `Couldn't read ${rel}: it needs front matter (between --- lines) with at least a name.`)
      continue
    }
    if (seen.has(parsed.id)) {
      files.setProblem(rel, `${rel} has the same id as another agent file, so it's left out. Remove its id line to give it its own.`)
      continue
    }
    files.setProblem(rel, null)
    seen.add(parsed.id)
    const s = statSync(join(dir, file))
    out.push({ ...parsed, createdAt: Math.round(s.birthtimeMs || s.mtimeMs), updatedAt: Math.round(s.mtimeMs) })
  }
  return out
}

/** A file name for an agent: its name in kebab case, made unique among `taken`. */
export function agentFileName(name: string, taken: Set<string>): string {
  const base =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'agent'
  let file = `${base}.md`
  for (let i = 2; taken.has(file.toLowerCase()); i++) file = `${base}-${i}.md`
  return file
}
