import { memo, useEffect, useMemo, useRef, type CSSProperties } from 'react'
import clsx from 'clsx'
import { agentLook, lookTheme, type AgentLook } from '@shared/agent-look'
import { patternStill } from '@/lib/pattern-still'

/*
 * An agent's face: a square of its pattern (shared/agent-look) with two dot eyes. The eyes follow the pointer
 * and blink now and then; while the agent works they glance from side to side. With reduced motion they stay
 * still, looking ahead.
 */

interface FaceTarget {
  box: HTMLSpanElement
  eyes: HTMLSpanElement
  size: number
  visible: boolean
}

const targets = new Set<FaceTarget>()
const byBox = new WeakMap<Element, FaceTarget>()
let io: IntersectionObserver | null = null
let frame = 0
let pointer = { x: -1, y: -1 }

function ensureObserver(): IntersectionObserver | null {
  if (io || typeof IntersectionObserver === 'undefined') return io
  io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        const t = byBox.get(e.target)
        if (t) t.visible = e.isIntersecting
      }
    },
    { rootMargin: '80px' }
  )
  return io
}

function onPointer(e: PointerEvent) {
  pointer = { x: e.clientX, y: e.clientY }
  if (frame) return
  frame = requestAnimationFrame(() => {
    frame = 0
    if (pointer.x < 0) return
    // Two-pass read-then-write avoids forced synchronous layout thrashing across many faces (e.g. Boards).
    const measured: { t: FaceTarget; r: DOMRect }[] = []
    for (const t of targets) {
      if (!t.visible) continue
      measured.push({ t, r: t.box.getBoundingClientRect() })
    }
    const { x, y } = pointer
    for (const { t, r } of measured) {
      const dx = x - (r.left + r.width / 2)
      const dy = y - (r.top + r.height * 0.45)
      const d = Math.hypot(dx, dy) || 1
      const reach = t.size * 0.09 * Math.min(1, d / (t.size * 3))
      t.eyes.style.translate = `${((dx / d) * reach).toFixed(1)}px ${((dy / d) * reach).toFixed(1)}px`
    }
  })
}

function registerTarget(t: FaceTarget): () => void {
  if (!targets.size) window.addEventListener('pointermove', onPointer, { passive: true })
  targets.add(t)
  byBox.set(t.box, t)
  ensureObserver()?.observe(t.box)
  return () => {
    targets.delete(t)
    byBox.delete(t.box)
    io?.unobserve(t.box)
    if (!targets.size) window.removeEventListener('pointermove', onPointer)
  }
}

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false

export type FaceMood = 'idle' | 'working' | 'failed'

export const AgentFace = memo(function AgentFace({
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
  const px = Math.min(192, Math.round(size * Math.min(window.devicePixelRatio || 1, 2)))
  const url = useMemo(() => patternStill(lookTheme(l), 3 + l.seed * 0.37, px), [l.pattern, l.hue, l.seed, px])
  const eyes = useRef<HTMLSpanElement>(null)
  const box = useRef<HTMLSpanElement>(null)
  const targetRef = useRef<FaceTarget | null>(null)

  // Follow the pointer: the eyes move up to a fifth of the face towards it.
  useEffect(() => {
    if (mood === 'working' || reducedMotion()) return
    const b = box.current
    const e = eyes.current
    if (!b || !e) return
    const target: FaceTarget = { box: b, eyes: e, size, visible: true }
    targetRef.current = target
    const unregister = registerTarget(target)
    return () => {
      targetRef.current = null
      unregister()
    }
  }, [mood, size])

  // Blink every few seconds when visible, at a slightly different moment for each face.
  useEffect(() => {
    if (reducedMotion()) return
    let timer = 0
    let unblink = 0
    const next = () => {
      timer = window.setTimeout(() => {
        const el = eyes.current
        if (el && !document.hidden && (targetRef.current?.visible ?? true)) {
          el.dataset.blink = '1'
          unblink = window.setTimeout(() => el && delete el.dataset.blink, 140)
        }
        next()
      }, 2600 + Math.random() * 4200)
    }
    next()
    return () => {
      clearTimeout(timer)
      clearTimeout(unblink)
    }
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
})
