export const START: string

export interface FileChange {
  path: string
  added: number
  removed: number
}

export interface Quality {
  codeLines: number
  testLines: number
  docLines: number
  comments: number
  emptyCatch: number
  any: number
  doubleCasts: number
  tsIgnore: number
  fixedSleeps: number
  largestFile: number
  slop: number
}

export function markStart(dir: string): void

export function changes(dir: string, base?: string): { patch: string; numstat: FileChange[] }

export function addedLines(patch: string): Map<string, string[]>

export function kind(path: string): 'code' | 'test' | 'doc' | 'other'

export function quality(patch: string, linesOf?: (path: string) => number): Quality

export function fileLines(dir: string): (path: string) => number
