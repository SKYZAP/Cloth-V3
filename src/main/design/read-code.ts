import { readFile, readdir, stat } from 'node:fs/promises'
import { basename, extname, join, relative, sep } from 'node:path'
import { warned } from '@shared/failures'
import { FONT_CHOICES, hexToOklch, isHex, normalizeHex, oklchToHex, sanitizeDesign, type CodeLook, type DesignInput } from '@shared/design'

const STYLE = new Set(['.css', '.scss', '.sass', '.less', '.pcss'])
const MARKUP = new Set(['.html', '.htm', '.vue', '.svelte', '.astro', '.tsx', '.jsx'])
const SKIP = new Set(['node_modules', 'dist', 'build', 'out', 'coverage', 'vendor', 'target', '__pycache__', 'venv', 'public', 'fixtures', '__tests__', 'test', 'tests'])
const CONFIG = /^(tailwind\.config|theme|tokens|colou?rs|design-tokens|_variables|variables)\.(js|cjs|mjs|ts|json)$/i
const MAX_FILES = 400
const MAX_BYTES = 600_000
const MAX_WALK = 20_000

export interface CodeFile {
  path: string
  text: string
}

type Side = 'light' | 'dark'

interface Named {
  name: string
  hex: string
  side: Side
  file: string
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n))
const byte = (n: number) => Math.round(clamp(n, 0, 255)).toString(16).padStart(2, '0')

function hslToHex(h: number, s: number, l: number): string {
  const a = s * Math.min(l, 1 - l)
  const f = (n: number) => {
    const k = (n + h / 30) % 12
    return byte((l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))) * 255)
  }
  return `#${f(0)}${f(8)}${f(4)}`
}

