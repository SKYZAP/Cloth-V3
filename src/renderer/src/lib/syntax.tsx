import { Fragment, type ReactNode } from 'react'

const KEYWORDS = new Set([
  'async', 'await', 'break', 'case', 'catch', 'class', 'const', 'continue', 'def', 'default', 'defer', 'delete',
  'do', 'elif', 'else', 'enum', 'export', 'extends', 'finally', 'fn', 'for', 'from', 'func', 'function', 'go',
  'if', 'impl', 'import', 'in', 'interface', 'let', 'match', 'mut', 'new', 'of', 'package', 'private', 'protected',
  'pub', 'public', 'raise', 'readonly', 'return', 'select', 'static', 'struct', 'super', 'switch', 'this', 'throw',
  'trait', 'try', 'type', 'typeof', 'use', 'var', 'void', 'while', 'with', 'yield'
])

const LITERALS = new Set(['true', 'false', 'null', 'undefined', 'None', 'True', 'False', 'nil', 'NaN', 'Infinity'])

const TOKEN_RE = /(\/\/.*$|#(?!!\[).*$|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b|\b[A-Za-z_$][\w$]*\b)/gm

/** Lightweight syntax tokenizer using Cloth's dark palette (zero WASM/grammar overhead). */
export function highlightCode(line: string, lang?: string): ReactNode {
  if (!line || line.length > 800 || lang === 'text' || lang === 'txt' || lang === 'plain') return line
  TOKEN_RE.lastIndex = 0
  const out: ReactNode[] = []
  let last = 0
  let m: RegExpExecArray | null
  let k = 0
  while ((m = TOKEN_RE.exec(line)) !== null) {
    if (m.index > last) out.push(<Fragment key={k++}>{line.slice(last, m.index)}</Fragment>)
    const tok = m[0]
    if (tok.startsWith('//') || tok.startsWith('/*') || (tok.startsWith('#') && (!lang || /^(py|python|sh|bash|zsh|yaml|yml|toml|ruby|rb|dockerfile|makefile)$/i.test(lang)))) {
      out.push(<span key={k++} className="text-dim italic">{tok}</span>)
    } else if (tok.startsWith('"') || tok.startsWith("'") || tok.startsWith('`')) {
      out.push(<span key={k++} className="text-[#9fd4a4]">{tok}</span>)
    } else if (/^\d/.test(tok) || LITERALS.has(tok)) {
      out.push(<span key={k++} className="text-[#e0a43a]">{tok}</span>)
    } else if (KEYWORDS.has(tok)) {
      out.push(<span key={k++} className="text-[#eb6f84]">{tok}</span>)
    } else if (/^[A-Z][A-Za-z0-9_]*$/.test(tok)) {
      out.push(<span key={k++} className="text-[#8cb4f8]">{tok}</span>)
    } else {
      out.push(<Fragment key={k++}>{tok}</Fragment>)
    }
    last = m.index + tok.length
  }
  if (last === 0) return line
  if (last < line.length) out.push(<Fragment key={k++}>{line.slice(last)}</Fragment>)
  return out
}

export { diffLineWords, type WordDiffPart } from '@shared/word-diff'
