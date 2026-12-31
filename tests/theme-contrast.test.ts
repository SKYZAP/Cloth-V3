import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { WINDOW_COLORS } from '@shared/theme'
import { REPO } from './helpers'

const css = readFileSync(join(REPO, 'src/renderer/src/styles.css'), 'utf8')

function tokens(start: string, end: string): Record<string, string> {
  const from = css.indexOf(start)
  return Object.fromEntries([...css.slice(from, css.indexOf(end, from)).matchAll(/--((?:text-)?color-[\w-]+):\s*([^;]+);/g)].map((m) => [m[1].replace(/^color-/, ''), m[2].trim()]))
}

const dark = tokens('@theme {', '\n}')
const lightOnly = tokens(":root[data-theme='light'] {", '\n  }')
const light = { ...dark, ...lightOnly }

type Rgb = [number, number, number]
const NONE: Rgb = [0, 0, 0]

function over(value: string, under: Rgb = NONE): Rgb {
  const hex = /^#([0-9a-f]{6})$/i.exec(value)?.[1]
  if (hex) return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)]
  const m = /^rgb\((\d+) (\d+) (\d+) \/ ([\d.]+)\)$/.exec(value)
  if (!m) throw new Error(`Not a colour this test reads: ${value}`)
  const mix = (i: 0 | 1 | 2) => Number(m[i + 1]) * Number(m[4]) + under[i] * (1 - Number(m[4]))
  return [mix(0), mix(1), mix(2)]
}

const luminance = (c: Rgb) => c.map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((n, v, i) => n + v * [0.2126, 0.7152, 0.0722][i], 0)

function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

const CODE = ['prose', 'dim', 'syntax-string', 'syntax-number', 'syntax-keyword', 'syntax-type']
const TEXT = ['fg', 'muted', 'text-color-crimson-hi', 'crimson-text', 'danger', 'danger-hi', 'cancel', 'cancel-text', 'ok', 'warn', 'info', 'skill', 'agent', 'mode', 'ospec', ...CODE]
const TERMINAL = ['red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white'].flatMap((n) => [`term-${n}`, `term-${n}-hi`]).concat('term-black-hi')
const BADGES = [['crimson-text', 'crimson-soft'], ['danger-hi', 'danger-soft'], ['skill', 'skill-soft'], ['agent', 'agent-soft'], ['mode', 'mode-soft'], ['ospec', 'ospec-soft']]

describe.each([
  ['dark' as const, dark],
  ['light' as const, light]
])('the %s theme', (name, t) => {
  const low = (text: string[], surfaces: string[], least = 4.5) =>
    text.flatMap((c) => surfaces.map((s) => ({ c, s, ratio: contrast(over(t[c]), over(t[s])) }))).flatMap((r) => (r.ratio < least ? [`${r.c} on ${r.s}: ${r.ratio.toFixed(2)}`] : []))

  it('has readable text on every surface', () => {
    expect(low(TEXT, ['bg', 'panel', 'elev'])).toEqual([])
  })

  it('has stronger small text in the sidebar', () => {
    const start = name === 'light' ? ":root[data-theme='light'] [data-sidebar] {" : '\n  [data-sidebar] {'
    const sidebar = tokens(start, '}')
    expect(Object.keys(sidebar)).toEqual(['muted', 'dim'])
    for (const c of ['muted', 'dim']) expect(contrast(over(sidebar[c]), over(t.panel))).toBeGreaterThanOrEqual(7)
  })

  it('has a readable terminal and readable code', () => {
    expect([...low(TERMINAL, ['panel']), ...low(CODE, ['code'])]).toEqual([])
  })

  it('has readable words on the soft colour behind badges', () => {
    const ratios = BADGES.map(([text, soft]) => ({ text, ratio: contrast(over(t[text]), over(t[soft], over(t.panel))) }))
    expect(ratios.filter((r) => r.ratio < 4.5)).toEqual([])
  })

  it('has white words that read on crimson, and charts that stand out', () => {
    expect(contrast([255, 255, 255], over(t.crimson))).toBeGreaterThanOrEqual(4.5)
    expect(low(Object.keys(t).filter((k) => /^series-\d$/.test(k)), ['panel'], 3)).toEqual([])
  })

  it('gives the window its colour before the page loads', () => {
    expect(WINDOW_COLORS[name]).toBe(t.shell)
  })
})

it('gives light its own value for every colour not shared on purpose', () => {
  expect(Object.keys(dark).filter((k) => !(k in lightOnly))).toEqual(['crimson', 'crimson-lo'])
})
