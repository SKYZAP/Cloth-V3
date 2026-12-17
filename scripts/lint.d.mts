export interface LintProblem {
  rule: 'layers/no-main-import' | 'layers/no-node-in-ui' | 'types/no-any' | 'types/no-ts-ignore' | 'style/no-comments' | 'size/max-lines'
  /** Counted from 1. */
  line: number
  /** Counted from 1. */
  column: number
  message: string
}

export const MAX_LINES: number

export function lintSource(file: string, text: string, sizes?: Record<string, number>): LintProblem[]

export function staleCeilings(sizes: Record<string, number>, counts: Record<string, number | undefined>): Record<string, number | null>
