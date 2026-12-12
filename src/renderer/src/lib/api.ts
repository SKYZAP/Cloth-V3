import { useCallback, useEffect, useRef, useState } from 'react'
import type { ClothApi, EventMap } from '@shared/api'
import { getCache, hasCache, setCache } from './cache'

/** Typed proxy over the single IPC channel: api.rag.search(...) → invoke('rag.search', [...]). */
const nsCache = new Map<string, object>()
export const api: ClothApi = new Proxy({} as ClothApi, {
  get(_t, ns: string) {
    let proxy = nsCache.get(ns)
    if (!proxy) {
      const methods = new Map<string, (...args: unknown[]) => Promise<unknown>>()
      proxy = new Proxy(
        {},
        {
          get(_t2, method: string) {
            let fn = methods.get(method)
            if (!fn) {
              const path = `${ns}.${method}`
              fn = async (...args: unknown[]) => {
                const res = await window.cloth.invoke(path, args)
                if (!res.ok) throw new Error(res.error ?? 'Unknown error')
                return res.value
              }
              methods.set(method, fn)
            }
            return fn
          }
        }
      )
      nsCache.set(ns, proxy)
    }
    return proxy
  }
})

type Handler<K extends keyof EventMap> = (payload: EventMap[K]) => void
const handlers = new Map<string, Set<Handler<any>>>()
let unsubscribeBridge: (() => void) | null = null

function ensureBridge() {
  if (unsubscribeBridge) return
  unsubscribeBridge = window.cloth.onEvent((channel, payload) => {
    handlers.get(channel)?.forEach((h) => h(payload))
  })
}

export function onEvent<K extends keyof EventMap>(channel: K, handler: Handler<K>): () => void {
  ensureBridge()
  if (!handlers.has(channel)) handlers.set(channel, new Set())
  handlers.get(channel)!.add(handler)
  return () => handlers.get(channel)?.delete(handler)
}

export function useEvent<K extends keyof EventMap>(channel: K, handler: Handler<K>): void {
  const ref = useRef(handler)
  ref.current = handler
  useEffect(() => onEvent(channel, (p) => ref.current(p)), [channel])
}

/** Minimal async-data hook with optional in-memory SWR cache: { data, error, loading, reload, setData }. */
export function useAsync<T>(fn: () => Promise<T>, deps: unknown[], cacheKey?: string) {
  const [data, setDataState] = useState<T | undefined>(() => (cacheKey && hasCache(cacheKey) ? getCache<T>(cacheKey) : undefined))
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(() => !(cacheKey && hasCache(cacheKey)))
  const seq = useRef(0)
  const setData = useCallback(
    (next: T | undefined | ((cur: T | undefined) => T | undefined)) => {
      setDataState((prev) => {
        const resolved = typeof next === 'function' ? (next as (p: T | undefined) => T | undefined)(prev) : next
        if (cacheKey && resolved !== undefined) setCache(cacheKey, resolved)
        return resolved
      })
    },
    [cacheKey]
  )
  const reload = useCallback(async () => {
    const id = ++seq.current
    if (!cacheKey || !hasCache(cacheKey)) setLoading(true)
    try {
      const value = await fn()
      if (id === seq.current) {
        if (cacheKey) setCache(cacheKey, value)
        setDataState(value)
        setError(null)
      }
    } catch (err) {
      if (id === seq.current) setError(err instanceof Error ? err.message : String(err))
    } finally {
      if (id === seq.current) setLoading(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  useEffect(() => {
    void reload()
  }, [reload])
  return { data, error, loading, reload, setData }
}
