import { useEffect, useLayoutEffect, useState, useSyncExternalStore, type RefObject } from 'react'

const subscribe = (cb: () => void) => {
  document.addEventListener('visibilitychange', cb)
  return () => document.removeEventListener('visibilitychange', cb)
}

export const useWindowHidden = (): boolean => useSyncExternalStore(subscribe, () => document.hidden)

export function useNow(on: boolean, every = 1000): number {
  const [now, setNow] = useState(() => Date.now())
  const hidden = useWindowHidden()
  useEffect(() => {
    if (!on || hidden) return
    setNow(Date.now())
    const t = setInterval(() => setNow(Date.now()), every)
    return () => clearInterval(t)
  }, [on, hidden, every])
  return now
}

export function useElementHeight(ref: RefObject<HTMLElement | null>): number {
  const [height, setHeight] = useState(0)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const read = () => setHeight(el.offsetHeight)
    const ro = new ResizeObserver(read)
    ro.observe(el)
    read()
    return () => ro.disconnect()
  }, [ref])
  return height
}

export function useAutoGrow(ref: RefObject<HTMLTextAreaElement | null>, value: string, max: number): void {
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(max, el.scrollHeight)}px`
  }, [ref, value, max])
}
