import type { UiBlock, UiUsage } from './chat'

export interface ComputerTrace {
  action: string
  coordinate?: number[]
  display: number
  thumbnail?: string
  width?: number
  height?: number
}

export type ImageStatus = 'queued' | 'generating' | 'refining' | 'complete' | 'error'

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
  role: 'scout' | 'worker' | 'verifier'
  access?: import('../access').AgentAccess
  agent?: string
  description: string
  blocks: UiBlock[]
  running: boolean
  queued?: boolean
  model?: string
  usage?: UiUsage
  tier?: string
  tierName?: string
  step?: number
  stepText?: string
  current?: SubagentActivity
  files?: string[]
  outcome?: 'done' | 'partial' | 'blocked'
  verdict?: 'pass' | 'issues' | 'blocked' | 'gap'
  proven?: number
  chatId?: string
  branch?: string
}

export interface SubagentActivity {
  tool: string
  summary: string
}
