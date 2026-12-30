import { applyPatch, parsePatch, reversePatch } from 'diff'

export interface FilePatch {
  path: string
  created: boolean
  cut: boolean
  text: string
}

const EMPTY_SIDE = /^@@ -(\d+(?:,\d+)?) \+(\d+(?:,\d+)?) @@/
const standard = (line: string) => line.replace(EMPTY_SIDE, (_all, a: string, b: string) => `@@ -${a.replace(/^\d+,0$/, '0,0')} +${b.replace(/^\d+,0$/, '0,0')} @@`)
const HUNK = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/

export function splitPatches(diff: string): FilePatch[] {
  const lines = diff.split('\n')
  const out: FilePatch[] = []
  let left = 0
  let right = 0
  let from = -1
  const close = (to: number) => {
    if (from < 0) return
    const own = lines.slice(from, to)
    out.push({ path: own[1].slice(4).replace(/^b\//, ''), created: own[0] === '--- /dev/null', cut: left > 0 || right > 0 || own.some((l) => /^… \d+ more diff lines$/.test(l)), text: `${own.join('\n')}\n` })
    left = right = 0
  }
  lines.forEach((line, i) => {
    if (left > 0 || right > 0) {
      if (line.startsWith('-')) left--
      else if (line.startsWith('+')) right--
      else if (line.startsWith(' ') || line === '') {
        left--
        right--
      }
      return
    }
    const hunk = HUNK.exec(line)
    if (hunk) {
      lines[i] = standard(line)
      left = Number(hunk[1] ?? 1)
      right = Number(hunk[2] ?? 1)
    } else if (line.startsWith('--- ') && lines[i + 1]?.startsWith('+++ ')) {
      close(i)
      from = i
    }
  })
  close(lines.length)
  return out
}

const change = (text: string, patch: FilePatch, back: boolean): string | null => {
  if (patch.cut) return null
  const [parsed] = parsePatch(patch.text)
  if (!parsed) return null
  const crlf = text.includes('\r\n')
  const out = applyPatch(text.replace(/\r\n/g, '\n'), back ? reversePatch(parsed) : parsed)
  if (out === false) return null
  return crlf ? out.replace(/\n/g, '\r\n') : out
}

export function withPatch(before: string, patch: FilePatch): string | null {
  return change(before, patch, false)
}

export function withoutPatches(now: string, patches: FilePatch[]): string | null {
  let text: string | null = now
  for (const p of [...patches].reverse()) text = text === null ? null : change(text, p, true)
  return text
}
