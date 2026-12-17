/*
 * An agent's memory file: one Markdown note a line. Notes the remember tool writes end with an HTML comment saying
 * when and where they were learned (`<!-- 2026-12-04 chat:<id> -->`); the model never sees it.
 */

export type MemoryScopeKind = 'global' | 'project' | 'repo' | 'agent'

export interface MemoryScopeRef {
  scope: MemoryScopeKind
  scopeId: string
}

export interface MemoryRecord {
  id: string
  scope: MemoryScopeKind
  scopeId: string
  content: string
  tags: string[]
  sourceSession: string | null
  createdAt: number
  updatedAt: number
}

export interface MemoryNote {
  text: string
  /** YYYY-MM-DD, when the note was kept. */
  date: string | null
  /** The chat it was learned in. */
  chatId: string | null
  /** The line as stored. */
  line: string
}

const META = /\s*<!--\s*([\s\S]*?)\s*-->\s*$/

export function parseMemory(text: string): MemoryNote[] {
  return text
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .map((line) => {
      const m = META.exec(line)
      const meta = m?.[1] ?? ''
      return {
        text: line.replace(META, '').replace(/^\s*[-*]\s*/, '').trim(),
        date: /\b(\d{4}-\d{2}-\d{2})\b/.exec(meta)?.[1] ?? null,
        chatId: /\bchat:([\w-]+)/.exec(meta)?.[1] ?? null,
        line
      }
    })
}

/** A note line with where it came from. */
export function memoryLine(note: string, date: Date, chatId?: string | null): string {
  return `- ${note.replace(/^[-*]\s*/, '')} <!-- ${date.toISOString().slice(0, 10)}${chatId ? ` chat:${chatId}` : ''} -->`
}

/** The notes as the model reads them: without the where-from comments. */
export function memoryForPrompt(text: string): string {
  return text
    .split(/\r?\n/)
    .map((l) => l.replace(META, ''))
    .join('\n')
    .trim()
}
