import { mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative, sep } from 'node:path'
import { confine } from '../agent/workspace'

export interface ToolkitImage {
  data: string
  mimeType: 'image/png'
}

export interface ToolkitToolOutput {
  text: string
  images: ToolkitImage[]
  files: string[]
}

export interface ToolkitIoOpts {
  workspace: string | null
  extraRoots?: string[]
  writable: boolean
  includeImages: boolean
  sessionKey?: string
  onFile?: (abs: string) => void
  rasterizeSvg?: (svg: string, size: number) => Promise<Buffer>
  signal?: AbortSignal
}

export interface ResolvedTarget {
  absPath: string
  displayPath: string
  inWorkspace: boolean
}

function sanitizeKey(key: string): string {
  return key.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48) || 'default'
}

export async function resolveWriteTarget(rawPath: string, io: ToolkitIoOpts): Promise<ResolvedTarget> {
  const trimmed = rawPath.trim()
  if (!trimmed) throw new Error('Output path must be non-empty')
  if (io.workspace) {
    if (!io.writable) {
      throw new Error(`Cannot write '${trimmed}' because this chat is read-only (Plan mode or file writes disabled).`)
    }
    const absPath = await confine(io.workspace, trimmed)
    const rel = relative(io.workspace, absPath).split(sep).join('/')
    return { absPath, displayPath: rel || trimmed, inWorkspace: true }
  }
  const scratchRoot = join(tmpdir(), 'cloth-3d', sanitizeKey(io.sessionKey ?? 'default'))
  await mkdir(scratchRoot, { recursive: true })
  const absPath = await confine(scratchRoot, trimmed)
  return { absPath, displayPath: absPath, inWorkspace: false }
}

export async function resolveReadTarget(rawPath: string, workspace: string | null, extraRoots?: string[]): Promise<ResolvedTarget> {
  const trimmed = rawPath.trim()
  if (!trimmed) throw new Error('Input path must be non-empty')
  if (!workspace) throw new Error('No workspace is open in this chat')
  const absPath = await confine(workspace, trimmed, { read: true, extraRoots })
  const rel = relative(workspace, absPath).split(sep).join('/')
  return { absPath, displayPath: rel || trimmed, inWorkspace: true }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}
