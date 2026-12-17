export interface Chunk {
  headingPath: string
  text: string
}

export interface ChunkOptions {
  size: number
  overlap: number
  code?: boolean
}

interface Section {
  level: number
  title: string
  path: string[]
  body: string
  children: Section[]
}

export function chunkText(input: string, opts: ChunkOptions): Chunk[] {
  const text = input.replace(/\r\n?/g, '\n').trim()
  if (!text) return []
  const out: Chunk[] = []
  const push = (path: string[], body: string) => {
    if (body.trim()) out.push({ headingPath: path.join(' › '), text: body.trim() })
  }
  if (opts.code) {
    for (const body of pack(splitBlocks(text), opts)) push([], body)
    return out
  }
  emit(parseTree(text), opts, push)
  return out
}

function parseTree(text: string): Section {
  const root: Section = { level: 0, title: '', path: [], body: '', children: [] }
  const stack: Section[] = [root]
  let lines: string[] = []
  let inFence = false
  const flush = () => {
    stack[stack.length - 1].body = lines.join('\n').trim()
    lines = []
  }
  for (const line of text.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence
    const m = !inFence && /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line)
    if (!m) {
      lines.push(line)
      continue
    }
    flush()
    const level = m[1].length
    while (stack.length > 1 && stack[stack.length - 1].level >= level) stack.pop()
    const parent = stack[stack.length - 1]
    const title = cleanHeading(m[2])
    const section: Section = { level, title, path: [...parent.path, title], body: '', children: [] }
    parent.children.push(section)
    stack.push(section)
  }
  flush()
  return root
}

const inner = (s: Section): string => [s.body, ...s.children.map(withHeading)].filter(Boolean).join('\n\n')
const withHeading = (s: Section): string => `${'#'.repeat(s.level)} ${s.title}\n\n${inner(s)}`.trim()

function emit(s: Section, opts: ChunkOptions, push: (path: string[], body: string) => void): void {
  if (!s.body && s.children.length === 1) return emit(s.children[0], opts, push)
  const whole = inner(s)
  const named = (sections: Section[]): string[] => (sections.length > 1 ? [...s.path, sections.map((c) => c.title).join(' / ')] : s.path)
  if (whole.length <= opts.size) return push(s.body ? s.path : named(s.children), whole)
  type Unit = { text: string; child?: Section }
  const units: Unit[] = [...(s.body ? [{ text: s.body }] : []), ...s.children.map((c) => ({ text: withHeading(c), child: c }))]
  let group: Unit[] = []
  let len = 0
  const flush = () => {
    if (group.length === 1 && group[0].child) emit(group[0].child, opts, push)
    else if (group.length) push(group.every((u) => u.child) ? named(group.map((u) => u.child!)) : s.path, group.map((u) => u.text).join('\n\n'))
    group = []
    len = 0
  }
  for (const u of units) {
    if (u.text.length > opts.size) {
      flush()
      if (u.child) emit(u.child, opts, push)
      else for (const body of pack(splitBlocks(u.text), opts)) push(s.path, body)
      continue
    }
    if (group.length && len + 2 + u.text.length > opts.size) flush()
    len += (group.length ? 2 : 0) + u.text.length
    group.push(u)
  }
  flush()
}

function splitBlocks(text: string): string[] {
  const blocks: string[] = []
  let buf: string[] = []
  let inFence = false
  for (const line of text.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence
    if (!inFence && line.trim() === '') {
      if (buf.length) blocks.push(buf.join('\n'))
      buf = []
    } else {
      buf.push(line)
    }
  }
  if (buf.length) blocks.push(buf.join('\n'))
  return blocks
}

function pack(blocks: string[], { size, overlap }: ChunkOptions): string[] {
  const pieces = blocks.flatMap((b) => (b.length <= size ? [b] : isTable(b) ? splitTable(b, size) : hardSplit(b, size)))
  const out: string[] = []
  let cur: string[] = []
  let len = 0
  for (const piece of pieces) {
    if (len + piece.length > size && cur.length) {
      out.push(cur.join('\n\n'))
      const carry: string[] = []
      let carried = 0
      for (let i = cur.length - 1; i >= 0 && carried + cur[i].length <= overlap; i--) {
        carry.unshift(cur[i])
        carried += cur[i].length
      }
      cur = carry
      len = carried
    }
    cur.push(piece)
    len += piece.length + 2
  }
  if (cur.length) out.push(cur.join('\n\n'))
  return out
}

const isTable = (block: string): boolean => /^\s*\|.*\|\s*\n\s*\|?\s*:?-{3,}/.test(block)

function splitTable(block: string, size: number): string[] {
  const [head, sep, ...rows] = block.split('\n')
  const top = `${head}\n${sep}`
  const out: string[] = []
  let cur = top
  for (const row of rows) {
    if (cur !== top && cur.length + 1 + row.length > size) {
      out.push(cur)
      cur = top
    }
    cur += `\n${row}`
  }
  if (cur !== top) out.push(cur)
  return out
}

function hardSplit(block: string, size: number): string[] {
  const units = block.includes('\n') ? block.split('\n') : block.split(/(?<=[.!?])\s+/)
  const out: string[] = []
  let cur = ''
  for (const unit of units) {
    if (unit.length > size) {
      if (cur) out.push(cur)
      cur = ''
      for (let i = 0; i < unit.length; i += size) out.push(unit.slice(i, i + size))
      continue
    }
    const joined = cur ? `${cur}${block.includes('\n') ? '\n' : ' '}${unit}` : unit
    if (joined.length > size) {
      out.push(cur)
      cur = unit
    } else {
      cur = joined
    }
  }
  if (cur) out.push(cur)
  return out
}

export function cleanHeading(raw: string): string {
  return raw
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_`]/g, '')
    .replace(/\s*#+\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim()
}
