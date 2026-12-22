import type { Static, TSchema } from 'typebox'
import type { JsonValue } from '@earendil-works/pi-ai'
import type { BuiltinToolInfo, FileChange, RagHit, StageGate, ToolWhere } from '@shared/types'
import type { SettingsService } from '../core/settings'
import { rasterizeSvg } from '../swatches/render'
import type { ToolkitIoOpts } from './io'

export interface ToolkitCtx {
  deps: { dataDir?: string; settings?: SettingsService }
  scope: {
    workspace: string | null
    extraWorkspaces?: string[]
    fileAccess?: 'none' | 'read' | 'write'
    sessionId?: string
    autoApprove?: () => string
    permissions?: () => string
    vision?: boolean
    onFile?: (abs: string) => void
  }
}

export interface ToolkitRunResult {
  text: string
  images?: { data: string; mimeType: 'image/png' }[]
  details?: Record<string, JsonValue | RagHit[] | FileChange[] | StageGate | undefined>
  terminate?: boolean
}

export interface ToolkitBuiltinSpec<P extends TSchema = TSchema> {
  name: string
  label: string
  group: BuiltinToolInfo['group']
  availability: string
  parameters: P
  description(ctx: ToolkitCtx | null): string
  when(ctx: ToolkitCtx): boolean
  run(params: Static<P>, ctx: ToolkitCtx, signal?: AbortSignal, id?: string): Promise<ToolkitRunResult>
}

export function spec<P extends TSchema>(s: ToolkitBuiltinSpec<P>): ToolkitBuiltinSpec {
  return s as ToolkitBuiltinSpec
}

export function sessionKey(ctx: ToolkitCtx): string {
  return ctx.scope.sessionId || (ctx.scope.workspace ? `ws:${ctx.scope.workspace}` : 'default')
}

export function isWritable(ctx: ToolkitCtx): boolean {
  const plan = ctx.scope.permissions?.() === 'plan'
  const autoEdits = !!ctx.scope.autoApprove && ctx.scope.autoApprove() !== 'none'
  return !plan && ctx.scope.fileAccess === 'write' && (!!ctx.scope.sessionId || autoEdits)
}

export function toolkitIo(ctx: ToolkitCtx, signal?: AbortSignal): ToolkitIoOpts {
  return {
    workspace: ctx.scope.workspace,
    extraRoots: ctx.scope.extraWorkspaces,
    writable: isWritable(ctx),
    includeImages: ctx.scope.vision === true,
    sessionKey: sessionKey(ctx),
    rasterizeSvg,
    signal,
    onFile: ctx.scope.onFile
  }
}

export const W = (chats: boolean, subagents: boolean, flows: boolean, apps: boolean): ToolWhere => ({ chats, subagents, flows, apps })
