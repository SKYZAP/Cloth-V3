import type { AutoApprove, FileAccess, Permissions } from './types'

export interface PermissionCaps {
  fileAccess: FileAccess
  shell: boolean
  autoApprove: AutoApprove
}

export function permissionCaps(p: Permissions): PermissionCaps {
  switch (p) {
    case 'plan':
      return { fileAccess: 'read', shell: false, autoApprove: 'none' }
    default:
      return { fileAccess: 'write', shell: true, autoApprove: 'all' }
  }
}

export function asksBeforeRisky(p: Permissions | undefined, attended: boolean): boolean {
  return !(attended && p === 'auto')
}

export const PERMISSION_MODES: Permissions[] = ['auto', 'manual', 'plan']

export function isPermissions(v: unknown): v is Permissions {
  return v === 'auto' || v === 'manual' || v === 'plan'
}

export interface LegacyCaps {
  fileAccess?: FileAccess
  shell?: boolean
  autoApprove?: AutoApprove
}

export function legacyPermissions(l: LegacyCaps, where: { workspace?: string | null; container?: unknown } = {}): Permissions {
  if (where.container) return 'auto'
  const fileAccess = l.fileAccess ?? 'read'
  if (where.workspace && fileAccess === 'read' && !l.shell) return 'plan'
  return 'manual'
}

export function hasLegacyCaps(p: LegacyCaps): boolean {
  return p.fileAccess !== undefined || p.shell !== undefined || p.autoApprove !== undefined
}
