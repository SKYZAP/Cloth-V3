import { describe, expect, it } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildRepoMap, searchCodeIndex, getWorkspaceCodeIndex } from '../src/main/agent/repomap'

describe('Repo map and live code_search index', () => {
  it('indexes symbols, ranks imported modules higher, caches by mtime, and answers code_search queries', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cloth-repomap-'))
    try {
      mkdirSync(join(dir, 'src'), { recursive: true })
      writeFileSync(
        join(dir, 'src', 'core.ts'),
        `export interface AuthToken { token: string; expiresAt: number }\nexport class TokenManager {\n  refreshToken(id: string): AuthToken { return { token: id, expiresAt: 0 } }\n}\nexport function verifySignature(sig: string): boolean { return Boolean(sig) }\n`
      )
      writeFileSync(
        join(dir, 'src', 'service.ts'),
        `import { TokenManager, verifySignature } from './core'\nexport function handleLogin(user: string) { return new TokenManager().refreshToken(user) }\n`
      )
      writeFileSync(
        join(dir, 'src', 'routes.ts'),
        `import { TokenManager } from './core'\nimport { handleLogin } from './service'\nexport const registerRoutes = () => [TokenManager, handleLogin]\n`
      )

      const map = await buildRepoMap(dir, 2000)
      expect(map).toContain('src/core.ts')
      expect(map).toContain('TokenManager')
      expect(map).toContain('verifySignature')
      // core.ts is imported by both service.ts and routes.ts, so it should appear before routes.ts
      expect(map.indexOf('src/core.ts')).toBeLessThan(map.indexOf('src/routes.ts'))

      const hits = await searchCodeIndex(dir, 'TokenManager', 10)
      expect(hits.length).toBeGreaterThan(0)
      expect(hits[0]).toMatchObject({ path: 'src/core.ts', name: 'TokenManager' })

      // Second read hits mtime cache cleanly
      const idx2 = await getWorkspaceCodeIndex(dir)
      expect(idx2.size).toBe(3)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
