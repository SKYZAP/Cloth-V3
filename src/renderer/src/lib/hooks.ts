import { useEffect, useRef, type DependencyList, type RefObject } from 'react'

export function useSyncEffect(fn: () => void | (() => void), deps: DependencyList): void {
  // lint-allow react-hooks/exhaustive-deps: wrapper forwards caller dependencies
  useEffect(fn, deps)
}

export function useWindowKey(handler: (e: KeyboardEvent) => void, deps: DependencyList = [], capture = false): void {
  const ref = useRef(handler)
  ref.current = handler
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => ref.current(e)
    window.addEventListener('keydown', onKey, capture)
    return () => window.removeEventListener('keydown', onKey, capture)
    // lint-allow react-hooks/exhaustive-deps: caller provides extra trigger dependencies
  }, [capture, ...deps])
}

export function useFocusOnOpen(open: boolean, target: RefObject<HTMLElement | null>, deps: DependencyList = []): void {
  useEffect(() => {
    if (open) requestAnimationFrame(() => target.current?.focus())
    // lint-allow react-hooks/exhaustive-deps: target is a stable ref and caller supplies trigger keys
  }, [open, ...deps])
}

export function useAutoScroll(ref: RefObject<HTMLElement | null>, deps: DependencyList): void {
  useEffect(() => {
    if (ref.current) ref.current.scrollTop = ref.current.scrollHeight
    // lint-allow react-hooks/exhaustive-deps: ref is stable and caller controls scroll triggers
  }, deps)
}

export function useOnWindowResize(handler: () => void): void {
  const ref = useRef(handler)
  ref.current = handler
  useEffect(() => {
    const onResize = () => ref.current()
    onResize()
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
}
