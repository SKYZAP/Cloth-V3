import type { ChatAttachment } from '@shared/types'
import type { EditorRef } from './messages'

const lastPart = (path: string) => path.split(/[\\/]/).at(-1) ?? path

export function refLabel(path: string, from: number, to: number, whole: boolean): string {
  if (whole) return lastPart(path)
  return `${lastPart(path)}:${from === to ? from : `${from}-${to}`}`
}

export function refAttachment(ref: Pick<EditorRef, 'path' | 'from' | 'to'>, text: string): Omit<ChatAttachment, 'data'> & { text: string } {
  return { name: refLabel(ref.path, ref.from, ref.to, false), mimeType: 'text/plain', text: `${ref.path}, ${ref.from === ref.to ? `line ${ref.from}` : `lines ${ref.from} to ${ref.to}`}\n\n${text}` }
}

export function fixRequest(path: string, problems: { line: number; message: string; source?: string }[]): string {
  const say = (p: (typeof problems)[number]) => `line ${p.line}: ${p.message.trim()}${p.source ? ` (${p.source})` : ''}`
  if (problems.length === 1) return `Fix this problem in ${path}, ${say(problems[0])}`
  return `Fix these problems in ${path}:\n\n${problems.map((p) => `- ${say(p)}`).join('\n')}`
}

export const REVIEW_REQUEST = 'Review the uncommitted changes in this folder.'

const flat = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '')

export function sameFolder(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false
  const [x, y] = [flat(a), flat(b)]
  return /^[A-Za-z]:/.test(x) ? x.toLowerCase() === y.toLowerCase() : x === y
}
