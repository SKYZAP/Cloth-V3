import { useEffect, useRef, useState, type MutableRefObject, type UIEvent } from 'react'

const NEAR = 120

export function useStickyScroll(id: string, messages: { length: number }, running: boolean, initialIds: MutableRefObject<Set<string> | null>) {
  const scroller = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const lastTop = useRef(0)
  const [away, setAway] = useState(false)
  const [unseen, setUnseen] = useState(false)

  useEffect(() => {
    if (!stick.current && messages.length) setUnseen(true)
  }, [messages])
  useEffect(() => {
    stick.current = true
    setAway(false)
    setUnseen(false)
  }, [id])
  useEffect(() => {
    const el = scroller.current
    const log = el?.firstElementChild
    if (!el || !log) return
    const check = () => {
      if (stick.current) el.scrollTop = el.scrollHeight
      if (el.scrollHeight - el.scrollTop - el.clientHeight < NEAR) {
        stick.current = true
        setAway(false)
        setUnseen(false)
      }
    }
    const ro = new ResizeObserver(check)
    ro.observe(log)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  useEffect(() => {
    const el = scroller.current
    if (el && stick.current) {
      el.scrollTo({ top: el.scrollHeight, behavior: !running && initialIds.current && initialIds.current.size !== messages.length ? 'smooth' : 'auto' })
    }
  }, [messages, running, initialIds])

  return {
    scroller,
    away,
    unseen,
    follow: () => {
      stick.current = true
    },
    jump: () => {
      stick.current = true
      setUnseen(false)
      scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: 'smooth' })
    },
    onLoadCapture: (e: UIEvent<HTMLDivElement>) => {
      const el = e.currentTarget
      if (stick.current && e.target instanceof HTMLImageElement) el.scrollTo({ top: el.scrollHeight })
    },
    onScroll: (e: UIEvent<HTMLDivElement>) => {
      const el = e.currentTarget
      const near = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR
      if (near) stick.current = true
      else if (el.scrollTop < lastTop.current - 2) stick.current = false
      lastTop.current = el.scrollTop
      if (away === stick.current) setAway(!stick.current)
      if (stick.current && unseen) setUnseen(false)
    }
  }
}
