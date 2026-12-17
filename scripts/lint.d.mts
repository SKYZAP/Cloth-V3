export type LintRule =
  | 'layers/no-main-import'
  | 'layers/no-node-in-ui'
  | 'types/no-any'
  | 'types/no-ts-ignore'
  | 'style/no-comments'
  | 'helpers/no-copies'
  | 'size/max-lines'
  | 'errors/no-swallow'
  | 'types/no-double-cast'
  | 'react/no-use-effect'
  | 'tests/no-fixed-sleep'

export interface LintProblem {
  rule: LintRule
  line: number
  column: number
  message: string
}

export type Limits = Partial<Record<LintRule, Record<string, number>>>

export const MAX_LINES: number

export const SHARED_HELPERS: Record<string, { home: string; from: string }>

export function loadLimits(): Limits

export function counts(file: string, text: string): Partial<Record<LintRule, number>>

export function lintSource(file: string, text: string, limits?: Limits): LintProblem[]

export function staleLimits(limits: Limits, measured: Limits): Partial<Record<LintRule, Record<string, number | null>>>
