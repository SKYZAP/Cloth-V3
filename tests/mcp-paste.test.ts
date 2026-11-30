import { describe, expect, it } from 'vitest'
import { detectServers } from '../src/shared/mcp-config'

const one = (text: string) => {
  const r = detectServers(text)
  if (!r || !('servers' in r)) throw new Error(`no servers: ${JSON.stringify(r)}`)
  return r.servers
}

describe('Add new server: what was pasted', () => {
  it('reads a command line and names it after its package', () => {
    expect(one('npx -y @modelcontextprotocol/server-filesystem ~/Projects')).toEqual([expect.objectContaining({ name: 'filesystem', transport: 'stdio', command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem', '~/Projects'] })])
    expect(one('npx @playwright/mcp@latest')[0].name).toBe('playwright')
  })

  it('reads a web address', () => {
    expect(one('https://mcp.sentry.dev/mcp')).toEqual([expect.objectContaining({ name: 'sentry', transport: 'http', url: 'https://mcp.sentry.dev/mcp' })])
    expect(detectServers('https://exa mple.com')).toEqual({ error: 'Paste the address on its own.' })
  })

  it('reads claude mcp add commands', () => {
    expect(one('claude mcp add --transport http linear https://mcp.linear.app/mcp')).toEqual([expect.objectContaining({ name: 'linear', transport: 'http', url: 'https://mcp.linear.app/mcp' })])
    expect(one('claude mcp add -e API_KEY=abc context7 -- npx -y @upstash/context7-mcp')).toEqual([expect.objectContaining({ name: 'context7', command: 'npx', args: ['-y', '@upstash/context7-mcp'], env: { API_KEY: 'abc' } })])
    expect(one('claude mcp add -t http -H "Authorization: Bearer t" gh https://api.githubcopilot.com/mcp/')[0].headers).toEqual({ Authorization: 'Bearer t' })
  })

  it('reads a config with several servers, and says what is wrong with a broken one', () => {
    expect(one('{ "mcpServers": { "a": { "command": "npx", "args": ["a"] }, "b": { "url": "https://b.dev/mcp" } } }').map((s) => s.name)).toEqual(['a', 'b'])
    expect(detectServers('{ "a": ')).toMatchObject({ error: expect.stringContaining('valid JSON') })
    expect(detectServers('   ')).toBeNull()
  })
})
