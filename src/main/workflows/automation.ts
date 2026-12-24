import type { Automation, AutomationCommands, AutomationWatch, WorkflowEdge, WorkflowNode } from '@shared/types'

export function automationGraph(a: Automation): { nodes: WorkflowNode[]; edges: WorkflowEdge[] } {
  return {
    nodes: [
      { id: 'n_trigger', type: 'trigger', position: { x: 0, y: 120 }, data: { key: 'trigger', label: 'Start', defaultInput: '{}' } },
      {
        id: 'n_agent',
        type: 'agent',
        position: { x: 320, y: 100 },
        data: { key: 'result', label: 'Do the task', automation: true, prompt: a.prompt, agentId: a.agentId, tools: a.tools, servers: a.servers, collectionIds: a.collectionIds, skills: a.skills, commands: a.commands, maxTurns: 24 }
      },
      { id: 'n_out', type: 'output', position: { x: 640, y: 120 }, data: { key: 'output', label: 'Output', value: '{{result}}' } }
    ],
    edges: [
      { id: 'e1', source: 'n_trigger', target: 'n_agent' },
      { id: 'e2', source: 'n_agent', target: 'n_out' }
    ]
  }
}

export const DRAFT_AUTOMATION_SYSTEM = `You set up an automation: a prompt an AI agent runs on a schedule, when something changes, or by hand.
From the user's description, reply with ONLY a JSON object, no prose:
{"name": string, "steps": string[], "tell": string | null, "tools": string[], "servers": [{"id": string, "tools": string[] | null}], "collectionIds": string[], "skills": string[], "watch": null | {"kind": "url", "url": string, "everyMinutes": 60}, "cron": string | null, "workspace": string | null, "commands": string[]}
- name: 2 to 5 words, sentence case (e.g. "Morning news brief").
- steps: the task as 1 to 5 short, complete instructions in order, in plain words the person can read and change (e.g. ["Run the tests with npm test", "If something broke, explain why in plain words"]). Leave out when it runs and how it reports.
- tell: when the person wants to hear about it, in their words (e.g. "Only if a test fails"); null when they don't say.
- tools, servers, collectionIds, skills: pick only from the Available list, exactly as written, and only what the task needs. Use [] when none fit.
- watch: null unless the description clearly asks to react to a web page changing: {"kind": "url", "url": "...", "everyMinutes": 60}.
- cron: a 5-field cron expression in local time (e.g. "30 8 * * 1-5" for 8:30 on weekdays); null when it should run only on changes or by hand.
- workspace: a folder path only if the description names one; else null.
- commands: how the terminal commands the task needs start (e.g. ["npm test"]), as few and as exact as possible; [] when it needs none. The person checks them.`

export function draftName(raw: string, description: string): string {
  const words = (raw.replace(/["“”]/g, '').trim() || description).split(/\s+/).filter(Boolean).slice(0, 5)
  const name = words.join(' ').slice(0, 40).replace(/[.,;:!?]+$/, '').trim() || 'New automation'
  return name.charAt(0).toUpperCase() + name.slice(1)
}

export function cleanAutomation(a: Automation | null | undefined): Automation | null {
  if (!a) return null
  const list = (v: unknown) => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && !!x.trim()))] : [])
  return {
    prompt: String(a.prompt ?? ''),
    agentId: a.agentId || null,
    tools: list(a.tools),
    servers: (Array.isArray(a.servers) ? a.servers : []).filter((s) => s && typeof s.id === 'string').map((s) => ({ id: s.id, tools: Array.isArray(s.tools) ? list(s.tools) : null })),
    collectionIds: list(a.collectionIds),
    skills: list(a.skills),
    ...(a.deliver ? { deliver: a.deliver } : {}),
    ...(a.collectionId ? { collectionId: a.collectionId } : {}),
    watch: cleanWatch(a.watch),
    commands: cleanCommands(a.commands)
  }
}

function cleanWatch(w: AutomationWatch | null | undefined): AutomationWatch | null {
  if (!w) return null
  const every = (n: unknown) => Math.min(24 * 60, Math.max(1, Math.round(Number(n) || 15)))
  if (w.kind === 'url') return { kind: 'url', url: String(w.url ?? '').trim(), everyMinutes: every(w.everyMinutes) }
  if (w.kind === 'mcp') return { kind: 'mcp', serverId: String(w.serverId ?? ''), tool: String(w.tool ?? ''), args: w.args && typeof w.args === 'object' ? w.args : {}, everyMinutes: every(w.everyMinutes) }
  return null
}

function cleanCommands(c: AutomationCommands | null | undefined): AutomationCommands | null {
  if (!c) return null
  if (c.mode === 'container') return { mode: 'container', image: String(c.image ?? '').trim() || 'node:22', network: c.network !== false, ...(c.empty ? { empty: true } : {}) }
  if (c.mode === 'allowlist') return { mode: 'allowlist', allow: [...new Set((Array.isArray(c.allow) ? c.allow : []).map((x) => String(x).trim().replace(/\s+/g, ' ')).filter(Boolean))] }
  return null
}

export function changeNote(input: unknown): string {
  const i = input as { changed?: unknown; now?: unknown } | null
  if (!i?.changed) return ''
  return `\n\nThis run started because ${String(i.changed)} changed. What it says now:\n\n${String(i.now ?? '').slice(0, 4000)}`
}
