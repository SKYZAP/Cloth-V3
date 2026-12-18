import { errorMessage } from './context'

const MISSING = new Set(['ENOENT', 'ENOTDIR'])

const codeOf = (err: unknown) => (err && typeof err === 'object' && 'code' in err ? String(err.code) : '')

export const isMissing = (err: unknown) => MISSING.has(codeOf(err))

export const warn = (what: string, err: unknown) => console.warn(`[cloth] ${what} failed: ${errorMessage(err)}`)

export function absent<T>(fallback: T, what = 'reading a file') {
  return (err: unknown): T => {
    if (!isMissing(err)) warn(what, err)
    return fallback
  }
}

export function warned<T = undefined>(what: string, fallback?: T) {
  return (err: unknown): T => {
    warn(what, err)
    return fallback as T
  }
}
