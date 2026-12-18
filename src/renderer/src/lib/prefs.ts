import { warn } from '@shared/failures'

export function remember(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
  } catch (err) {
    warn(`saving ${key}`, err)
  }
}

export function recall(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch (err) {
    warn(`reading ${key}`, err)
    return null
  }
}
