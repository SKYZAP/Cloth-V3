import { readFile, readdir, stat } from 'node:fs/promises'
import { basename, join, relative, sep } from 'node:path'
import { parse } from '@ast-grep/napi'
import { languageOf } from './ast'

export interface CodeSymbol {
  name: string
  kind: string
  line: number
  signature: string
  exported: boolean
}

interface FileEntry {
  rel: string
  mtimeMs: number
  size: number
  symbols: CodeSymbol[]
  imports: string[]
}

interface WorkspaceIndex {
  checkedAt: number
  files: Map<string, FileEntry>
}

const IGNORED = new Set(['node_modules', '.git', 'dist', 'out', 'build', '.next', 'target', '.venv', '__pycache__', 'vendor', '.cloth-dev', 'sidecars', 'android', 'ios', 'release', 'coverage'])
const NON_CODE_EXT = /\.(?:html?|css|min\.js|min\.mjs|bundle\.js)$/i
const MAX_INDEX_FILES = 600
const MAX_FILE_BYTES = 250_000
const REFRESH_TTL_MS = 20_000

const cache = new Map<string, WorkspaceIndex>()

const SYMBOL_KINDS = new Set([
  'function_declaration',
  'class_declaration',
  'interface_declaration',
  'type_alias_declaration',
  'enum_declaration',
  'function_definition',
  'class_definition',
  'function_item',
  'struct_item',
  'trait_item',
  'enum_item',
  'type_declaration',
  'method_declaration'
])

