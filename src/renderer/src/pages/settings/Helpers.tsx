import { useRef, useState } from 'react'
import clsx from 'clsx'
import { ArrowUpRight, CaretDown, CaretRight, Plus } from '@phosphor-icons/react'
import { maxDelegatedAccess, type AgentAccess } from '@shared/access'
import { EFFORT_OPTIONS, normalizeEffort, normalizeEffortOrNull } from '@shared/effort'
import { plural } from '@shared/text'
import { DEFAULT_TIER_INSTRUCTIONS, type AgentTier, type SubagentSettings, type ThinkingLevel } from '@shared/types'
import { useSyncEffect } from '@/lib/hooks'
import { openSettingsView } from '@/lib/settings-place'
import { useApp } from '@/lib/store'
import { ModelPicker } from '@/components/ModelPicker'
import { Button, Field, Input, Select, Switch, Textarea, confirmAction } from '@/components/ui'
import { NumberInput, Row, useSettings, WIDE } from './parts'

const MAY: { value: AgentAccess; label: string }[] = [
  { value: 'reader', label: 'Only read' },
  { value: 'writer', label: 'Read and change files' },
  { value: 'operator', label: 'Change files and run commands' }
]

function useHelpers(): [SubagentSettings, (patch: Partial<SubagentSettings>) => void] {
  const [s, update] = useSettings()
  return [s.subagents, (patch) => update({ subagents: { ...s.subagents, ...patch } })]
}

export function HelpersOnRow() {
  const [h, set] = useHelpers()
  return (
    <Row id="helpersOn">
      <Switch checked={h.enabledByDefault} onChange={(enabledByDefault) => set({ enabledByDefault })} />
    </Row>
  )
}

export function HelperModelRow() {
  const [h, set] = useHelpers()
  return (
    <Row id="helperModel">
      <ModelPicker className={WIDE} value={h.model} onChange={(model) => set({ model })} allowNone noneLabel="Same as the chat" />
    </Row>
  )
}

export function HelperAccessRow() {
  const [h, set] = useHelpers()
  const pick = (maxAccess: AgentAccess) => set({ maxAccess, allowWorkers: maxAccess !== 'reader' })
  return (
    <Row id="helperAccess">
      <Select className={WIDE} aria-label="Helper permissions" value={maxDelegatedAccess(h)} onChange={(e) => pick(e.target.value as AgentAccess)}>
        {MAY.map((l) => (
          <option key={l.value} value={l.value}>
            {l.label}
          </option>
        ))}
      </Select>
    </Row>
  )
}

export function HelperThinkingRow() {
  const [h, set] = useHelpers()
  return (
    <Row id="helperThinking">
      <Select className={WIDE} aria-label="Helper thinking" value={h.thinking === 'inherit' ? 'inherit' : normalizeEffort(h.thinking)} onChange={(e) => set({ thinking: e.target.value as SubagentSettings['thinking'] })}>
        <option value="inherit">Same as the chat</option>
        {EFFORT_OPTIONS.map((e) => (
          <option key={e.value} value={e.value}>
            {e.label}
          </option>
        ))}
      </Select>
    </Row>
  )
}

export function SavedAgentsRow() {
  return (
    <Row id="savedAgents">
      <Button size="sm" trailingIcon={<ArrowUpRight size={13} aria-hidden="true" />} onClick={() => useApp.getState().setPage('agents')}>
        Open Agents
      </Button>
    </Row>
  )
}

export function ReviewModelRow() {
  const [h, set] = useHelpers()
  return (
    <Row id="reviewModel">
      <ModelPicker className={WIDE} value={h.reviewModel ?? null} onChange={(reviewModel) => set({ reviewModel })} allowNone noneLabel="Same as other helpers" />
    </Row>
  )
}

export function HelperStepsRow() {
  const [h, set] = useHelpers()
  return (
    <Row id="helperSteps">
      <NumberInput value={h.maxTurns} min={1} max={100} unit="steps" showRange onCommit={(maxTurns) => set({ maxTurns })} />
    </Row>
  )
}

export function HelperParallelRow() {
  const [h, set] = useHelpers()
  return (
    <Row id="helperParallel">
      <NumberInput value={h.maxParallel} min={1} max={16} unit="helpers" showRange onCommit={(maxParallel) => set({ maxParallel })} />
    </Row>
  )
}

export function LevelsRow() {
  const [s] = useSettings()
  return (
    <Row id="levels" hint={plural(s.agentTiers.length, 'level')}>
      <Button size="sm" trailingIcon={<CaretRight size={13} aria-hidden="true" />} onClick={() => openSettingsView('levels')}>
        Edit
      </Button>
    </Row>
  )
}

export function HelperRulesRow() {
  const [h] = useHelpers()
  const hasRules = !!h.instructions.trim()
  return (
    <Row id="helperRules" hint={hasRules ? 'Custom rules set' : 'No custom rules'}>
      <Button size="sm" trailingIcon={<CaretRight size={13} aria-hidden="true" />} onClick={() => openSettingsView('helperRules')}>
        {hasRules ? 'Edit' : 'Add'}
      </Button>
    </Row>
  )
}

