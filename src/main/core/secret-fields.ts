import type { McpClientConfig } from '@shared/types'
import { isMasked, isSecretName, maskValue } from '@shared/secret-fields'
import type { Secrets } from './context'

const SEALED = 'enc:v1:'

type Fn = (value: string, name: string) => string

export function mapSecrets(rec: Record<string, string>, fn: Fn): Record<string, string> {
  return Object.fromEntries(Object.entries(rec).map(([k, v]) => [k, typeof v === 'string' && isSecretName(k) ? fn(v, k) : v]))
}

export function mapUrlSecrets(url: string, fn: Fn): string {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return url
  }
  let changed = false
  for (const [k, v] of [...u.searchParams]) {
    if (!isSecretName(k)) continue
    const next = fn(v, k)
    if (next !== v) {
      u.searchParams.set(k, next)
      changed = true
    }
  }
  return changed ? u.toString() : url
}

export function mapClient<T extends Pick<McpClientConfig, 'env' | 'headers' | 'url'> & { oauth?: McpClientConfig['oauth'] }>(c: T, fn: Fn): T {
  return {
    ...c,
    ...(c.oauth?.clientSecret ? { oauth: { ...c.oauth, clientSecret: fn(c.oauth.clientSecret, 'client_secret') } } : {}),
    ...(c.env ? { env: mapSecrets(c.env, fn) } : {}),
    ...(c.headers ? { headers: mapSecrets(c.headers, fn) } : {}),
    ...(c.url ? { url: mapUrlSecrets(c.url, fn) } : {})
  }
}

export const sealer = (box: Secrets): Fn => (v) => (!v || v.startsWith(SEALED) ? v : SEALED + Buffer.from(box.encrypt(v)).toString('base64'))

export const opener = (box: Secrets): Fn => (v) => {
  if (!v.startsWith(SEALED)) return v
  try {
    return box.decrypt(Buffer.from(v.slice(SEALED.length), 'base64'))
  } catch {
    return ''
  }
}

export const masker: Fn = (v) => maskValue(v)

function secretsOf(c: Pick<McpClientConfig, 'env' | 'headers' | 'url'>): Map<string, string[]> {
  const out = new Map<string, string[]>()
  const add = (k: string, v: string) => isSecretName(k) && v && out.set(k.toLowerCase(), [...(out.get(k.toLowerCase()) ?? []), v])
  for (const [k, v] of Object.entries(c.headers ?? {})) add(k, v)
  for (const [k, v] of Object.entries(c.env ?? {})) add(k, v)
  const secret = (c as { oauth?: McpClientConfig['oauth'] }).oauth?.clientSecret
  if (secret) add('client_secret', secret)
  if (c.url)
    try {
      for (const [k, v] of new URL(c.url).searchParams) add(k, v)
    } catch {
    }
  return out
}

export function restoreClient<T extends Pick<McpClientConfig, 'env' | 'headers' | 'url'>>(c: T, known: Pick<McpClientConfig, 'env' | 'headers' | 'url'>[]): T {
  const pools = known.map(secretsOf)
  const fill: (value: string, name: string) => string = (v, name) => {
    if (!isMasked(v)) return v
    for (const pool of pools) {
      const same = pool.get(name.toLowerCase()) ?? []
      const all = [...pool.values()].flat()
      for (const s of [...same, ...all]) {
        if (maskValue(s) === v) return s
        const bare = s.replace(/^(bearer|basic|token)\s+/i, '')
        if (maskValue(bare) === v) return bare
        if (maskValue(`Bearer ${s}`) === v) return `Bearer ${s}`
      }
    }
    return ''
  }
  return mapClient(c, fill)
}

export function restoreHeaders(next: Record<string, string>, saved: Record<string, string>): Record<string, string> {
  return mapSecrets(next, (v, k) => (isMasked(v) ? (saved[k] && maskValue(saved[k]) === v ? saved[k] : '') : v))
}
