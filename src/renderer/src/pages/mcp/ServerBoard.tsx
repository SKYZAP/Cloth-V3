import type { McpClientConfig } from '@shared/types'
import { STATE, type ExternalServers } from './ExternalServers'

type Group = 'needs' | 'ready' | 'off'

export function stateOf(c: McpClientConfig, servers: ExternalServers): { short: string; tone: 'ok' | 'warn' | 'bad' | 'dim'; group: Group; dot: string } {
  if (!c.enabled) return { short: 'Off', tone: 'dim', group: 'off', dot: 'bg-line-strong' }
  const state = servers.stateOf(c)
  switch (state) {
    case 'ready':
      return { short: 'Connected', tone: 'ok', group: 'ready', dot: STATE.ready.dot }
    case 'starting':
      return { short: 'Starting…', tone: 'warn', group: 'ready', dot: STATE.starting.dot }
    case 'auth':
      return { short: 'Sign in', tone: 'warn', group: 'needs', dot: STATE.auth.dot }
    case 'error':
      return { short: c.transport === 'http' ? 'Couldn’t connect' : 'Couldn’t start', tone: 'bad', group: 'needs', dot: STATE.error.dot }
    default:
      return { short: 'Stopped', tone: 'dim', group: 'ready', dot: STATE.off.dot }
  }
}

export const TONE = { ok: 'text-ok', warn: 'text-warn', bad: 'text-danger-hi', dim: 'text-dim' }

export function toolsOf(c: McpClientConfig, servers: ExternalServers) {
  const st = servers.status.find((s) => s.id === c.id)
  return st?.state === 'ready' ? st.tools : (st?.knownTools ?? [])
}
