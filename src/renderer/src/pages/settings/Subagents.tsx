import { useState } from 'react'
import { Plus, Trash } from '@phosphor-icons/react'
import { ACCESS_LEVELS, maxDelegatedAccess, type AgentAccess } from '@shared/access'
import { EFFORT_OPTIONS, normalizeEffort, normalizeEffortOrNull } from '@shared/effort'
import { DEFAULT_TIER_INSTRUCTIONS, type AgentTier, type SubagentSettings, type ThinkingLevel } from '@shared/types'
import { useSyncEffect } from '@/lib/hooks'
import { useApp } from '@/lib/store'
import { ModelPicker } from '@/components/ModelPicker'
import { Button, IconButton, Input, Select, Switch, Textarea, confirmAction } from '@/components/ui'
import { Group, NumberInput, Row } from './parts'

export function SubagentSection({ value }: { value: SubagentSettings }) {
  const update = useApp((s) => s.updateSettings)
  const set = (patch: Partial<SubagentSettings>) => void update({ subagents: { ...value, ...patch } })
  const [instructions, setInstructions] = useState(value.instructions)
  useSyncEffect(() => setInstructions(value.instructions), [value.instructions])
  return (
    <>
      <Group title="Defaults">
        <Row label="On for new chats" track="subagents.enabledByDefault">
          <Switch checked={value.enabledByDefault} onChange={(enabledByDefault) => set({ enabledByDefault })} />
        </Row>
        <Row label="Model">
          <ModelPicker className="w-72 mobile:w-full" value={value.model} onChange={(model) => set({ model })} allowNone noneLabel="Same as the chat" />
        </Row>
        <Row label="Checks" hint="The model verifiers run on, such as the review checks in Build mode. Another model family than the one that builds catches more.">
          <ModelPicker className="w-72 mobile:w-full" value={value.reviewModel ?? null} onChange={(reviewModel) => set({ reviewModel })} allowNone noneLabel="Same as other subagents" />
        </Row>
        <Row label="Thinking" track="subagents.thinking">
          <select
            value={value.thinking === 'inherit' ? 'inherit' : normalizeEffort(value.thinking)}
            onChange={(e) => set({ thinking: e.target.value as SubagentSettings['thinking'] })}
            className="h-8 w-44 rounded-md border border-line bg-panel px-2 text-ui text-fg outline-none focus:border-crimson-line mobile:w-full"
          >
            <option value="inherit">Same as the chat</option>
            {EFFORT_OPTIONS.map((e) => (
              <option key={e.value} value={e.value}>
                {e.label}
              </option>
            ))}
          </select>
        </Row>
      </Group>
      <Group title="Limits">
        <Row label="Steps per subagent" track="subagents.maxTurns" hint="A subagent stops and reports back after this many steps.">
          <NumberInput value={value.maxTurns} min={1} max={100} onCommit={(maxTurns) => set({ maxTurns })} />
        </Row>
        <Row label="Running at once" track="subagents.maxParallel" hint="More run sooner but share your model’s rate limit.">
          <NumberInput value={value.maxParallel} min={1} max={16} onCommit={(maxParallel) => set({ maxParallel })} />
        </Row>
      </Group>
      <Group title="Permissions">
        <Row label="Delegated jobs may" track="subagents.maxAccess" hint="The most a subagent may do. The chat’s own access still caps it: in Plan mode every subagent is a Reader.">
          <select
            aria-label="Delegated jobs may"
            value={maxDelegatedAccess(value)}
            onChange={(e) => {
              const maxAccess = e.target.value as AgentAccess
              set({ maxAccess, allowWorkers: maxAccess !== 'reader' })
            }}
            className="h-8 rounded-lg border border-line bg-bg px-2 text-ui text-fg outline-none focus:border-line-strong"
          >
            {ACCESS_LEVELS.map((l) => (
              <option key={l.value} value={l.value}>
                {l.label}: {l.sub.charAt(0).toLowerCase() + l.sub.slice(1)}
              </option>
            ))}
          </select>
        </Row>
      </Group>
      <Group title="Instructions">
        <div className="grid gap-2 p-4">
          <Textarea
            rows={4}
            value={instructions}
            aria-label="Instructions for plain jobs"
            placeholder="Rules every plain job follows (on top of its reasoning level's)…"
            onChange={(e) => setInstructions(e.target.value)}
            onBlur={() => instructions !== value.instructions && set({ instructions })}
          />
        </div>
        <div className="flex items-center gap-3 border-t border-line p-4 text-ui text-muted">
          <span className="flex-1">Saved agents</span>
          <Button size="sm" onClick={() => useApp.getState().setPage('agents')}>
            Open Agents
          </Button>
        </div>
      </Group>
    </>
  )
}

