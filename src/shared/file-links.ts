const FILE_EXTS = new Set(
  'ts tsx js jsx mjs cjs json jsonc md mdx txt py rb go rs java kt kts swift c h cc cpp hpp cs php html htm css scss sass less vue svelte astro yml yaml toml ini cfg conf env sh bash zsh ps1 bat cmd sql graphql gql proto xml svg png jpg jpeg gif webp ico csv tsv lock gradle dart lua r ex exs erl hs ml scala tf prisma dockerfile gitignore editorconfig'.split(' ')
)

const SEGMENT = /^[\w.@()+\-[\]~#%=, ]+$/

export function filePathIn(raw: string, spaces = false): string | null {
  let s = raw.trim()
  if (!s || s.length > 260 || /[\n\t]/.test(s) || (!spaces && !/^file:\/\//i.test(s) && /\s/.test(s)) ||(/^[a-z][a-z0-9+.-]*:\/\//i.test(s) && !/^file:\/\//i.test(s))) return null
  if (/^file:\/\//i.test(s)) {
    try {
      s = decodeURIComponent(new URL(s).pathname).replace(/^\/([A-Za-z]:)/, '$1')
    } catch {
      return null
    }
  }
  s = s.replace(/(?::\d+){1,2}$/, '').replace(/#L\d+(?:-L?\d+)?$/, '')
  const drive = /^[A-Za-z]:[\\/]/.test(s)
  const body = drive ? s.slice(3) : s.replace(/^~?[\\/]/, '').replace(/^(?:\.{1,2}[\\/])+/, '')
  const parts = body.split(/[\\/]/).filter(Boolean)
  if (!parts.length || !parts.every((p) => SEGMENT.test(p) && p !== '.' && p !== '..')) return null
  const last = parts[parts.length - 1]
  const ext = last.includes('.') ? last.slice(last.lastIndexOf('.') + 1).toLowerCase() : last.toLowerCase()
  const hasFolder = parts.length > 1 || drive || /^(?:\.{1,2}|~)?[\\/]/.test(s)
  if (!hasFolder && !FILE_EXTS.has(ext) && !/^\.[\w-]+$/.test(last)) return null
  if (/^[\d.]+$/.test(last)) return null
  return s
}

export function relativeTo(root: string | null, path: string): string | null {
  const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '')
  const p = norm(path)
  const absolute = /^[A-Za-z]:\//.test(p) || p.startsWith('/') || p.startsWith('~/')
  if (!absolute) {
    const rel = p.replace(/^(?:\.\/)+/, '')
    return rel.startsWith('../') ? null : rel || null
  }
  if (!root) return null
  const r = norm(root)
  const windows = /^[A-Za-z]:\//.test(r)
  const [a, b] = windows ? [p.toLowerCase(), r.toLowerCase()] : [p, r]
  if (a === b) return null
  return a.startsWith(`${b}/`) ? p.slice(r.length + 1) : null
}
