import type { UiBlock, UiUsage } from './chat'

export interface ComputerTrace {
  action: string
  coordinate?: number[]
  display: number
  /** JPEG data URL. */
  thumbnail?: string
  width?: number
  height?: number
}

export type ImageStatus = 'queued' | 'generating' | 'refining' | 'complete' | 'error'

/** A generated image; files live in the app's data folder and load via cloth-image://<id>. */
export interface GeneratedImage {
  id?: string
  status: ImageStatus
  prompt: string
  revisedPrompt?: string
  size: string
  width?: number
  height?: number
  model?: string
  error?: string
  startedAt?: number
}

export type ImageSize = 'auto' | '1024x1024' | '1536x1024' | '1024x1536'

export interface SubagentRun {
  /** scout: reads only; worker: changes files; verifier: runs the work to prove it (in a throwaway copy when it can). */
  role: 'scout' | 'worker' | 'verifier'
  /** What the job could do (Reader, Writer, Operator); older runs have only the role. */
  access?: import('../access').AgentAccess
  /** The saved agent that ran, when the main agent delegated to one by name. */
  agent?: string
  description: string
  blocks: UiBlock[]
  running: boolean
  /** Waiting for a free slot (too many agents running at once); it hasn't started. */
  queued?: boolean
  /** The model it ran on (resolved: tier, agent, settings or the chat's). */
  model?: string
  /** Input/output/cached tokens and cost so far (updated while it runs, final when done). */
  usage?: UiUsage
  /** The tier it ran at (AgentTier id) and that tier's name at the time. */
  tier?: string
  tierName?: string
  /** Which step of the chat's todo list it worked on (1-based) and that step's text at the time. */
  step?: number
  stepText?: string
  /** While running: the tool it is executing now, with a short summary of its arguments. */
  current?: SubagentActivity
  /** Workspace files it has changed so far (kept when it finishes). */
  files?: string[]
  /** What its report says it achieved (its `Result:` line), once finished. */
  outcome?: 'done' | 'partial' | 'blocked'
  /** A verifier's verdict; gap: its report was missing or didn't follow the format, so it proves nothing. */
  verdict?: 'pass' | 'issues' | 'blocked' | 'gap'
  /** A verifier's findings that came with a command and its output. */
  proven?: number
  /** Started in the background: it runs as this chat of its own and reports back when it ends. */
  chatId?: string
  /** It works on this branch in a worktree of its own. */
  branch?: string
}

/** What a running subagent is doing: e.g. { tool: 'read', summary: 'src/auth/refresh.ts' }. */
export interface SubagentActivity {
  tool: string
  summary: string
}
