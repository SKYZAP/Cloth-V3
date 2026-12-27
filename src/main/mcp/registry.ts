import { fromRegistryEntry, rankRegistry, type McpRegistryServer } from '@shared/mcp-registry'
import { USER_AGENT } from '../run/download'

const BASE = 'https://api.mcp.github.com/v0.1/servers'
const CACHE_MS = 5 * 60_000

let featuredCache: { at: number; servers: McpRegistryServer[] } | null = null

async function page(search?: string, limit = 100): Promise<unknown[]> {
  const params = new URLSearchParams({ ...(search ? { search } : {}), version: 'latest', limit: String(limit) })
  const res = await fetch(`${BASE}?${params}`, { headers: { accept: 'application/json', 'user-agent': USER_AGENT }, signal: AbortSignal.timeout(15_000) })
  if (!res.ok) throw new Error(`The GitHub MCP registry answered ${res.status}. Try again in a moment.`)
  return ((await res.json()) as { servers?: unknown[] }).servers ?? []
}

function readUnique(lists: unknown[][]): McpRegistryServer[] {
  const seen = new Set<string>()
  const out: McpRegistryServer[] = []
  for (const list of lists) {
    for (const raw of list) {
      const entry = fromRegistryEntry(raw)
      if (!entry || seen.has(entry.id)) continue
      seen.add(entry.id)
      out.push(entry)
    }
  }
  return out
}

export async function searchMcpRegistry(query: string): Promise<McpRegistryServer[]> {
  const q = query.trim().toLowerCase()
  if (q.length < 2) {
    if (featuredCache && Date.now() - featuredCache.at < CACHE_MS) return featuredCache.servers
    try {
      const servers = rankRegistry(readUnique([await page(undefined, 60)]), '').slice(0, 60)
      featuredCache = { at: Date.now(), servers }
      return servers
    } catch (err) {
      throw err instanceof Error && /registry answered/.test(err.message) ? err : new Error('Couldn’t reach the GitHub MCP registry. Check your connection and try again.')
    }
  }
  const word = /^[a-z0-9-]+$/.test(q)
  const [dotPub, orgPub, plain] = await Promise.allSettled([word ? page(`.${q}/`, 40) : Promise.resolve([]), word ? page(`${q}/`, 40) : Promise.resolve([]), page(q, 100)])
  if (plain.status === 'rejected' && orgPub.status === 'rejected' && dotPub.status === 'rejected') {
    const err = plain.reason
    throw err instanceof Error && /registry answered/.test(err.message) ? err : new Error('Couldn’t reach the GitHub MCP registry. Check your connection and try again.')
  }
  const got = (r: PromiseSettledResult<unknown[]>) => (r.status === 'fulfilled' ? r.value : [])
  return rankRegistry(readUnique([got(dotPub), got(orgPub), got(plain)]), q).slice(0, 60)
}