export function TierSection({ tiers }: { tiers: AgentTier[] }) {
  const update = useApp((s) => s.updateSettings)
  const save = (next: AgentTier[]) => void update({ agentTiers: next })
  const patch = (id: string, p: Partial<AgentTier>) => save(tiers.map((t) => (t.id === id ? { ...t, ...p } : t)))
  const add = () => save([...tiers, { id: `tier_${Math.random().toString(36).slice(2, 10)}`, name: 'New level', model: null, thinking: 'medium', purpose: '', instructions: '' }])
  const remove = async (t: AgentTier) => {
    if (tiers.length <= 1) return
    if (!(await confirmAction('Agents set to it fall back to the subagent defaults.', { title: `Remove ${t.name}?`, confirmLabel: 'Remove', danger: true }))) return
    save(tiers.filter((x) => x.id !== t.id))
  }
  return (
    <Group title="Reasoning levels">
      {tiers.map((t) => (
        <TierRow key={t.id} tier={t} canRemove={tiers.length > 1} onChange={(p) => patch(t.id, p)} onRemove={() => void remove(t)} />
      ))}
      <div className="px-4 py-3">
        <Button size="sm" icon={<Plus size={13} />} onClick={add}>
          Add level
        </Button>
      </div>
    </Group>
  )
}

function TierRow({ tier, canRemove, onChange, onRemove }: { tier: AgentTier; canRemove: boolean; onChange(p: Partial<AgentTier>): void; onRemove(): void }) {
  const [name, setName] = useState(tier.name)
  const [purpose, setPurpose] = useState(tier.purpose)
  useSyncEffect(() => setName(tier.name), [tier.name])
  const [instructions, setInstructions] = useState(tier.instructions)
  useSyncEffect(() => setPurpose(tier.purpose), [tier.purpose])
  useSyncEffect(() => setInstructions(tier.instructions), [tier.instructions])
  const preset = DEFAULT_TIER_INSTRUCTIONS[tier.id]
  return (
    <div className="grid gap-2.5 px-4 py-3.5">
      <div className="flex items-center gap-2 mobile:flex-wrap">
        <Input
          className="w-40 mobile:w-full"
          value={name}
          aria-label="Reasoning level name"
          onChange={(e) => setName(e.target.value)}
          onBlur={() => (name.trim() && name !== tier.name ? onChange({ name: name.trim() }) : setName(tier.name))}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
        <ModelPicker className="min-w-0 flex-1 mobile:w-full" value={tier.model} onChange={(model) => onChange({ model })} allowNone noneLabel="Chat's model" />
        <Select className="w-32 mobile:w-full" aria-label="Effort" value={normalizeEffortOrNull(tier.thinking) ?? 'chat'} onChange={(e) => onChange({ thinking: e.target.value === 'chat' ? null : (e.target.value as ThinkingLevel) })}>
          <option value="chat">Chat's</option>
          {EFFORT_OPTIONS.map((e) => (
            <option key={e.value} value={e.value}>
              {e.label}
            </option>
          ))}
        </Select>
        <IconButton aria-label={`Remove ${tier.name}`} title={canRemove ? 'Remove tier' : 'At least one tier must remain'} disabled={!canRemove} onClick={onRemove}>
          <Trash size={14} />
        </IconButton>
      </div>
      <Textarea rows={2} value={purpose} aria-label="Purpose" placeholder="Meant for…" onChange={(e) => setPurpose(e.target.value)} onBlur={() => purpose !== tier.purpose && onChange({ purpose })} />
      <label htmlFor={`tier-instructions-${tier.id}`} className="px-0.5 text-caption font-medium text-dim">
        Instructions
      </label>
      <Textarea
        id={`tier-instructions-${tier.id}`}
        rows={5}
        value={instructions}
        aria-label="Instructions"
        placeholder="Rules every job at this level follows…"
        onChange={(e) => setInstructions(e.target.value)}
        onBlur={() => instructions !== tier.instructions && onChange({ instructions })}
      />
      <div className="flex items-center justify-between gap-3">
        {preset !== undefined && tier.instructions !== preset && (
          <button type="button" className="shrink-0 text-caption text-dim hover:text-fg" onClick={() => onChange({ instructions: preset })}>
            Reset to default
          </button>
        )}
      </div>
    </div>
  )
}