const IMPORT_RE = /(?:^|\n)[ \t]*(?:import\s+(?:[^;\n'"]{0,240}?from\s+)?['"]([^'"]+)['"]|(?:const|let|var)\s+[^\n=]{1,80}=\s*require\(\s*['"]([^'"]+)['"]\s*\)|from\s+([.\w]+)\s+import)/g

function extractSymbols(abs: string, text: string): { symbols: CodeSymbol[]; imports: string[] } {
  const lang = languageOf(abs)
  const symbols: CodeSymbol[] = []
  const imports: string[] = []

  IMPORT_RE.lastIndex = 0
  let im: RegExpExecArray | null
  while ((im = IMPORT_RE.exec(text)) !== null) {
    const spec = im[1] || im[2] || im[3]
    if (spec) imports.push(spec)
  }

  if (!lang) return { symbols, imports }
  try {
    const root = parse(lang as Parameters<typeof parse>[0], text).root()
    const visit = (node: ReturnType<typeof root.children>[number], exported: boolean) => {
      const kind = String(node.kind())
      if (kind === 'export_statement') {
        for (const child of node.children()) visit(child, true)
        return
      }
      if (SYMBOL_KINDS.has(kind)) {
        const nameNode = node.field('name') ?? node.children().find((c) => c.kind() === 'identifier' || c.kind() === 'type_identifier')
        const name = nameNode?.text()
        if (name) {
          const line = node.range().start.line + 1
          const firstLine = node.text().split('\n')[0].trim().replace(/\s*\{$/, '').slice(0, 110)
          const shortKind = kind
            .replace(/_(declaration|definition|item)$/, '')
            .replace('type_alias', 'type')
          symbols.push({ name, kind: shortKind, line, signature: firstLine, exported })
        }
        return
      }
      if (kind === 'lexical_declaration' && exported) {
        for (const d of node.children()) {
          if (d.kind() !== 'variable_declarator') continue
          const nameNode = d.field('name')
          const name = nameNode?.text()
          if (name && /^[A-Za-z_$][\w$]*$/.test(name)) {
            const line = d.range().start.line + 1
            const firstLine = node.text().split('\n')[0].trim().slice(0, 110)
            symbols.push({ name, kind: 'const', line, signature: firstLine, exported: true })
          }
        }
      }
    }
    for (const child of root.children()) visit(child, false)
  } catch {
    /* skip unparseable file */
  }
  return { symbols, imports }
}

async function collectFiles(root: string): Promise<string[]> {
  const out: string[] = []
  const walk = async (dir: string) => {
    if (out.length >= MAX_INDEX_FILES) return
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
    for (const e of entries) {
      if (out.length >= MAX_INDEX_FILES) break
      if (IGNORED.has(e.name) || e.name.startsWith('.')) continue
      const full = join(dir, e.name)
      if (e.isDirectory()) await walk(full)
      else if (e.isFile() && !NON_CODE_EXT.test(e.name) && languageOf(full)) out.push(full)
    }
  }
  await walk(root)
  return out
}

/** Incrementally refresh the AST symbol index for `root` (re-parses only files whose mtime/size changed). */
export async function getWorkspaceCodeIndex(root: string): Promise<Map<string, FileEntry>> {
  const existing = cache.get(root)
  if (existing && Date.now() - existing.checkedAt < REFRESH_TTL_MS) return existing.files

  const files = existing?.files ?? new Map<string, FileEntry>()
  const current = await collectFiles(root)
  const seen = new Set(current)

  // Drop deleted files
  for (const abs of files.keys()) {
    if (!seen.has(abs)) files.delete(abs)
  }

  // Batch stat & parse only changed files (concurrency 12)
  const BATCH = 12
  for (let i = 0; i < current.length; i += BATCH) {
    await Promise.all(
      current.slice(i, i + BATCH).map(async (abs) => {
        const st = await stat(abs).catch(() => null)
        if (!st || st.size > MAX_FILE_BYTES) return
        const prev = files.get(abs)
        if (prev && prev.mtimeMs === st.mtimeMs && prev.size === st.size) return
        const text = await readFile(abs, 'utf8').catch(() => '')
        if (!text || text.includes('\u0000')) return
        const { symbols, imports } = extractSymbols(abs, text)
        files.set(abs, {
          rel: relative(root, abs).split(sep).join('/'),
          mtimeMs: st.mtimeMs,
          size: st.size,
          symbols,
          imports
        })
      })
    )
  }

  cache.set(root, { checkedAt: Date.now(), files })
  return files
}

/**
 * Compact AST Repo Map ranked by inbound import references + exported symbol density.
 * Injected once into coding sessions so the agent immediately sees the project's key files & APIs.
 */
export async function buildRepoMap(root: string, maxChars = 2600): Promise<string> {
  const index = await getWorkspaceCodeIndex(root)
  if (!index.size) return ''

  // Count inbound import mentions by file basename stem (fast PageRank approximation).
  const inbound = new Map<string, number>()
  const stemOf = (p: string) => basename(p).replace(/\.[^.]+$/, '')
  for (const entry of index.values()) {
    for (const imp of entry.imports) {
      const stem = stemOf(imp)
      if (stem && stem !== 'index') inbound.set(stem, (inbound.get(stem) ?? 0) + 1)
    }
  }

  const ranked = [...index.values()]
    .filter((f) => f.symbols.length > 0)
    .map((f) => {
      const exportedCount = f.symbols.filter((s) => s.exported).length
      const refs = inbound.get(stemOf(f.rel)) ?? 0
      const depthPenalty = f.rel.split('/').length * 0.25
      const score = refs * 3 + exportedCount * 1.5 + Math.min(f.symbols.length, 8) * 0.5 - depthPenalty
      return { f, score }
    })
    .sort((a, b) => b.score - a.score || a.f.rel.localeCompare(b.f.rel))

  if (!ranked.length) return ''
  const lines: string[] = []
  let chars = 0
  for (const { f } of ranked) {
    const syms = f.symbols
      .filter((s) => s.exported || f.symbols.length <= 6)
      .slice(0, 8)
      .map((s) => `${s.kind} ${s.name}`)
    if (!syms.length) continue
    const row = `- ${f.rel}: ${syms.join(', ')}`
    if (chars + row.length + 1 > maxChars) break
    lines.push(row)
    chars += row.length + 1
  }
  return lines.join('\n')
}

export interface CodeSearchHit {
  path: string
  name: string
  kind: string
  line: number
  signature: string
  score: number
}

/** Search the incremental AST workspace symbol index by name, path, or signature keywords. */
export async function searchCodeIndex(root: string, query: string, limit = 15): Promise<CodeSearchHit[]> {
  const index = await getWorkspaceCodeIndex(root)
  const terms = query
    .toLowerCase()
    .split(/[\s./:_-]+/)
    .filter(Boolean)
  if (!terms.length) return []

  const hits: CodeSearchHit[] = []
  for (const f of index.values()) {
    const relLow = f.rel.toLowerCase()
    for (const sym of f.symbols) {
      const nameLow = sym.name.toLowerCase()
      const sigLow = sym.signature.toLowerCase()
      let score = 0
      let matched = 0
      for (const t of terms) {
        if (nameLow === t) {
          score += 12
          matched++
        } else if (nameLow.startsWith(t)) {
          score += 8
          matched++
        } else if (nameLow.includes(t)) {
          score += 5
          matched++
        } else if (sigLow.includes(t)) {
          score += 2
          matched++
        } else if (relLow.includes(t)) {
          score += 1.5
          matched++
        }
      }
      if (!matched) continue
      if (matched === terms.length) score += 4
      if (sym.exported) score += 1
      hits.push({ path: f.rel, name: sym.name, kind: sym.kind, line: sym.line, signature: sym.signature, score })
    }
  }
  hits.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path) || a.line - b.line)
  return hits.slice(0, limit)
}
