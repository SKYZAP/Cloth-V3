export interface TerminalInfo {
  id: string
  sessionId: string
  title: string
  cwd: string
  container: boolean
  running: boolean
  exitCode: number | null
  background?: boolean
  command?: string
}

export type TerminalEvent = { type: 'data'; id: string; data: string } | { type: 'exit'; id: string; code: number | null } | { type: 'opened'; terminal: TerminalInfo } | { type: 'closed'; id: string; sessionId: string }

export interface WorkspaceEntry {
  name: string
  path: string
  dir: boolean
  size: number
  ignored: boolean
}

export interface WorkspaceFile {
  path: string
  size: number
  kind: 'text' | 'image' | 'binary'
  text?: string
  truncated?: boolean
  mimeType?: string
  data?: string
}

export interface WorkspaceRoot {
  path: string | null
  container: boolean
  folder: string | null
}

export interface GitFile {
  path: string
  from?: string
  index: string
  worktree: string
  staged: boolean
  unstaged: boolean
  untracked: boolean
  conflicted: boolean
}

export interface GitStatus {
  repo: boolean
  root: string | null
  branch: string | null
  upstream: string | null
  ahead: number
  behind: number
  files: GitFile[]
}

export interface GitRepo {
  path: string
  name: string
  root: string
  branch: string | null
  changes: number
  ahead: number
  behind: number
}

export interface GitCommit {
  hash: string
  subject: string
  author: string
  when: string
}

export interface GitBranch {
  name: string
  current: boolean
  remote: boolean
  upstream: string | null
  when: string
}

export interface GitWorktree {
  path: string
  branch: string | null
  head: string
  main: boolean
  current: boolean
  bare?: boolean
  prunable?: boolean
}
