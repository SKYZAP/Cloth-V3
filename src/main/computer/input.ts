export type Button = 'left' | 'right' | 'middle'
export interface Point {
  x: number
  y: number
}
export type Modifier = 'ctrl' | 'shift' | 'alt' | 'cmd'

export interface Input {
  move(x: number, y: number): Promise<void>
  down(button: Button): Promise<void>
  up(button: Button): Promise<void>
  click(button: Button, count: number): Promise<void>
  drag(from: Point, to: Point): Promise<void>
  scroll(dx: number, dy: number, at?: Point): Promise<void>
  typeText(text: string): Promise<void>
  key(combo: string, repeat: number): Promise<void>
  holdKey(combo: string, seconds: number, signal?: AbortSignal): Promise<void>
  cursor(): Promise<Point>
  releaseAll(): Promise<void>
}

export const EVENT_GAP_MS = 12

export const sleep = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('Cancelled'))
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', stop)
      resolve()
    }, ms)
    const stop = () => {
      clearTimeout(t)
      reject(new Error('Cancelled'))
    }
    signal?.addEventListener('abort', stop, { once: true })
  })

const MOD_ALIASES: Record<string, Modifier> = {
  ctrl: 'ctrl',
  control: 'ctrl',
  shift: 'shift',
  alt: 'alt',
  option: 'alt',
  opt: 'alt',
  cmd: 'cmd',
  command: 'cmd',
  super: 'cmd',
  meta: 'cmd',
  win: 'cmd',
  windows: 'cmd'
}

const NAMED: Record<string, string> = {
  return: 'return',
  enter: 'return',
  kpenter: 'return',
  escape: 'escape',
  esc: 'escape',
  tab: 'tab',
  backspace: 'backspace',
  delete: 'delete',
  del: 'delete',
  space: 'space',
  home: 'home',
  end: 'end',
  pageup: 'pageup',
  prior: 'pageup',
  pagedown: 'pagedown',
  next: 'pagedown',
  up: 'up',
  down: 'down',
  left: 'left',
  right: 'right',
  insert: 'insert',
  capslock: 'capslock',
  minus: '-',
  plus: '+',
  equal: '=',
  comma: ',',
  period: '.',
  slash: '/',
  backslash: '\\',
  semicolon: ';',
  apostrophe: "'",
  grave: '`',
  bracketleft: '[',
  bracketright: ']'
}

export function canonicalKey(name: string): string {
  if (name.length === 1) return name.toLowerCase()
  const n = name.toLowerCase().replace(/[_\-\s]/g, '')
  const arrow = n.match(/^(?:arrow)?(up|down|left|right)$/)
  if (arrow) return arrow[1]
  if (/^f([1-9]|1[0-9]|2[0-4])$/.test(n)) return n
  if (NAMED[n]) return NAMED[n]
  throw new Error(`Unknown key "${name}"`)
}

export function parseCombo(combo: string): { mods: Modifier[]; key: string | null } {
  const raw = combo.trim()
  if (!raw) throw new Error('Name a key to press, like "Return" or "ctrl+s"')
  const parts = raw === '+' ? ['+'] : raw.endsWith('++') ? [...raw.slice(0, -2).split('+'), '+'] : raw.split('+')
  const mods: Modifier[] = []
  let key: string | null = null
  for (const p of parts.map((x) => x.trim())) {
    if (!p) throw new Error(`Can't read the key combo "${combo}"`)
    const mod = MOD_ALIASES[p.toLowerCase()]
    if (mod) {
      if (!mods.includes(mod)) mods.push(mod)
      continue
    }
    if (key !== null) throw new Error(`"${combo}" names more than one key; press them one after another`)
    key = canonicalKey(p)
  }
  return { mods, key }
}

export async function loadInput(platform: NodeJS.Platform = process.platform): Promise<Input | null> {
  if (platform === 'win32') return (await import('./win')).createWindowsInput()
  if (platform === 'darwin') return (await import('./mac')).createMacInput()
  return null
}

export const inputSupported = (platform: NodeJS.Platform = process.platform): boolean => platform === 'win32' || platform === 'darwin'
