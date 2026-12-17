export interface Commit {
  hash: string
  subject: string
  body: string
  files: string[]
}

export function untestedFixes(commits: Commit[]): Commit[]
