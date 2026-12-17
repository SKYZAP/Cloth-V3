import type { CustomToolInput, SourceType, WorkflowEdge, WorkflowNode } from './types'

export const BUNDLE_FORMAT = 1

export interface FlowBundleManifest {
  format: typeof BUNDLE_FORMAT
  name: string
  appId: string
  description: string
  version: string
  model: string | null
  web: boolean
  exportedAt: number
  clothVersion: string
}

export interface FlowBundleGraph {
  name: string
  description: string
  nodes: WorkflowNode[]
  edges: WorkflowEdge[]
}

export interface CollectionSnapshot {
  name: string
  description: string
  documents: { title: string; source: string; sourceType: SourceType; chunks: { headingPath: string; text: string }[] }[]
}

export const BUNDLE_FILES = {
  manifest: 'manifest.json',
  flow: 'flow.json',
  tools: 'tools.json',
  skills: 'skills',
  knowledge: 'knowledge'
} as const

export type BundledTool = CustomToolInput

export interface BundledCollection {
  id: string
  snapshot: CollectionSnapshot
}

export interface ExportPlan {
  tools: string[]
  skills: string[]
  collections: string[]
  web: boolean
  errors: string[]
  warnings: string[]
}

export interface ExportPreview {
  plan: ExportPlan
  missing: string[]
  defaultOutputDir: string
}

export interface ExportInput {
  workflowId: string
  name: string
  description: string
  version: string
  model: string | null
  outputDir: string
  format?: 'installer' | 'folder'
}

export type ExportEvent =
  | { exportId: string; type: 'step'; step: number; steps: number; title: string; at: number }
  | { exportId: string; type: 'log'; level: 'info' | 'warn' | 'error'; message: string; at: number }
  | { exportId: string; type: 'done'; file: string; bytes: number; durationMs: number; at: number }
  | { exportId: string; type: 'failed'; message: string; cancelled: boolean; at: number }
