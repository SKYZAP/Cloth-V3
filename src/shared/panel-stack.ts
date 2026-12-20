export type PanelTab = 'overview' | 'setup' | 'terminal' | 'files' | 'git' | 'agents' | 'spec' | 'swatches'
export const PANEL_TABS: readonly PanelTab[] = ['overview', 'setup', 'files', 'terminal', 'git', 'agents', 'spec', 'swatches']
export const MAX_STACK = 3
export const MIN_SECTION = 120

export interface PanelStack {
  stack: PanelTab[]
  sizes: number[]
  focus: number
}

const isTab = (t: unknown): t is PanelTab => typeof t === 'string' && (PANEL_TABS as readonly string[]).includes(t)
const RENAMED: Record<string, PanelTab> = { openspec: 'spec' }
const upgrade = (t: unknown): unknown => (typeof t === 'string' && RENAMED[t]) || t
const even = (n: number) => Array.from({ length: n }, () => 1 / n)

function normalize(sizes: unknown, n: number): number[] {
  if (!Array.isArray(sizes) || sizes.length !== n || !sizes.every((s) => typeof s === 'number' && Number.isFinite(s) && s > 0)) return even(n)
  const sum = (sizes as number[]).reduce((a, b) => a + b, 0)
  return (sizes as number[]).map((s) => s / sum)
}

export function migrate(raw: unknown): PanelStack {
  const r = (raw && typeof raw === 'object' ? raw : {}) as { stack?: unknown; sizes?: unknown; focus?: unknown; tab?: unknown }
  let stack: PanelTab[] = []
  if (Array.isArray(r.stack)) for (const t of r.stack.map(upgrade)) if (isTab(t) && !stack.includes(t) && stack.length < MAX_STACK) stack.push(t)
  const tab = upgrade(r.tab)
  if (!stack.length) stack = [isTab(tab) ? tab : 'setup']
  const sizes = Array.isArray(r.stack) && r.stack.length === stack.length ? normalize(r.sizes, stack.length) : even(stack.length)
  const focus = typeof r.focus === 'number' && Number.isInteger(r.focus) && r.focus >= 0 && r.focus < stack.length ? r.focus : 0
  return { stack, sizes, focus }
}

export function focusSection(s: PanelStack, index: number): PanelStack {
  return index >= 0 && index < s.stack.length && index !== s.focus ? { ...s, focus: index } : s
}

export function focusOrReplace(s: PanelStack, tab: PanelTab): PanelStack {
  const at = s.stack.indexOf(tab)
  if (at >= 0) return focusSection(s, at)
  const focus = Math.min(Math.max(0, s.focus), s.stack.length - 1)
  return { ...s, focus, stack: s.stack.map((t, i) => (i === focus ? tab : t)) }
}

export const canStack = (s: PanelStack) => s.stack.length < MAX_STACK

export function stackBelow(s: PanelStack, tab: PanelTab): PanelStack {
  const at = s.stack.indexOf(tab)
  if (at >= 0) return focusSection(s, at)
  if (!canStack(s)) return s
  const n = s.stack.length
  return { stack: [...s.stack, tab], sizes: [...s.sizes.map((x) => (x * n) / (n + 1)), 1 / (n + 1)], focus: n }
}

export function unstack(s: PanelStack, index: number): PanelStack {
  if (s.stack.length <= 1 || index < 0 || index >= s.stack.length) return s
  const heir = index > 0 ? index - 1 : 1
  const sizes = s.sizes.map((x, i) => (i === heir ? x + s.sizes[index] : x)).filter((_, i) => i !== index)
  const stack = s.stack.filter((_, i) => i !== index)
  const focus = s.focus === index ? (index > 0 ? index - 1 : 0) : s.focus > index ? s.focus - 1 : s.focus
  return { stack, sizes: normalize(sizes, stack.length), focus }
}

export function resize(sizes: readonly number[], index: number, delta: number, total: number, min = MIN_SECTION): number[] {
  if (index < 0 || index + 1 >= sizes.length || !(total > 0)) return [...sizes]
  const a = sizes[index] * total
  const b = sizes[index + 1] * total
  if (a + b < 2 * min) return [...sizes]
  const nextA = Math.min(Math.max(a + delta, min), a + b - min)
  const out = [...sizes]
  out[index] = nextA / total
  out[index + 1] = (a + b - nextA) / total
  return out
}

export const shownTabs = (s: PanelStack, mobile: boolean): PanelTab[] => (mobile ? s.stack.slice(0, 1) : s.stack)

export function showTab(s: PanelStack, tab: PanelTab, mobile: boolean): PanelStack {
  return mobile ? { stack: [tab], sizes: [1], focus: 0 } : focusOrReplace(s, tab)
}
