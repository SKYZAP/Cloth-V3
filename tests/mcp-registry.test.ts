import { describe, expect, it } from 'vitest'
import { fillWay, fromRegistryEntry, rankRegistry } from '../src/shared/mcp-registry'

const GITHUB = {
  server: {
    name: 'io.github.github/github-mcp-server',
    title: 'GitHub',
    description: 'Repos, issues and PRs.',
    version: '2.3.0',
    repository: { url: 'https://github.com/github/github-mcp-server', source: 'github' },
    packages: [
      {
        registryType: 'oci',
        identifier: 'ghcr.io/github/github-mcp-server:2.3.0',
        transport: { type: 'stdio' },
        runtimeArguments: [
          { type: 'named', name: '-e', value: 'GITHUB_OAUTH_CALLBACK_PORT=8085' },
          { type: 'named', name: '-e', value: 'GITHUB_PERSONAL_ACCESS_TOKEN={token}', variables: { token: { isSecret: true } }, description: 'Optional token' }
        ]
      }
    ],
    remotes: [{ type: 'streamable-http', url: 'https://api.githubcopilot.com/mcp/', headers: [{ name: 'Authorization', isSecret: true, description: 'Bearer token' }] }]
  },
  _meta: { 'io.modelcontextprotocol.registry/official': { status: 'active' } }
}

