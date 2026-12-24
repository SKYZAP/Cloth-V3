import { DEFAULT_SETTINGS } from '@shared/settings-defaults'

const record = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {})
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])

export function fillGaps(path: string, value: unknown): unknown {
  switch (path) {
    case 'settings.get':
    case 'settings.update':
      return { ...DEFAULT_SETTINGS, ...record(value) }
    case 'chat.allAttention': {
      const both = record(value)
      return { approvals: list(both.approvals), questions: list(both.questions) }
    }
    case 'workflows.overview': {
      const overview = record(value)
      return { ...overview, flows: list(overview.flows), recent: list(overview.recent), missed: list(overview.missed) }
    }
    default:
      return value
  }
}

export const desktopWord = (platform: string | null | undefined): 'Mac' | 'PC' => (platform === 'darwin' ? 'Mac' : 'PC')

export function plainError(message: string, platform?: string | null): string {
  return message.startsWith('Unknown API ') ? `Cloth on your ${desktopWord(platform)} is an older version. Update it to use this.` : message
}