export function HelperRulesView() {
  const [h, set] = useHelpers()
  const [text, setText] = useState(h.instructions)
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved'>('idle')
  const latestRef = useRef({ text, saved: h.instructions, set })
  latestRef.current = { text, saved: h.instructions, set }
  useSyncEffect(() => setText(h.instructions), [h.instructions])
  useSyncEffect(() => {
    if (text === h.instructions) return
    setStatus('saving')
    const t = setTimeout(() => {
      set({ instructions: text })
      setStatus('saved')
    }, 500)
    return () => clearTimeout(t)
  }, [text, h.instructions])
  useSyncEffect(
    () => () => {
      const cur = latestRef.current
      if (cur.text !== cur.saved) cur.set({ instructions: cur.text })
    },
    []
  )
  return (
    <div className="space-y-2">
      <Textarea rows={14} value={text} aria-label="Rules helpers follow" placeholder="Write the rules every helper follows…" onChange={(e) => setText(e.target.value)} onBlur={() => text !== h.instructions && (set({ instructions: text }), setStatus('saved'))} />
      <p role="status" className="text-caption text-dim">
        {status === 'saving' ? 'Saving…' : status === 'saved' ? 'Saved automatically' : 'Saves automatically'}
      </p>
    </div>
  )
}

export function LevelsView() {
  const [s, update] = useSettings()
  const tiers = s.agentTiers
  const [open, setOpen] = useState<string | null>(null)
  const save = (agentTiers: AgentTier[]) => update({ agentTiers })
  const add = () => {
    const id = `tier_${Math.random().toString(36).slice(2, 10)}`
    save([...tiers, { id, name: 'New level', model: null, thinking: 'medium', purpose: '', instructions: '' }])
    setOpen(id)
  }
  const remove = async (t: AgentTier) => {
    if (!(await confirmAction('Agents set to it use the helper settings instead.', { title: `Remove ${t.name}?`, confirmLabel: 'Remove', danger: true }))) return
    save(tiers.filter((x) => x.id !== t.id))
  }
  return (
    <>
      {tiers.map((t) => (
        <Level key={t.id} tier={t} open={open === t.id} onToggle={() => setOpen(open === t.id ? null : t.id)} onChange={(p) => save(tiers.map((x) => (x.id === t.id ? { ...x, ...p } : x)))} onRemove={tiers.length > 1 ? () => void remove(t) : undefined} />
      ))}
      <Button className="mt-3" icon={<Plus size={13} />} onClick={add}>
        Add a level
      </Button>
    </>
  )
}

function Level({ tier: t, open, onToggle, onChange, onRemove }: { tier: AgentTier; open: boolean; onToggle(): void; onChange(p: Partial<AgentTier>): void; onRemove?(): void }) {
  const effort = EFFORT_OPTIONS.find((e) => e.value === normalizeEffortOrNull(t.thinking))?.label
  return (
    <section className="border-t border-line first:border-t-0">
      <button type="button" aria-expanded={open} onClick={onToggle} className="flex min-h-14 w-full items-center gap-3 rounded-md text-left text-ui outline-none focus-visible:ring-2 focus-visible:ring-crimson-line">
        <span className="min-w-0 flex-1 truncate font-medium">{t.name}</span>
        <span className="truncate text-muted">{t.model?.modelId ?? 'Same model as the chat'}</span>
        {effort && <span className="shrink-0 text-muted">{effort}</span>}
        <CaretDown size={13} className={clsx('shrink-0 text-dim transition-transform', open && 'rotate-180')} aria-hidden="true" />
      </button>
      {open && <LevelForm tier={t} onChange={onChange} onRemove={onRemove} />}
    </section>
  )
}

function LevelForm({ tier: t, onChange, onRemove }: { tier: AgentTier; onChange(p: Partial<AgentTier>): void; onRemove?(): void }) {
  const [name, setName] = useState(t.name)
  const [purpose, setPurpose] = useState(t.purpose)
  const [instructions, setInstructions] = useState(t.instructions)
  const flushRef = useRef<() => void>(() => undefined)
  useSyncEffect(() => setInstructions(t.instructions), [t.instructions])
  flushRef.current = () => {
    const patch: Partial<AgentTier> = {}
    const nextName = name.trim()
    if (nextName && nextName !== t.name) patch.name = nextName
    if (purpose !== t.purpose) patch.purpose = purpose
    if (instructions !== t.instructions) patch.instructions = instructions
    if (Object.keys(patch).length) onChange(patch)
  }
  useSyncEffect(() => () => flushRef.current(), [])
  const preset = DEFAULT_TIER_INSTRUCTIONS[t.id]
  return (
    <div className="grid gap-3 pb-4">
      <div className="grid gap-3 @min-[560px]:grid-cols-3">
        <Field label="Name">
          <Input value={name} onChange={(e) => setName(e.target.value)} onBlur={() => (name.trim() ? name.trim() !== t.name && onChange({ name: name.trim() }) : setName(t.name))} />
        </Field>
        <Field label="Model">
          <ModelPicker className="w-full" value={t.model} onChange={(model) => onChange({ model })} allowNone noneLabel="Same as the chat" />
        </Field>
        <Field label="Thinking">
          <Select value={normalizeEffortOrNull(t.thinking) ?? 'chat'} onChange={(e) => onChange({ thinking: e.target.value === 'chat' ? null : (e.target.value as ThinkingLevel) })}>
            <option value="chat">Same as the chat</option>
            {EFFORT_OPTIONS.map((e) => (
              <option key={e.value} value={e.value}>
                {e.label}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <Field label="Used for">
        <Textarea rows={2} value={purpose} onChange={(e) => setPurpose(e.target.value)} onBlur={() => purpose !== t.purpose && onChange({ purpose })} />
      </Field>
      <Field label="Rules">
        <Textarea rows={5} value={instructions} onChange={(e) => setInstructions(e.target.value)} onBlur={() => instructions !== t.instructions && onChange({ instructions })} />
      </Field>
      <div className="flex gap-2">
        {preset !== undefined && t.instructions !== preset && (
          <Button size="sm" onClick={() => onChange({ instructions: preset })}>
            Put back the rules
          </Button>
        )}
        {onRemove && (
          <Button size="sm" variant="danger" onClick={onRemove}>
            Remove
          </Button>
        )}
      </div>
    </div>
  )
}
