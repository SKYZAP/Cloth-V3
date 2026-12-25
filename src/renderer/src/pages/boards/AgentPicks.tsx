import type { BoardAgents } from '@shared/boards'
import type { Agent } from '@shared/types'
import { Select } from '@/components/ui'

const STEPS: [keyof BoardAgents, string][] = [
  ['planner', 'Spec'],
  ['implementer', 'Build'],
  ['reviewer', 'Review']
]

export function AgentPicks({ value, onChange, agents }: { value: BoardAgents; onChange(v: BoardAgents): void; agents: Agent[] }) {
  return (
    <div className="grid gap-2">
      {STEPS.map(([key, label]) => (
        <label key={key} className="grid grid-cols-[72px_minmax(0,1fr)] items-center gap-2 text-ui text-muted">
          {label}
          <Select aria-label={`${label} agent`} value={agents.some((a) => a.id === value[key]) ? (value[key] ?? '') : ''} onChange={(e) => onChange({ ...value, [key]: e.target.value || null })}>
            <option value="">Cloth</option>
            {agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </Select>
        </label>
      ))}
    </div>
  )
}
