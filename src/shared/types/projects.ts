import type { ChatSession } from './chat'

/** Chat settings a project gives the chats started in it. */
export type ProjectDefaults = Partial<
  Pick<ChatSession, 'model' | 'collectionIds' | 'knowledgeEnabled' | 'skillsEnabled' | 'webEnabled' | 'customTools' | 'permissions' | 'fileAccess' | 'shell' | 'autoApprove' | 'subagents' | 'codeIntel' | 'imagesEnabled' | 'thinking' | 'container' | 'mcpServers'>
>

/** A group of chats that share a folder (optional), instructions and starting settings. */
export interface Project {
  id: string
  name: string
  /** Workspace for the project's chats; null = the project only groups chats. */
  folder: string | null
  /** Accent for the sidebar, as a hex colour. */
  color: string
  /** Added to every chat's system prompt (with the folder's AGENTS.md / CLAUDE.md, if any). */
  instructions: string
  defaults: ProjectDefaults
  /** Design system the project's chats follow (its DESIGN.md joins their instructions). */
  designId: string | null
  /** Set on a project Cloth keeps itself (the Automation folder): it can be edited but not deleted. */
  builtin?: 'automation'
  createdAt: number
  updatedAt: number
}

/** Sidebar accents for projects (new ones take the next in turn). */
export const PROJECT_COLORS = ['#dc2645', '#6b9cf0', '#3fb97a', '#e0a43a', '#c084fc', '#fb923c', '#22b8cf', '#f472b6']

export type ProjectInput = Partial<Pick<Project, 'name' | 'folder' | 'color' | 'instructions' | 'defaults' | 'designId'>>

export type FileAccess = 'read' | 'write'
export type AutoApprove = 'none' | 'edits' | 'all'
/** A chat's permission mode (see ChatSession.permissions). */
export type Permissions = 'auto' | 'manual' | 'plan'

/** A plan the agent proposed with `present_plan` (Plan mode). */
