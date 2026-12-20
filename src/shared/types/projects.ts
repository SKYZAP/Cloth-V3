import type { ChatSession } from './chat'

export type ProjectDefaults = Partial<
  Pick<ChatSession, 'model' | 'collectionIds' | 'knowledgeEnabled' | 'skillsEnabled' | 'webEnabled' | 'customTools' | 'permissions' | 'fileAccess' | 'shell' | 'autoApprove' | 'subagents' | 'codeIntel' | 'imagesEnabled' | 'thinking' | 'container' | 'mcpServers'>
>

export interface Project {
  id: string
  name: string
  folder: string | null
  color: string
  instructions: string
  defaults: ProjectDefaults
  designId: string | null
  builtin?: 'automation'
  createdAt: number
  updatedAt: number
}

export const PROJECT_COLORS = ['#dc2645', '#6b9cf0', '#3fb97a', '#e0a43a', '#c084fc', '#fb923c', '#22b8cf', '#f472b6']
export const PROJECT_BLUE = PROJECT_COLORS[1]

export type ProjectInput = Partial<Pick<Project, 'name' | 'folder' | 'color' | 'instructions' | 'defaults' | 'designId'>>

export type FileAccess = 'read' | 'write'
export type AutoApprove = 'none' | 'edits' | 'all'
export type Permissions = 'auto' | 'manual' | 'plan'

