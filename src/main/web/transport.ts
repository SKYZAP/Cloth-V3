import { warnedSync } from '@shared/failures'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { getCACertificates, rootCertificates } from 'node:tls'
import { Agent, fetch as undiciFetch } from 'undici'
import type { RequestInit as UndiciRequestInit, Response } from 'undici'

const dispatchers = new Map<string, { modifiedAt: number; size: number; digest: string; agent: Agent }>()

export function trustedCertificates(): string[] {
  const out = new Set<string>(STARTUP_DEFAULT)
  for (const c of warnedSync(() => getCACertificates('system'), 'reading the system certificates', [] as string[])) out.add(c)
  return [...out]
}
const STARTUP_DEFAULT: string[] = (() => {
  try {
    return [...new Set([...rootCertificates, ...getCACertificates('default')])]
  } catch {
    return [...rootCertificates]
  }
})()
const bundlePaths = new Map<string, { modifiedAt: number; size: number; digest: string; path: string }>()

export function webCaBundlePath(caCertPath: string, dataDir: string): string {
  const path = resolve(caCertPath.trim())
  const stats = statSync(path)
  const existing = bundlePaths.get(path)
  if (existing && existing.modifiedAt === stats.mtimeMs && existing.size === stats.size) return existing.path
  const certificate = readFileSync(path)
  const digest = createHash('sha256').update(certificate).digest('hex')
  if (existing && existing.digest === digest) {
    existing.modifiedAt = stats.mtimeMs
    existing.size = stats.size
    return existing.path
  }
  const bundlePath = join(dataDir, `web-ca-${createHash('sha256').update(path).digest('hex').slice(0, 16)}.pem`)
  mkdirSync(dataDir, { recursive: true })
  writeFileSync(bundlePath, `${trustedCertificates().join('\n')}\n${certificate}`)
  bundlePaths.set(path, { modifiedAt: stats.mtimeMs, size: stats.size, digest, path: bundlePath })
  return bundlePath
}

let watcher: ((input: string | URL, init: UndiciRequestInit) => void) | null = null

export function watchWebFetch(fn: typeof watcher): void {
  watcher = fn
}

export function fetchWithWebCa(input: string | URL, init: UndiciRequestInit = {}, caCertPath?: string): Promise<Response> {
  watcher?.(input, init)
  const path = caCertPath?.trim()
  if (!path) return undiciFetch(input, init)
  const resolved = resolve(path)
  const stats = statSync(resolved)
  const existing = dispatchers.get(resolved)
  if (existing && existing.modifiedAt === stats.mtimeMs && existing.size === stats.size) {
    return undiciFetch(input, { ...init, dispatcher: existing.agent })
  }
  const certificate = readFileSync(resolved)
  const digest = createHash('sha256').update(certificate).digest('hex')
  if (existing && existing.digest === digest) {
    existing.modifiedAt = stats.mtimeMs
    existing.size = stats.size
    return undiciFetch(input, { ...init, dispatcher: existing.agent })
  }
  const agent = new Agent({ connect: { ca: [...trustedCertificates(), certificate] } })
  dispatchers.set(resolved, { modifiedAt: stats.mtimeMs, size: stats.size, digest, agent })
  return undiciFetch(input, { ...init, dispatcher: agent })
}
