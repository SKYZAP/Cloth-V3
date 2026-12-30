import { useEffect, useRef } from 'react'
import { activeTheme, clampStrength, THEME_PATTERNS, type ChatTheme } from '@shared/chat-themes'
import { useEvent } from '@/lib/api'
import { useApp } from '@/lib/store'
import { FRAG, VERT, hexToRgb } from '@/lib/pattern-shader'

const FRAME_MS = 1000 / 30
const pendingRelease = new WeakMap<HTMLCanvasElement, number>()

export function ChatBackdrop() {
  const chatTheme = useApp((s) => s.settings?.chatTheme)
  const chatThemes = useApp((s) => s.settings?.chatThemes)
  const chatThemeStrength = useApp((s) => s.settings?.chatThemeStrength)
  const loadSettings = useApp((s) => s.loadSettings)
  useEvent('themes', () => void loadSettings())
  const theme = chatTheme !== undefined ? activeTheme(chatTheme, chatThemes) : null
  if (!theme) return null
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 overflow-hidden">
      <ShaderCanvas theme={theme} />
      <div className="absolute inset-0 bg-bg" style={{ opacity: 1 - clampStrength(chatThemeStrength) }} />
    </div>
  )
}

function ShaderCanvas({ theme }: { theme: ChatTheme }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const themeRef = useRef(theme)
  themeRef.current = theme
  const redraw = useRef<() => void>(() => undefined)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const pending = pendingRelease.get(canvas)
    if (pending !== undefined) window.clearTimeout(pending)
    pendingRelease.delete(canvas)
    const gl = canvas.getContext('webgl', { antialias: false, premultipliedAlpha: false })
    if (!gl) return
    const compile = (type: number, src: string) => {
      const s = gl.createShader(type)!
      gl.shaderSource(s, src)
      gl.compileShader(s)
      return s
    }
    const program = gl.createProgram()!
    const vs = compile(gl.VERTEX_SHADER, VERT)
    const fs = compile(gl.FRAGMENT_SHADER, FRAG)
    gl.attachShader(program, vs)
    gl.attachShader(program, fs)
    gl.linkProgram(program)
    gl.deleteShader(vs)
    gl.deleteShader(fs)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return
    gl.useProgram(program)
    const buf = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, buf)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
    const loc = gl.getAttribLocation(program, 'a_position')
    gl.enableVertexAttribArray(loc)
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0)
    const u = {
      colors: gl.getUniformLocation(program, 'u_colors'),
      scene: gl.getUniformLocation(program, 'u_scene'),
      shape: gl.getUniformLocation(program, 'u_shape'),
      finish: gl.getUniformLocation(program, 'u_finish')
    }

    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)')
    let raf = 0
    let last = 0
    let disposed = false
    let time = 0
    let prevNow: number | null = null

    const resize = (rect?: { width: number; height: number }) => {
      const box = rect ?? canvas.getBoundingClientRect()
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5)
      const w0 = Math.max(1, Math.round(box.width * dpr))
      const h0 = Math.max(1, Math.round(box.height * dpr))
      const k = Math.min(1, Math.sqrt(320_000 / (w0 * h0)))
      const w = Math.max(1, Math.round(w0 * k))
      const h = Math.max(1, Math.round(h0 * k))
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w
        canvas.height = h
        gl.viewport(0, 0, w, h)
      }
    }
    let lastTheme: ChatTheme | null = null
    let patternIndex = 0
    const syncTheme = (t: ChatTheme) => {
      if (lastTheme === t) return
      lastTheme = t
      patternIndex = Math.max(0, THEME_PATTERNS.indexOf(t.pattern))
      gl.uniform3fv(u.colors, new Float32Array(t.colors.flatMap(hexToRgb)))
      gl.uniform4f(u.shape, t.scale, t.intensity, t.drift, t.blur)
      gl.uniform4f(u.finish, t.grain, t.vignette, t.brightness, 0)
    }
    const draw = () => {
      syncTheme(themeRef.current)
      gl.uniform4f(u.scene, canvas.width, canvas.height, time, patternIndex)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    }
    let focused = typeof document.hasFocus === 'function' ? document.hasFocus() : true
    const visibleOnScreen = () => canvas.offsetWidth > 0 && canvas.offsetHeight > 0
    const animated = () => !still?.matches && themeRef.current.speed > 0 && document.visibilityState === 'visible' && focused && visibleOnScreen()
    const frame = (now: number) => {
      raf = 0
      if (disposed) return
      if (!visibleOnScreen()) {
        prevNow = null
        return
      }
      if (prevNow !== null) time += (Math.min(now - prevNow, 100) / 1000) * themeRef.current.speed
      prevNow = now
      if (now - last >= FRAME_MS - 1) {
        last = now
        draw()
      }
      if (animated()) raf = requestAnimationFrame(frame)
      else prevNow = null
    }
    const kick = () => {
      if (disposed || !visibleOnScreen()) return
      if (animated()) {
        if (!raf) raf = requestAnimationFrame(frame)
      } else draw()
    }
    const onFocus = () => {
      focused = true
      kick()
    }
    const onBlur = () => {
      focused = false
      prevNow = null
    }
    redraw.current = kick
    resize()
    const ro = new ResizeObserver((entries) => {
      resize(entries[0]?.contentRect)
      kick()
    })
    ro.observe(canvas)
    document.addEventListener('visibilitychange', kick)
    window.addEventListener('focus', onFocus)
    window.addEventListener('blur', onBlur)
    still?.addEventListener?.('change', kick)
    kick()
    return () => {
      disposed = true
      cancelAnimationFrame(raf)
      ro.disconnect()
      document.removeEventListener('visibilitychange', kick)
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('blur', onBlur)
      still?.removeEventListener?.('change', kick)
      gl.deleteBuffer(buf)
      gl.deleteProgram(program)
      const timer = window.setTimeout(() => {
        if (pendingRelease.get(canvas) !== timer) return
        pendingRelease.delete(canvas)
        gl.getExtension('WEBGL_lose_context')?.loseContext()
      }, 0)
      pendingRelease.set(canvas, timer)
    }
  }, [])

  useEffect(() => redraw.current(), [theme])

  return <canvas ref={canvasRef} className={`absolute inset-0 block h-full w-full ${theme.builtin ? 'in-data-[theme=light]:invert in-data-[theme=light]:hue-rotate-180' : ''}`} />
}
