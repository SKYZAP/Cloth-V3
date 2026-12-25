import type { UsageSource } from '@shared/types'

export const SERIES = [
  'var(--color-series-1)',
  'var(--color-series-2)',
  'var(--color-series-3)',
  'var(--color-series-4)',
  'var(--color-series-5)',
  'var(--color-series-6)',
  'var(--color-series-7)',
  'var(--color-series-8)'
]
export const OTHER = 'var(--color-series-other)'
export const INPUT = 'var(--color-series-input)'
export const OUTPUT = 'var(--color-series-output)'

export const SOURCE: Record<UsageSource, { label: string; color: string }> = {
  chat: { label: 'Chat', color: SERIES[0] },
  workflow: { label: 'Automations', color: SERIES[1] },
  skills: { label: 'Skill tests', color: SERIES[2] },
  knowledge: { label: 'Knowledge', color: SERIES[3] },
  mcp: { label: 'MCP clients', color: SERIES[4] },
  builder: { label: 'Automation builder', color: SERIES[5] },
  tools: { label: 'Extensions', color: SERIES[6] },
  other: { label: 'Other', color: OTHER }
}

export const VIA: Record<string, { label: string; color: string }> = {
  slash: { label: '/ command', color: SERIES[0] },
  tool: { label: 'agent', color: SERIES[7] },
  mcp: { label: 'MCP', color: SERIES[4] },
  workflow: { label: 'flow', color: SERIES[1] }
}

export const TOOL_KIND: Record<string, { label: string; color: string }> = {
  builtin: { label: 'built-in', color: SERIES[1] },
  mcp: { label: 'MCP', color: SERIES[4] },
  custom: { label: 'custom', color: SERIES[5] }
}

const HEAT = [1, 2, 3, 4, 5, 6].map((n) => `var(--color-heat-${n})`)
export const heat = (share: number): string => HEAT[Math.min(HEAT.length - 1, Math.max(0, Math.ceil(share * HEAT.length) - 1))]!

export function assignModelSlots(known: Record<string, number>, models: string[]): Record<string, number> {
  const next = { ...known }
  const used = new Set(Object.values(next))
  for (const m of models) {
    if (m in next) continue
    const free = SERIES.findIndex((_, i) => !used.has(i))
    if (free < 0) break
    next[m] = free
    used.add(free)
  }
  return next
}

export const modelColor = (slots: Record<string, number>, key: string): string => (key in slots ? SERIES[slots[key]!]! : OTHER)
