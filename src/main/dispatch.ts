import type { ClothApi } from '@shared/api'
import type { UsageSource } from '@shared/types'
import type { UsageService } from './core/usage'
import type { Dispatch } from './remote/server'

const SOURCE: Record<string, UsageSource> = { chat: 'chat', rag: 'knowledge', skills: 'skills', workflows: 'workflow', tools: 'tools', web: 'tools', mcp: 'mcp' }

export function makeDispatch(api: ClothApi, usage: UsageService): Dispatch {
  return async (path, args) => {
    const [ns, method] = path.split('.') as [keyof ClothApi, string]
    const fn = Object.hasOwn(api, ns) ? (api[ns] as Record<string, (...a: unknown[]) => Promise<unknown>>)[method] : undefined
    if (typeof fn !== 'function' || !Object.hasOwn(api[ns], method)) throw new Error(`Unknown API ${path}`)
    return usage.run({ source: SOURCE[ns] ?? 'other' }, () => fn(...(args ?? [])))
  }
}
