import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { TicketChange } from '@shared/boards'
import { absent } from '@shared/failures'
import { makeDiff } from '../agent/workspace'
import { git } from '../panel/git'
import { changesIn, type Snapshot } from './copy'

const MAX_FILES = 200
const MAX_LINES = 1500
const isDoc = (path: string) => /^(docs\/|GLOSSARY)/.test(path)

const order = (list: TicketChange[]) => list.sort((a, b) => Number(isDoc(a.path)) - Number(isDoc(b.path)) || a.path.localeCompare(b.path)).slice(0, MAX_FILES)

export function splitDiff(text: string): TicketChange[] {
  return text
    .split(/^(?=diff --git )/m)
    .filter((part) => part.startsWith('diff --git '))
    .map((part) => {
      const lines = part.replace(/\r?\n$/, '').split('\n')
      const hunks = lines.findIndex((l) => l.startsWith('@@'))
      const head = hunks < 0 ? lines : lines.slice(0, hunks)
      const name = (mark: string) => head.find((l) => l.startsWith(`${mark} `))?.slice(4).replace(/\t$/, '')
      const after = name('+++')
      const before = name('---')
      const path = after && after !== '/dev/null' ? after.replace(/^b\//, '') : before && before !== '/dev/null' ? before.replace(/^a\//, '') : (/ b\/(.+)$/.exec(lines[0])?.[1] ?? lines[0])
      const body = hunks < 0 ? [] : lines.slice(hunks)
      return {
        path,
        status: head.some((l) => l.startsWith('new file')) ? ('added' as const) : head.some((l) => l.startsWith('deleted file')) ? ('removed' as const) : ('changed' as const),
        diff: [...head.filter((l) => /^(---|\+\+\+|Binary) /.test(l)), ...body.slice(0, MAX_LINES)].join('\n'),
        added: body.filter((l) => l.startsWith('+')).length,
        removed: body.filter((l) => l.startsWith('-')).length
      }
    })
}

export async function gitChanges(cwd: string, base: string, branch?: string): Promise<TicketChange[]> {
  if (!branch) await git(cwd, ['add', '-A', '-N'])
  const r = await git(cwd, ['-c', 'core.quotepath=false', 'diff', '--no-color', '--no-ext-diff', '--no-renames', branch ? `${base}...${branch}` : base], { timeoutMs: 60_000 })
  if (r.code !== 0) throw new Error(r.stderr.trim() || 'git could not compare the changes')
  return order(splitDiff(r.stdout))
}

export async function copyChanges(dir: string, repo: string, snap: Snapshot): Promise<TicketChange[]> {
  const found = await changesIn(dir, snap)
  const read = (root: string, rel: string) => readFile(join(root, ...rel.split('/')), 'utf8').catch(absent(''))
  const one = async (path: string, status: TicketChange['status']): Promise<TicketChange> => ({
    path,
    status,
    ...makeDiff(path, status === 'added' ? null : await read(repo, path), status === 'removed' ? '' : await read(dir, path))
  })
  const all = [...found.changed.map((p) => one(p, 'changed')), ...found.added.map((p) => one(p, 'added')), ...found.removed.map((p) => one(p, 'removed'))]
  return order(await Promise.all(all.slice(0, MAX_FILES * 2)))
}
