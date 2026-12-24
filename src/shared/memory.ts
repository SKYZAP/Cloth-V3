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
  sourceTitle?: string | null
  createdAt: number
  updatedAt: number
}

export interface MemoryNote {
  text: string
  date: string | null
  chatId: string | null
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

export function memoryLine(note: string, date: Date, chatId?: string | null): string {
  return `- ${note.replace(/^[-*]\s*/, '')} <!-- ${date.toISOString().slice(0, 10)}${chatId ? ` chat:${chatId}` : ''} -->`
}

export function memoryForPrompt(text: string): string {
  return text
    .split(/\r?\n/)
    .map((l) => l.replace(META, ''))
    .join('\n')
    .trim()
}