export function colorToHex(value: string): string | null {
  const v = value.trim().replace(/\s*!important$/i, '')
  if (/^#/.test(v)) {
    if (/^#[0-9a-f]{8}$/i.test(v)) return v.toLowerCase().endsWith('ff') ? normalizeHex(v.slice(0, 7)) : null
    return isHex(v) ? normalizeHex(v) : null
  }
  const nums = (body: string) => body.replace(/\//g, ' ').split(/[\s,]+/).filter(Boolean)
  const scaled = (raw: string, full: number) => (raw.endsWith('%') ? (parseFloat(raw) / 100) * full : parseFloat(raw))
  const opaque = (parts: string[]) => parts.length < 4 || scaled(parts[3], 1) >= 0.99
  const call = /^(rgba?|hsla?|oklch)\(([^()]*)\)$/i.exec(v)
  const parts = nums(call ? call[2] : v)
  const kind = call ? call[1].toLowerCase() : /^-?[\d.]+(deg)?\s+[\d.]+%\s+[\d.]+%$/.test(v) ? 'hsl' : ''
  if (!kind || parts.length < 3 || !opaque(parts) || parts.slice(0, 3).some((p) => !Number.isFinite(parseFloat(p)))) return null
  if (kind.startsWith('rgb')) return `#${byte(scaled(parts[0], 255))}${byte(scaled(parts[1], 255))}${byte(scaled(parts[2], 255))}`
  if (kind.startsWith('hsl')) return hslToHex((((parseFloat(parts[0]) % 360) + 360) % 360), clamp(parseFloat(parts[1]) / 100, 0, 1), clamp(parseFloat(parts[2]) / 100, 0, 1))
  return oklchToHex({ l: clamp(scaled(parts[0], 1), 0, 1), c: clamp(scaled(parts[1], 0.4), 0, 0.4), h: parseFloat(parts[2]) || 0 })
}

function sideOf(selector: string): Side {
  return /\.dark\b|data-(theme|mode)=["']?dark|prefers-color-scheme:\s*dark|\.theme-dark\b/i.test(selector) ? 'dark' : 'light'
}

function declarations(css: string): { selector: string; prop: string; value: string }[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/^\s*\/\/.*$/gm, ' ')
  const out: { selector: string; prop: string; value: string }[] = []
  const stack: string[] = []
  let buf = ''
  let depth = 0
  const flush = () => {
    const m = /^\s*([$@]?[\w-]+)\s*:\s*([\s\S]+)$/.exec(buf)
    if (m) out.push({ selector: stack.join(' '), prop: m[1], value: m[2].trim() })
    buf = ''
  }
  for (const ch of text) {
    if (ch === '(') depth++
    if (ch === ')') depth = Math.max(0, depth - 1)
    if (depth === 0 && ch === '{') {
      stack.push(buf.trim())
      buf = ''
    } else if (depth === 0 && ch === '}') {
      flush()
      stack.pop()
    } else if (depth === 0 && ch === ';') flush()
    else buf += ch
  }
  flush()
  return out
}

function configColors(text: string): { name: string; value: string }[] {
  const out: { name: string; value: string }[] = []
  const path: string[] = []
  const token = /(['"]?)([\w-]+)\1\s*:\s*(?:(\{)|(['"`])([^'"`\n]+)\4)|(\})/g
  for (const m of text.matchAll(token)) {
    if (m[6]) path.pop()
    else if (m[3]) path.push(m[2])
    else out.push({ name: [...path, m[2]].filter((p) => !/^(DEFAULT|theme|extend|colors?|default|module|value)$/i.test(p)).join('-') || m[2], value: m[5] })
  }
  return out
}

const clean = (name: string) => name.replace(/^[-$@]+/, '').replace(/^(color|clr|c|theme|tw|app|md-sys-color)-/i, '').toLowerCase()

const ROLE: Record<'brand' | 'accent' | 'success' | 'warning' | 'danger' | 'background' | 'text', RegExp[]> = {
  brand: [/^(brand|primary)$/, /^(brand|primary)-?(500|600|default|main|base)$/, /^(brand|primary)/],
  accent: [/^(accent|secondary|highlight)$/, /^(accent|secondary|highlight)-?(500|600|default|main|base)$/],
  success: [/^(success|positive|ok|green)$/, /^(success|positive)-?(500|600|default|main|base)$/],
  warning: [/^(warning|warn|caution|amber)$/, /^(warning|warn)-?(500|600|default|main|base)$/],
  danger: [/^(danger|error|destructive|negative|red)$/, /^(danger|error|destructive)-?(500|600|default|main|base)$/],
  background: [/^(background|bg|page|canvas|surface)$/, /^(background|bg)-?(default|base|page|primary)$/],
  text: [/^(foreground|fg|text|ink)$/, /^(text|foreground|fg)-?(default|base|primary|main)$/]
}
const NOT_A_FILL = /(foreground|text|contrast|on-|border|ring|hover|active|muted|soft|subtle|light|dark|fg)$/

function pickNamed(colors: Named[], role: keyof typeof ROLE, side?: Side): Named | null {
  for (const re of ROLE[role]) {
    const hit = colors.find((c) => (!side || c.side === side) && re.test(c.name) && (role === 'text' || !NOT_A_FILL.test(c.name.replace(re, ''))))
    if (hit) return hit
  }
  return null
}

const GENERIC = /^(inherit|initial|unset|serif|sans-serif|monospace|cursive|system-ui|ui-[\w-]+|-apple-system|blinkmacsystemfont|segoe ui|helvetica( neue)?|arial|roboto|apple color emoji|segoe ui emoji|noto color emoji|menlo|monaco|consolas|courier( new)?|sfmono-regular|liberation mono|times( new roman)?|georgia)$/i
const MONO = /mono|code|courier|consol/i

function fontNames(value: string): string[] {
  return value
    .split(',')
    .map((f) => f.trim().replace(/^['"]|['"]$/g, '').replace(/ Variable$/i, '').trim())
    .filter((f) => /^[A-Za-z][\w .-]{1,40}$/.test(f) && !GENERIC.test(f))
}

const px = (value: string): number | null => {
  const m = /^([\d.]+)(px|rem|em)?$/.exec(value.trim())
  if (!m) return null
  const n = parseFloat(m[1]) * (m[2] && m[2] !== 'px' ? 16 : 1)
  return Number.isFinite(n) ? n : null
}

export function readLook(files: CodeFile[], name = 'Your app'): CodeLook {
  const named: Named[] = []
  const counts = new Map<string, number>()
  const fonts = new Map<string, number>()
  const headings = new Map<string, number>()
  const radii = new Map<number, number>()
  const used = new Set<string>()
  let baseSize: number | null = null
  let radiusVar: number | null = null
  const count = <K,>(map: Map<K, number>, key: K, by = 1) => map.set(key, (map.get(key) ?? 0) + by)

  for (const f of files) {
    const ext = extname(f.path).toLowerCase()
    const blocks = STYLE.has(ext) ? [f.text] : [...f.text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1])
    for (const css of blocks) {
      for (const d of declarations(css)) {
        const isVar = /^(--|\$|@)/.test(d.prop)
        const hex = colorToHex(d.value)
        if (hex && (isVar || !/^-?[\d.]+(deg)?\s/.test(d.value))) {
          if (isVar) named.push({ name: clean(d.prop), hex, side: sideOf(d.selector), file: f.path })
          count(counts, hex)
          used.add(f.path)
        } else for (const m of d.value.matchAll(/#[0-9a-f]{6}\b|#[0-9a-f]{3}\b|rgba?\([^()]*\)/gi)) {
          const inner = colorToHex(m[0])
          if (inner) count(counts, inner)
        }
        if (/^font-family$/i.test(d.prop) || (isVar && /font/i.test(d.prop) && !/size|weight|feature|leading/i.test(d.prop))) {
          for (const font of fontNames(d.value).slice(0, 1)) {
            const heading = /\bh[1-3]\b|heading|title|display/i.test(`${d.selector} ${d.prop}`)
            count(heading ? headings : fonts, font, /\b(body|html|:root)\b/.test(d.selector) ? 5 : 1)
            used.add(f.path)
          }
        }
        if (/^(--radius(-(md|default|base))?|\$(border-)?radius)$/i.test(d.prop)) radiusVar ??= px(d.value)
        else if (/^border-radius$/i.test(d.prop)) {
          const r = px(d.value)
          if (r !== null && r < 40) count(radii, Math.round(r))
        }
        if (/^font-size$/i.test(d.prop) && /(^|[\s,])(html|body|:root)\s*$/.test(d.selector)) baseSize ??= px(d.value)
      }
    }
    if (CONFIG.test(basename(f.path))) {
      for (const c of configColors(f.text)) {
        const hex = colorToHex(c.value)
        if (!hex) continue
        named.push({ name: clean(c.name), hex, side: 'light', file: f.path })
        count(counts, hex)
        used.add(f.path)
      }
    }
    for (const m of f.text.matchAll(/fonts\.googleapis\.com\/css2?\?([^"')\s]+)/g)) {
      for (const fam of m[1].matchAll(/family=([^:&]+)/g)) {
        count(fonts, decodeURIComponent(fam[1].replace(/\+/g, ' ')), 2)
        used.add(f.path)
      }
    }
    const next = /import\s*\{([^}]+)\}\s*from\s*['"]next\/font\/google['"]/.exec(f.text)
    if (next) {
      for (const fam of next[1].split(',')) {
        const font = fam.trim().split(/\s+as\s+/)[0].replace(/_/g, ' ')
        if (font) count(fonts, font, 3)
      }
      used.add(f.path)
    }
  }

  const vivid = [...counts].filter(([hex]) => {
    const { c, l } = hexToOklch(hex)
    return c >= 0.07 && l > 0.25 && l < 0.92
  }).sort((a, b) => b[1] - a[1])
  const brand = pickNamed(named, 'brand')?.hex ?? vivid[0]?.[0] ?? null
  const namedAccent = pickNamed(named, 'accent')?.hex ?? null
  const accent = namedAccent && namedAccent !== brand && hexToOklch(namedAccent).c >= 0.05 ? namedAccent : null
  const bg = { light: pickNamed(named, 'background', 'light')?.hex ?? null, dark: pickNamed(named, 'background', 'dark')?.hex ?? null }
  const ink = { light: pickNamed(named, 'text', 'light')?.hex ?? null, dark: pickNamed(named, 'text', 'dark')?.hex ?? null }
  if (bg.light && !bg.dark && hexToOklch(bg.light).l < 0.4) {
    bg.dark = bg.light
    ink.dark = ink.light
    bg.light = null
    ink.light = null
  }
  const top = (map: Map<string, number>, ok: (n: string) => boolean) => [...map].filter(([n]) => ok(n)).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null
  const sans = top(fonts, (n) => !MONO.test(n))
  const mono = top(fonts, (n) => MONO.test(n))
  const heading = top(headings, (n) => !MONO.test(n))
  const radius = radiusVar ?? [...radii].filter(([r]) => r > 0).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null
  const side = (s: Side) => ({ ...(bg[s] ? { background: bg[s]! } : {}), ...(ink[s] ? { text: ink[s]! } : {}) })

  const patch: Partial<DesignInput> = {
    ...(brand ? { brand, pinBrand: true } : {}),
    accent,
    ...(['success', 'warning', 'danger'] as const).reduce<Partial<DesignInput>>((out, role) => {
      const hit = pickNamed(named, role)
      return hit && hexToOklch(hit.hex).c >= 0.05 ? { ...out, [role]: hit.hex } : out
    }, {}),
    mode: bg.light && bg.dark ? 'both' : bg.dark ? 'dark' : bg.light ? 'light' : 'both',
    ...(sans ? { fontSans: sans, fontHeading: heading ?? sans } : heading ? { fontHeading: heading } : {}),
    ...(mono ? { fontMono: mono } : {}),
    ...(baseSize && baseSize >= 12 && baseSize <= 20 ? { baseSize } : {}),
    ...(radius !== null ? { radius } : {}),
    overrides: { light: side('light'), dark: side('dark') }
  }
  const colors = [...new Set([brand, accent, bg.light, bg.dark, ink.light, ink.dark, ...vivid.map(([hex]) => hex)].filter((c): c is string => !!c))].slice(0, 8)
  const foundFonts = [...new Set([sans, heading, mono].filter((f): f is string => !!f))]
  return {
    name,
    input: sanitizeDesign(patch),
    found: { colors, fonts: foundFonts, unknownFonts: foundFonts.filter((f) => !Object.values(FONT_CHOICES).some((l) => l.includes(f))), radius, files: [...used].slice(0, 12), fileCount: used.size }
  }
}

async function lookFiles(root: string): Promise<CodeFile[]> {
  const found: { path: string; rank: number }[] = []
  let walked = 0
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth > 8 || walked > MAX_WALK) return
    for (const e of await readdir(dir, { withFileTypes: true }).catch(warned(`reading ${dir}`, []))) {
      if (++walked > MAX_WALK) return
      if (e.isDirectory()) {
        if (!SKIP.has(e.name) && !e.name.startsWith('.')) await walk(join(dir, e.name), depth + 1)
        continue
      }
      const ext = extname(e.name).toLowerCase()
      if (!e.isFile() || /\.min\.css$/i.test(e.name)) continue
      if (CONFIG.test(e.name)) found.push({ path: join(dir, e.name), rank: 0 })
      else if (STYLE.has(ext)) found.push({ path: join(dir, e.name), rank: /global|app|index|main|theme|token|variable|style/i.test(e.name) ? 1 : 2 })
      else if (MARKUP.has(ext)) found.push({ path: join(dir, e.name), rank: /layout|_document|index|app/i.test(e.name) ? 3 : 4 })
    }
  }
  await walk(root, 0)
  const out: CodeFile[] = []
  for (const f of found.sort((a, b) => a.rank - b.rank || a.path.length - b.path.length).slice(0, MAX_FILES)) {
    if ((await stat(f.path)).size > MAX_BYTES) continue
    out.push({ path: relative(root, f.path).split(sep).join('/'), text: await readFile(f.path, 'utf8') })
  }
  return out
}

export async function readLookFromFolder(folder: string): Promise<CodeLook> {
  const look = readLook(await lookFiles(folder), basename(folder))
  if (!look.found.colors.length && !look.found.fonts.length) throw new Error('No colours or fonts were found in that folder. Choose the folder that holds your app’s styles.')
  return look
}
