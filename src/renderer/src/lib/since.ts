import { useEffect, useState } from 'react'
import type { ToolTrace, UiBlock } from '@shared/types'
import { elapsed } from './activity'

/**
 * When something first showed, by key, for the rest of the session: the fallback for a live timer whose start
 * the data doesn't carry (a stretch that so far is only thinking). A box drawn again after a tab switch finds
 * its start here instead of counting from 0.
 */
const seen = new Map<string, number>()
export function firstSeen(key: string, now = Date.now()): number {
  let at = seen.get(key)
  if (at === undefined) {
    at = now
    seen.set(key, at)
    // Old entries don't matter once their turns are over; keep the map small.
    if (seen.size > 500) seen.delete(seen.keys().next().value!)
  }
  return at
}

/** The earliest start among these steps (each step's start is when its reply began), or undefined. */
export function startOf(traces: Pick<ToolTrace, 'startedAt'>[]): number | undefined {
  let min: number | undefined
  for (const t of traces) if (t.startedAt && (min === undefined || t.startedAt < min)) min = t.startedAt
  return min
}

/** A key for a stretch of blocks: its first step's id, or its first thought's opening words. */
export function blocksKey(blocks: UiBlock[]): string {
  const first = blocks[0]
  if (!first) return 'empty'
  return first.type === 'tool' ? `tool:${first.trace.id}` : `${first.type}:${'text' in first ? first.text.slice(0, 60) : ''}`
}

interface VisDoc {
  hidden?: boolean
  addEventListener?(event: string, listener: () => void): void
}

const getDoc = (): VisDoc | undefined => (globalThis as { document?: VisDoc }).document

const clockListeners = new Set<(now: number) => void>()
let clockTimer: ReturnType<typeof setInterval> | null = null
let clockVisBound = false

function tickClock() {
  if (getDoc()?.hidden) return
  const now = Date.now()
  for (const fn of clockListeners) fn(now)
}

function onVisibilityChange() {
  if (!getDoc()?.hidden && clockListeners.size > 0) tickClock()
}

/** Shared 1 Hz clock that runs only while subscribers are mounted and pauses automatically when the tab/window is hidden. */
export function useSecondTick(active = true): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    setNow(Date.now())
    clockListeners.add(setNow)
    if (!clockTimer) clockTimer = setInterval(tickClock, 1000)
    const doc = getDoc()
    if (!clockVisBound && doc?.addEventListener) {
      clockVisBound = true
      doc.addEventListener('visibilitychange', onVisibilityChange)
    }
    return () => {
      clockListeners.delete(setNow)
      if (clockListeners.size === 0 && clockTimer) {
        clearInterval(clockTimer)
        clockTimer = null
      }
    }
  }, [active])
  return now
}

/**
 * Time since `start` (else since `key` was first seen), ticking each second while `on`: "1m 34s". Counts from
 * the real start, so it shows the same after a tab switch or a reload.
 */
export function useSince(start: number | undefined, key: string, on = true): string {
  const from = start ?? firstSeen(key)
  const now = useSecondTick(on)
  return elapsed(now - from)
}
