import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'

const NEAR = 60

export function useStick(state: string, messages: unknown, key: unknown) {
  const box = useRef<HTMLDivElement>(null)
  const stuck = useRef(true)
  const [away, setAway] = useState(false)
  const toEnd = useCallback(() => {
    stuck.current = true
    setAway(false)
    box.current?.scrollTo({ top: box.current.scrollHeight })
  }, [])
  const onScroll = useCallback(() => {
    const el = box.current
    if (!el) return
    stuck.current = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR
    setAway(!stuck.current)
  }, [])
  useLayoutEffect(toEnd, [key, toEnd])
  useLayoutEffect(() => {
    if (stuck.current && box.current) box.current.scrollTop = box.current.scrollHeight
  }, [state, messages])
  useEffect(() => {
    const el = box.current
    if (!el) return
    const grown = new MutationObserver(() => {
      if (stuck.current) el.scrollTop = el.scrollHeight
    })
    grown.observe(el, { childList: true, subtree: true })
    return () => grown.disconnect()
  }, [])
  return { box, onScroll, away, toEnd }
}

export function useAutosize(text: string, max: number): RefObject<HTMLTextAreaElement | null> {
  const ref = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(max, el.scrollHeight)}px`
  }, [text, max])
  return ref
}

export function useDismiss(open: boolean, close: () => void): RefObject<HTMLDivElement | null> {
  const ref = useRef<HTMLDivElement>(null)
  const closing = useRef(close)
  closing.current = close
  useEffect(() => {
    if (!open) return
    const press = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) closing.current()
    }
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      closing.current()
      ref.current?.querySelector<HTMLElement>('[aria-expanded]')?.focus()
    }
    const blur = () => closing.current()
    window.addEventListener('pointerdown', press, true)
    window.addEventListener('keydown', key)
    window.addEventListener('blur', blur)
    return () => {
      window.removeEventListener('pointerdown', press, true)
      window.removeEventListener('keydown', key)
      window.removeEventListener('blur', blur)
    }
  }, [open])
  return ref
}

export function useBriefly(ms: number): [boolean, () => void] {
  const [on, setOn] = useState(false)
  useEffect(() => {
    if (!on) return
    const t = setTimeout(() => setOn(false), ms)
    return () => clearTimeout(t)
  }, [on, ms])
  return [on, () => setOn(true)]
}
