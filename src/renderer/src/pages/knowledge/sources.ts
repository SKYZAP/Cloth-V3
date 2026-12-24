import type { Collection, CollectionFreshness, RagDocument, RagHit } from '@shared/types'
import { plural } from '@shared/text'

export type Source = { key: string; label: string; kind: 'folder' | 'site' | 'text'; docs: RagDocument[] }

export function attention(docs: RagDocument[] | undefined, c: Collection): string | null {
  if (!docs) return null
  const indexing = docs.filter((d) => d.status === 'indexing' || d.status === 'pending').length
  if (indexing) return `indexing ${indexing}`
  const failed = docs.filter((d) => d.status === 'error').length
  if (failed) return `${failed} failed`
  const missing = c.embedding ? docs.filter((d) => d.status === 'ready' && !d.embedded).length : 0
  return missing ? `${missing} to embed` : null
}

export function sourcesOf(docs: RagDocument[]): Source[] {
  const out = new Map<string, Source>()
  const add = (key: string, label: string, kind: 'folder' | 'site' | 'text', d: RagDocument) => {
    const g = out.get(key) ?? { key, label, kind, docs: [] }
    g.docs.push(d)
    out.set(key, g)
  }
  const dir = (p: string) => p.replace(/[\\/][^\\/]*$/, '')
  const files = docs.filter((d) => d.sourceType === 'file')
  const roots: string[] = []
  for (const d of [...new Set(files.map((f) => dir(f.source)))].sort((a, b) => a.length - b.length)) if (!roots.some((r) => d.startsWith(r + '\\') || d.startsWith(r + '/'))) roots.push(d)
  for (const f of files) {
    const root = roots.find((r) => dir(f.source) === r || f.source.startsWith(r + '\\') || f.source.startsWith(r + '/')) ?? dir(f.source)
    add(root, root, 'folder', f)
  }
  for (const d of docs.filter((x) => x.sourceType === 'url')) {
    const origin = URL.canParse(d.source) ? new URL(d.source).origin : d.source
    add(origin, origin.replace(/^https?:\/\//, ''), 'site', d)
  }
  for (const d of docs.filter((x) => x.sourceType === 'text')) add('text', 'Pasted text', 'text', d)
  return [...out.values()]
}

export const shortLabel = (s: Source) => (s.kind === 'folder' ? s.label.split(/[\\/]/).slice(-2).join('/') : s.label)

export const needsAttention = (d: RagDocument, c: Collection) => d.status !== 'ready' || (!!c.embedding && !d.embedded)

export function answerSources(answer: string, hits: RagHit[]): { n: number; hit: RagHit }[] {
  const all = hits.map((hit, i) => ({ n: i + 1, hit }))
  const cited = new Set([...answer.matchAll(/\[(\d+(?:\s*,\s*\d+)*)\]/g)].flatMap((m) => m[1].split(',').map(Number)))
  const picked = all.filter((s) => cited.has(s.n))
  const seen = new Set<string>()
  return (picked.length ? picked : all)
    .filter((s) => {
      const key = `${s.hit.source}#${s.hit.headingPath ?? ''}`
      return seen.has(key) ? false : !!seen.add(key)
    })
    .slice(0, 6)
}

export function freshText(f: CollectionFreshness | undefined): string | null {
  if (!f) return null
  const n = f.changed + f.added + f.missing
  return n ? `${plural(n, 'file')} changed` : null
}
