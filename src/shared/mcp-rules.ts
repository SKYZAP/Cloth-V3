import type { McpClientConfig, McpRule, McpRules } from './types'

const RULES: readonly McpRule[] = ['allow', 'ask', 'off']

export function rulesOf(c: Pick<McpClientConfig, 'approval' | 'rules'>): McpRules {
  const start: McpRule = c.approval === 'auto' ? 'allow' : 'ask'
  return { read: c.rules?.read ?? start, change: c.rules?.change ?? start }
}

export function ruleFor(c: Pick<McpClientConfig, 'approval' | 'rules'>, readOnly: boolean | undefined): McpRule {
  return readOnly ? rulesOf(c).read : rulesOf(c).change
}

export function withRule(c: Pick<McpClientConfig, 'approval' | 'rules'>, group: keyof McpRules, rule: McpRule): Pick<McpClientConfig, 'approval' | 'rules'> {
  const rules = { ...rulesOf(c), [group]: rule }
  return { rules, approval: rules.read === 'allow' && rules.change === 'allow' ? 'auto' : 'ask' }
}

export function readRules(value: unknown): McpRules | undefined {
  if (!value || typeof value !== 'object') return undefined
  const { read, change } = value as Partial<Record<keyof McpRules, unknown>>
  const known = (r: unknown) => RULES.find((x) => x === r)
  return { read: known(read) ?? 'ask', change: known(change) ?? 'ask' }
}

export function askWords(c: Pick<McpClientConfig, 'approval' | 'rules'>): string {
  const { read, change } = rulesOf(c)
  if (read === change) return read === 'allow' ? 'runs freely' : read === 'ask' ? 'asks first' : 'off'
  return change === 'off' ? 'only looks things up' : change === 'ask' ? 'asks before changes' : read === 'ask' ? 'asks before looking things up' : 'only makes changes'
}
