import { useCallback, useState, type Dispatch, type SetStateAction } from 'react'

/**
 * Lightweight in-memory stale-while-revalidate store for renderer pages and headers.
 * Pages keep their last-known snapshot across route switches so revisiting a tab
 * paints synchronously on frame 0 while revalidating silently in the background.
 */
const store = new Map<string, unknown>()

export function getCache<T>(key: string): T | undefined {
  return store.get(key) as T | undefined
}

export function hasCache(key: string): boolean {
  return store.has(key)
}

export function setCache<T>(key: string, value: T): T {
  store.set(key, value)
  return value
}

/**
 * Drop-in replacement for `useState` backed by the in-memory page cache.
 * Initializes from cached data if present, and persists every update back to the cache.
 */
export function useCachedState<T>(key: string, initial: T | (() => T)): [T, Dispatch<SetStateAction<T>>] {
  const [value, setValue] = useState<T>(() => {
    if (store.has(key)) return store.get(key) as T
    return typeof initial === 'function' ? (initial as () => T)() : initial
  })

  const setCached = useCallback<Dispatch<SetStateAction<T>>>(
    (next) => {
      setValue((prev) => {
        const resolved = typeof next === 'function' ? (next as (p: T) => T)(prev) : next
        store.set(key, resolved)
        return resolved
      })
    },
    [key]
  )

  return [value, setCached]
}

/** Bounded LRU helper for Maps (e.g. recently viewed chat messages / context usage). */
export function lruSet<K, V>(map: Map<K, V>, key: K, value: V, max: number): void {
  if (map.has(key)) map.delete(key)
  map.set(key, value)
  if (map.size > max) {
    const oldest = map.keys().next().value
    if (oldest !== undefined) map.delete(oldest)
  }
}
