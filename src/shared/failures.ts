const MISSING = new Set(['ENOENT', 'ENOTDIR'])

const codeOf = (err: unknown) => (err && typeof err === 'object' && 'code' in err ? String(err.code) : '')

export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message
  if (err && typeof err === 'object' && typeof (err as { message?: unknown }).message === 'string') return (err as { message: string }).message
  return typeof err === 'string' ? err : JSON.stringify(err)
}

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

export function absentSync<T>(read: () => T, fallback: T, what = 'reading a file'): T {
  try {
    return read()
  } catch (err) {
    return absent(fallback, what)(err)
  }
}

export function warnedSync<T = undefined>(run: () => T, what: string, fallback?: T): T {
  try {
    return run()
  } catch (err) {
    return warned(what, fallback)(err)
  }
}

export function jsonOrNull<T = unknown>(text: string): T | null {
  try {
    return JSON.parse(text) as T
  } catch {
    return null
  }
}
