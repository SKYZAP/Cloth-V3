/*
 * Merge confidence results (main/agent/merge-confidence.ts), shared so chat and the board can show
 * every point the score lost.
 */

export interface MergeSignal {
  key: 'size' | 'spread' | 'legacy' | 'blast' | 'tests' | 'ci' | 'risky' | 'spec' | 'review' | 'revert'
  label: string
  /** What was measured, in a sentence. */
  detail: string
  /** Points taken off the score (0 when it's fine). */
  penalty: number
}

export interface MergeConfidence {
  score: number
  verdict: 'high' | 'medium' | 'low'
  /** What was compared, e.g. "main...HEAD and uncommitted work" or "PR #12". */
  subject: string
  summary: { files: number; added: number; removed: number; commits: number }
  signals: MergeSignal[]
}
