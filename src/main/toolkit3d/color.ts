export type Rgb = [number, number, number]

const NAMED: Record<string, string> = {
  white: '#e8e6de', cream: '#e6dcbc', ivory: '#e4dcc4', beige: '#cbb994', tan: '#b59a70', brown: '#6d4a32', chocolate: '#46301f', black: '#1d1c1b',
  charcoal: '#393a3c', grey: '#8b8b88', gray: '#8b8b88', silver: '#b4b6b8', red: '#9c3030', oxblood: '#5c2226', burgundy: '#64222f', maroon: '#662a2c',
  terracotta: '#b0603f', orange: '#c0713a', gold: '#b3914a', yellow: '#cdb55c', mustard: '#b39440', olive: '#74733f', green: '#577a4d', sage: '#9aab8c',
  celadon: '#aecbb6', mint: '#b3d6c1', teal: '#3b7674', blue: '#416a96', navy: '#273651', lavender: '#a79cc0', purple: '#66497a', pink: '#cf9aa2', rose: '#b87f83'
}

export function parseColor(raw: string): Rgb {
  const value = NAMED[raw.trim().toLowerCase()] ?? raw.trim()
  const short = /^#?([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(value)
  const hex = short ? short.slice(1).map((c) => c + c).join('') : /^#?([0-9a-f]{6})$/i.exec(value)?.[1]
  if (!hex) throw new Error(`Unknown color '${raw}'. Use #rrggbb or one of: ${Object.keys(NAMED).join(', ')}`)
  return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as Rgb
}

export function colorsIn(text: string): string[] {
  const words = text.toLowerCase().match(/#[0-9a-f]{6}|[a-z]+/g) ?? []
  return [...new Set(words.filter((w) => w.startsWith('#') || w in NAMED))]
}

export const srgbToLinear = (c: number): number => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4))

export const mixRgb = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]

export const scaleRgb = (a: Rgb, k: number): Rgb => [a[0] * k, a[1] * k, a[2] * k]