describe('MCP registry entries', () => {
  it('reads a server with a web address and a Docker package', () => {
    const s = fromRegistryEntry(GITHUB)!
    expect(s).toMatchObject({ id: 'io.github.github/github-mcp-server', title: 'GitHub', suggestedName: 'github', repo: 'https://github.com/github/github-mcp-server' })
    expect(s.ways.map((w) => w.label)).toEqual(['On the web', 'On this computer, in Docker'])
    const web = s.ways[0]
    expect(web.config).toMatchObject({ transport: 'http', url: 'https://api.githubcopilot.com/mcp/' })
    expect(web.inputs).toEqual([expect.objectContaining({ key: 'Authorization', kind: 'header', secret: true, required: false })])
    const docker = s.ways[1]
    expect(docker.config.command).toBe('docker')
    expect(docker.config.args).toEqual(['run', '-i', '--rm', '-e', 'GITHUB_OAUTH_CALLBACK_PORT=8085', '-e', 'GITHUB_PERSONAL_ACCESS_TOKEN={token}', 'ghcr.io/github/github-mcp-server:2.3.0'])
    expect(docker.where).toContain('GITHUB_PERSONAL_ACCESS_TOKEN=<token>')
  })

  it('leaves out an optional value left empty, with its flag', () => {
    const [web, docker] = fromRegistryEntry(GITHUB)!.ways
    expect(fillWay(web, {}).config.headers).toEqual({})
    expect(fillWay(web, { Authorization: 'Bearer x' }).config.headers).toEqual({ Authorization: 'Bearer x' })
    expect(fillWay(docker, {}).config.args).toEqual(['run', '-i', '--rm', '-e', 'GITHUB_OAUTH_CALLBACK_PORT=8085', 'ghcr.io/github/github-mcp-server:2.3.0'])
    expect(fillWay(docker, { token: 'ghp_1' }).config.args).toContain('GITHUB_PERSONAL_ACCESS_TOKEN=ghp_1')
  })

  it('builds npx and uvx commands, with environment variables and required arguments', () => {
    const s = fromRegistryEntry({
      server: {
        name: 'io.github.modelcontextprotocol/server-postgres',
        version: '0.6.2',
        packages: [
          { registryType: 'npm', identifier: '@modelcontextprotocol/server-postgres', version: '0.6.2', packageArguments: [{ type: 'positional', valueHint: 'database_url', isRequired: true }], environmentVariables: [{ name: 'PGPASSWORD', isSecret: true }] },
          { registryType: 'pypi', identifier: 'postgres-mcp', version: '1.0.0' },
          { registryType: 'npm', identifier: 'x', transport: { type: 'streamable-http' } }
        ]
      }
    })!
    expect(s.suggestedName).toBe('postgres')
    expect(s.ways).toHaveLength(2)
    const [npx, uvx] = s.ways
    expect(npx.config).toMatchObject({ command: 'npx', args: ['-y', '@modelcontextprotocol/server-postgres@0.6.2', '{database_url}'], env: { PGPASSWORD: '{PGPASSWORD}' } })
    expect(fillWay(npx, {}).missing).toBe('Fill in database_url.')
    const filled = fillWay(npx, { database_url: 'postgresql://localhost/app' })
    expect(filled.missing).toBeNull()
    expect(filled.config.args).toEqual(['-y', '@modelcontextprotocol/server-postgres@0.6.2', 'postgresql://localhost/app'])
    expect(filled.config.env).toEqual({})
    expect(uvx.config).toMatchObject({ command: 'uvx', args: ['postgres-mcp==1.0.0'] })
  })

  it('skips servers that are retired or have no way to run', () => {
    expect(fromRegistryEntry({ server: { name: 'a/b', repository: { url: 'x' } } })).toBeNull()
    expect(fromRegistryEntry({ ...GITHUB, _meta: { 'io.modelcontextprotocol.registry/official': { status: 'deleted' } } })).toBeNull()
  })

  it('puts a server named like the query first and prioritizes official servers', () => {
    const mk = (id: string, title?: string, extra?: { isInOrganization?: boolean; stargazerCount?: number }) =>
      fromRegistryEntry({
        server: {
          name: id,
          title,
          remotes: [{ type: 'streamable-http', url: 'https://x.dev/mcp' }],
          ...(extra ? { _meta: { 'io.modelcontextprotocol.registry/publisher-provided': { github: extra } } } : {})
        }
      })!
    const officialGh = mk('io.github.github/github-mcp-server', 'GitHub', { isInOrganization: true, stargazerCount: 35000 })
    const communityGh = mk('io.github.someone/github', 'GitHub', { isInOrganization: false, stargazerCount: 90000 })
    const orgNetdata = mk('io.github.netdata/mcp-server', 'Netdata', { isInOrganization: true, stargazerCount: 82000 })
    const trending = mk('io.github.foo/github-trending-search', undefined, { isInOrganization: false, stargazerCount: 500 })
    const other = mk('com.acme/tools', 'Tools', { isInOrganization: true, stargazerCount: 100 })
    expect(officialGh.official).toBe(true)
    expect(communityGh.official).toBe(false)
    expect(fromRegistryEntry({ server: { name: 'microsoft/playwright-mcp', remotes: [{ type: 'streamable-http', url: 'https://x.dev/mcp' }] } })?.official).toBe(true)
    expect(fromRegistryEntry({ server: { name: 'com.stripe/mcp', remotes: [{ type: 'streamable-http', url: 'https://x.dev/mcp' }] } })?.official).toBe(true)
    expect(rankRegistry([communityGh, orgNetdata, officialGh, trending, other], 'github').map((s) => s.id)).toEqual([
      officialGh.id,
      communityGh.id,
      orgNetdata.id,
      other.id,
      trending.id
    ])
    expect(rankRegistry([communityGh, other, orgNetdata, officialGh], '').map((s) => s.id)).toEqual([
      orgNetdata.id,
      officialGh.id,
      other.id,
      communityGh.id
    ])
  })

  it('reads GitHub publisher metadata from the GitHub MCP Registry format', () => {
    const s = fromRegistryEntry({
      server: {
        name: 'io.github.upstash/context7',
        description: 'Up-to-date docs',
        version: '4.9.20',
        remotes: [{ type: 'streamable-http', url: 'https://mcp.context7.com/mcp' }],
        _meta: {
          'io.modelcontextprotocol.registry/publisher-provided': {
            github: {
              displayName: 'Context7',
              nameWithOwner: 'upstash/context7',
              homepageUrl: 'https://context7.com',
              isInOrganization: true,
              stargazerCount: 67021
            }
          }
        }
      }
    })!
    expect(s).toMatchObject({ title: 'Context7', publisher: 'upstash', website: 'https://context7.com', official: true, stars: 67021 })
  })
})
