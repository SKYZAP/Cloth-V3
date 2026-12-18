import { THEME_PATTERNS, type ChatTheme, type ChatThemePattern } from './chat-themes'

export interface AgentLook {
  pattern: ChatThemePattern
  hue: number
  seed: number
}

export const CLOTH_LOOK: AgentLook = { pattern: 'flow', hue: 350, seed: 7 }

const hash = (text: string): number => {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619)
  return h >>> 0
}

const isLook = (v: unknown): v is AgentLook => {
  const l = v as AgentLook | null
  return !!l && typeof l === 'object' && (THEME_PATTERNS as readonly string[]).includes(l.pattern) && Number.isFinite(l.hue) && Number.isFinite(l.seed)
}

export function lookFromNumber(n: number): AgentLook {
  const pattern = THEME_PATTERNS[n % THEME_PATTERNS.length]
  const hue = 20 + (Math.floor(n / THEME_PATTERNS.length) % 300)
  return { pattern, hue, seed: (n >>> 9) % 1000 }
}

export const randomLook = (): AgentLook => lookFromNumber(Math.floor(Math.random() * 2 ** 31))

export function agentLook(agent: { id: string; look?: unknown }): AgentLook {
  return isLook(agent.look) ? agent.look : lookFromNumber(hash(agent.id))
}

export const cleanLook = (v: unknown): AgentLook | null => (isLook(v) ? { pattern: v.pattern, hue: Math.round(((v.hue % 360) + 360) % 360), seed: Math.round(Math.abs(v.seed)) % 1000 } : null)

function hsl(h: number, s: number, l: number): string {
  const a = s * Math.min(l, 1 - l)
  const f = (n: number) => {
    const k = (n + h / 30) % 12
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))))
      .toString(16)
      .padStart(2, '0')
  }
  return `#${f(0)}${f(8)}${f(4)}`
}

export function lookTheme(look: AgentLook): ChatTheme {
  const h = look.hue
  return {
    id: `look-${look.pattern}-${h}-${look.seed}`,
    name: 'Agent',
    pattern: look.pattern,
    colors: [hsl(h, 0.6, 0.05), hsl(h, 0.7, 0.2), hsl(h, 0.7, 0.48), hsl((h + 12) % 360, 0.85, 0.74)],
    scale: look.pattern === 'halftone' ? 1.1 : 1.3,
    intensity: 0.55,
    speed: 0.6,
    drift: 0,
    grain: 0.04,
    vignette: 0.25,
    brightness: 0,
    blur: 0
  }
}
