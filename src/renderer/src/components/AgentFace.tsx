import { useEffect, useMemo, useRef, type CSSProperties } from 'react'
import clsx from 'clsx'
import { agentLook, lookTheme, type AgentLook } from '@shared/agent-look'
import { patternStill } from '@/lib/pattern-still'

/*
 * An agent's face: a square of its pattern (shared/agent-look) with two dot eyes. The eyes follow the pointer
 * and blink now and then; while the agent works they glance from side to side. With reduced motion they stay
 * still, looking ahead.
 */

type Watcher = (x: number, y: number) => void
const watchers = new Set<Watcher>()
let frame = 0
let pointer = { x: -1, y: -1 }

function onPointer(e: PointerEvent) {
  pointer = { x: e.clientX, y: e.clientY }
  if (frame) return
  frame = requestAnimationFrame(() => {
    frame = 0
    for (const w of watchers) w(pointer.x, pointer.y)
  })
}

function watchPointer(w: Watcher): () => void {
  if (!watchers.size) window.addEventListener('pointermove', onPointer, { passive: true })
  watchers.add(w)
  return () => {
    watchers.delete(w)
    if (!watchers.size) window.removeEventListener('pointermove', onPointer)
  }
}

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false

export type FaceMood = 'idle' | 'working' | 'failed'

export function AgentFace({
  agent,
  look,
  size = 36,
  mood = 'idle',
  className,
  style
}: {
  /** Whose face: its look comes from its saved look or its id. */
  agent?: { id: string; look?: unknown }
  /** A look to draw instead (Cloth's, or a preview). */
  look?: AgentLook
  size?: number
  mood?: FaceMood
  className?: string
  style?: CSSProperties
}) {
  const l = look ?? agentLook(agent ?? { id: 'agent' })
  const px = Math.min(512, Math.round(size * Math.min(window.devicePixelRatio || 1, 2)))
  const url = useMemo(() => patternStill(lookTheme(l), 3 + l.seed * 0.37, px), [l.pattern, l.hue, l.seed, px])
  const eyes = useRef<HTMLSpanElement>(null)
  const box = useRef<HTMLSpanElement>(null)

  // Follow the pointer: the eyes move up to a fifth of the face towards it.
  useEffect(() => {
    if (mood === 'working' || reducedMotion()) return
    return watchPointer((x, y) => {
      const r = box.current?.getBoundingClientRect()
      const el = eyes.current
      if (!r || !el || x < 0) return
      const dx = x - (r.left + r.width / 2)
      const dy = y - (r.top + r.height * 0.45)
      const d = Math.hypot(dx, dy) || 1
      const reach = size * 0.09 * Math.min(1, d / (size * 3))
      el.style.translate = `${((dx / d) * reach).toFixed(1)}px ${((dy / d) * reach).toFixed(1)}px`
    })
  }, [mood, size])

  // Blink every few seconds, at a slightly different moment for each face.
  useEffect(() => {
    if (reducedMotion()) return
    let timer = 0
    const next = () => {
      timer = window.setTimeout(() => {
        const el = eyes.current
        if (el) {
          el.dataset.blink = '1'
          window.setTimeout(() => el && delete el.dataset.blink, 140)
        }
        next()
      }, 2600 + Math.random() * 4200)
    }
    next()
    return () => clearTimeout(timer)
  }, [])

  const dot = Math.max(3, Math.round(size * 0.13))
  return (
    <span
      ref={box}
      aria-hidden="true"
      className={clsx('agent-face relative isolate flex shrink-0 items-center justify-center overflow-hidden bg-elev-2', className)}
      style={{ width: size, height: size, borderRadius: Math.round(size * 0.28), backgroundImage: url ? `url(${url})` : undefined, backgroundSize: 'cover', ...style }}
    >
      <span
        ref={eyes}
        data-mood={mood}
        className="agent-eyes flex items-center"
        style={{ gap: Math.round(size * 0.16), marginTop: -Math.round(size * 0.08) }}
      >
        <span className="agent-eye" style={{ width: dot, height: dot }} />
        <span className="agent-eye" style={{ width: dot, height: dot }} />
      </span>
    </span>
  )
}
