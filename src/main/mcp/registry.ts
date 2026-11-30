import { fromRegistryEntry, rankRegistry, type McpRegistryServer } from '@shared/mcp-registry'
import { USER_AGENT } from '../run/download'

const BASE = 'https://registry.modelcontextprotocol.io/v0.1/servers'

async function page(search: string): Promise<unknown[]> {
  const url = `${BASE}?${new URLSearchParams({ search, version: 'latest', limit: '100' })}`
  const res = await fetch(url, { headers: { accept: 'application/json', 'user-agent': USER_AGENT }, signal: AbortSignal.timeout(15_000) })
  if (!res.ok) throw new Error(`The MCP registry answered ${res.status}. Try again in a moment.`)
  return ((await res.json()) as { servers?: unknown[] }).servers ?? []
}

/**
 * Servers in the official MCP Registry whose name matches, latest version only, best matches first. The
 * registry matches anywhere in the name and lists alphabetically, so "github" alone gives a thousand
 * io.github.* servers before GitHub's own. Two narrower searches run beside it: the publisher (`.github/`,
 * GitHub's own server) and names that start with it (`/github`).
 */
export async function searchMcpRegistry(query: string): Promise<McpRegistryServer[]> {
  const q = query.trim().toLowerCase()
  if (q.length < 2) return []
  const word = /^[a-z0-9-]+$/.test(q)
  const [publisher, starts, plain] = await Promise.allSettled([word ? page(`.${q}/`) : Promise.resolve([]), word ? page(`/${q}`) : Promise.resolve([]), page(q)])
  if (plain.status === 'rejected' && starts.status === 'rejected') {
    const err = plain.reason
    throw err instanceof Error && /registry answered/.test(err.message) ? err : new Error('Couldn’t reach the MCP registry. Check your connection and try again.')
  }
  const got = (r: PromiseSettledResult<unknown[]>) => (r.status === 'fulfilled' ? r.value : [])
  const seen = new Set<string>()
  const read = (list: unknown[]) =>
    list
      .map(fromRegistryEntry)
      .filter((s): s is McpRegistryServer => !!s && !seen.has(s.id) && !!seen.add(s.id))
  const official = read(got(publisher))
  const rest = [...read(got(starts)), ...read(got(plain))]
  return [...official, ...rankRegistry(rest, q)].slice(0, 60)
}
