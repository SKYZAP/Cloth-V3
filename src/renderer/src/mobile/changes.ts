import type { ToolTrace } from '@shared/types'

export interface ReviewFile {
  path: string
  name: string
  folder: string
  isNew: boolean
  added: number
  removed: number
  undone: boolean
  diffs: string[]
}

export interface Review {
  files: ReviewFile[]
  added: number
  removed: number
  undoable: string[]
}

export function reviewOf(traces: Pick<ToolTrace, 'id' | 'changes'>[]): Review {
  const byPath = new Map<string, ReviewFile>()
  for (const trace of traces) {
    for (const change of trace.changes ?? []) {
      const parts = change.path.split(/[\\/]/)
      const file = byPath.get(change.path) ?? {
        path: change.path,
        name: parts.at(-1) || change.path,
        folder: parts.slice(0, -1).join('/'),
        isNew: change.kind === 'create',
        added: 0,
        removed: 0,
        undone: true,
        diffs: []
      }
      file.added += change.added ?? 0
      file.removed += change.removed ?? 0
      file.undone &&= !!change.undone
      if (change.diff) file.diffs.push(change.diff)
      byPath.set(change.path, file)
    }
  }
  const files = [...byPath.values()]
  return {
    files,
    added: files.reduce((n, f) => n + f.added, 0),
    removed: files.reduce((n, f) => n + f.removed, 0),
    undoable: traces.filter((t) => t.changes?.some((c) => !c.undone)).map((t) => t.id).reverse()
  }
}
