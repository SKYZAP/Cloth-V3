export interface LintProblem {
  rule: 'layers/no-main-import' | 'layers/no-node-in-ui' | 'types/no-any' | 'types/no-ts-ignore'
  /** Counted from 1. */
  line: number
  /** Counted from 1. */
  column: number
  message: string
}

export function lintSource(file: string, text: string): LintProblem[]
