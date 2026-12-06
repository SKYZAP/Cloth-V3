import { THEME_PATTERNS, type ChatTheme } from '@shared/chat-themes'
import { FRAG, VERT, hexToRgb } from '@/components/ChatBackdrop'

/*
 * Still frames of the chat background patterns, for agents' faces. One hidden WebGL canvas draws them all
 * (a page of agents would run out of WebGL contexts with one each) and each frame is kept as an image URL.
 */

type Painter = { canvas: HTMLCanvasElement; gl: WebGLRenderingContext; u: Record<'colors' | 'scene' | 'shape' | 'finish', WebGLUniformLocation | null> }

let painter: Painter | null | undefined
const cache = new Map<string, string>()

function getPainter(): Painter | null {
  if (painter !== undefined) return painter
  const canvas = document.createElement('canvas')
  const gl = canvas.getContext('webgl', { antialias: false, premultipliedAlpha: false, preserveDrawingBuffer: true })
  if (!gl) return (painter = null)
  const compile = (type: number, src: string) => {
    const sh = gl.createShader(type)!
    gl.shaderSource(sh, src)
    gl.compileShader(sh)
    return sh
  }
  const program = gl.createProgram()!
  gl.attachShader(program, compile(gl.VERTEX_SHADER, VERT))
  gl.attachShader(program, compile(gl.FRAGMENT_SHADER, FRAG))
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return (painter = null)
  gl.useProgram(program)
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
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
  // The context can be lost (GPU reset, too many contexts elsewhere): start again on the next request.
  canvas.addEventListener('webglcontextlost', () => {
    painter = undefined
    cache.clear()
  })
  return (painter = { canvas, gl, u })
}

/** A still of `theme` at `time`, `px` pixels square, as an image URL; null when WebGL isn't there. */
export function patternStill(theme: ChatTheme, time: number, px: number): string | null {
  const key = `${theme.id}|${theme.colors.join()}|${time}|${px}`
  const hit = cache.get(key)
  if (hit) return hit
  const p = getPainter()
  if (!p) return null
  const { canvas, gl, u } = p
  canvas.width = canvas.height = px
  gl.viewport(0, 0, px, px)
  gl.uniform3fv(u.colors, new Float32Array(theme.colors.flatMap(hexToRgb)))
  gl.uniform4f(u.scene, px, px, time, Math.max(0, THEME_PATTERNS.indexOf(theme.pattern)))
  gl.uniform4f(u.shape, theme.scale, theme.intensity, theme.drift, theme.blur)
  gl.uniform4f(u.finish, theme.grain, theme.vignette, theme.brightness, 0)
  gl.drawArrays(gl.TRIANGLES, 0, 3)
  const url = canvas.toDataURL('image/png')
  if (cache.size > 300) cache.delete(cache.keys().next().value!)
  cache.set(key, url)
  return url
}
