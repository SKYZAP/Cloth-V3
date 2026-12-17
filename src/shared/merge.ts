export interface MergeSignal {
  key: 'size' | 'spread' | 'legacy' | 'blast' | 'tests' | 'ci' | 'risky' | 'spec' | 'review' | 'revert'
  label: string
  detail: string
  penalty: number
}

export interface MergeConfidence {
  score: number
  verdict: 'high' | 'medium' | 'low'
  subject: string
  summary: { files: number; added: number; removed: number; commits: number }
  signals: MergeSignal[]
}
