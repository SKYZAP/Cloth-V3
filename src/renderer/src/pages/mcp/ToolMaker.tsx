import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react'
import clsx from 'clsx'
import { AlertTriangle, ArrowLeft, Code2, Link2, MessageSquareText, Play, Plus, ShieldAlert, Sparkles, SquareTerminal, Trash2 } from 'lucide-react'
import type { CustomTool, CustomToolInput, CustomToolKind, ModelRef, ToolParam, ToolParamType, ToolRunResult } from '@shared/types'
import { api } from '@/lib/api'
import { attempt } from '@/lib/store'
import { isMobile } from '@/lib/platform'
import { duration } from '@/lib/format'
import { Button, Field, IconButton, Input, Select, Textarea, confirmAction } from '@/components/ui'
import { ModelPicker } from '@/components/ModelPicker'
import { Editor } from '@/components/Editor'

type Icon = typeof Link2

export const KINDS: Record<CustomToolKind, { label: string; icon: Icon; blurb: string }> = {
  http: { label: 'Web request', icon: Link2, blurb: 'Calls a web address (an API) and returns what it sends back.' },
  javascript: { label: 'JavaScript', icon: Code2, blurb: 'Runs a short script, for anything a request can’t do on its own.' },
  command: { label: 'Command', icon: SquareTerminal, blurb: 'Runs a program on this computer, like git or ImageMagick.' },
  prompt: { label: 'AI prompt', icon: MessageSquareText, blurb: 'Asks a model to do a small job and returns its answer.' }
}

const SETUP_TITLE: Record<CustomToolKind, string> = { http: 'Where does it call?', javascript: 'The script', command: 'Which program, with what?', prompt: 'What to ask the model' }

const STARTER: Record<CustomToolKind, Record<string, unknown>> = {
  http: { method: 'GET', url: '', headers: '{\n  "accept": "application/json"\n}', body: '', timeoutMs: 15000 },
  javascript: { code: 'return args', timeoutMs: 5000 },
  command: { command: '', args: '', cwd: '', timeoutMs: 15000 },
  prompt: { model: null, system: '', prompt: '' }
}

const PARAM_TYPES: { value: ToolParamType; label: string }[] = [
  { value: 'string', label: 'Text' },
  { value: 'number', label: 'Number' },
  { value: 'boolean', label: 'Yes or no' },
  { value: 'json', label: 'List or object' }
]

const waiting = (t: CustomTool) => !t.enabled

type Field = Pick<ToolParam, 'name' | 'type' | 'required' | 'description'>

function TryIt({ fields, run: runTool }: { fields: Field[]; run(args: Record<string, unknown>): Promise<ToolRunResult> }) {
  const [values, setValues] = useState<Record<string, string>>({})
  const [result, setResult] = useState<ToolRunResult | null>(null)
  const [running, setRunning] = useState(false)
  const run = async () => {
    const args: Record<string, unknown> = {}
    for (const p of fields) {
      const v = values[p.name] ?? ''
      if (!v.trim()) continue
      if (p.type === 'number') args[p.name] = Number(v)
      else if (p.type === 'boolean') args[p.name] = v === 'true'
      else if (p.type === 'json') {
        try {
          args[p.name] = JSON.parse(v)
        } catch {
          setResult({ ok: false, output: '', error: `${p.name} isn’t valid JSON. Check the brackets and quotes.`, durationMs: 0 })
          return
        }
      } else args[p.name] = v
    }
    setRunning(true)
    setResult(await runTool(args))
    setRunning(false)
  }
  return (
    <section aria-label="Test it" className="grid gap-2.5 border-t border-line pt-4">
      <h3 className="text-caption font-medium text-muted">Test it</h3>
      {fields.map((p) => (
        <label key={p.name} className="grid gap-1">
          <span className="font-mono text-caption text-muted" translate="no">
            {p.name}
            {!p.required && <span className="font-sans text-dim"> (optional)</span>}
          </span>
          {p.type === 'boolean' ? (
            <Select value={values[p.name] ?? ''} onChange={(e) => setValues((v) => ({ ...v, [p.name]: e.target.value }))}>
              <option value="">Leave out</option>
              <option value="true">Yes</option>
              <option value="false">No</option>
            </Select>
          ) : (
            <Input className="font-mono" spellCheck={false} autoComplete="off" placeholder={p.description ? `${p.description}…` : undefined} value={values[p.name] ?? ''} onChange={(e) => setValues((v) => ({ ...v, [p.name]: e.target.value }))} />
          )}
        </label>
      ))}
      <Button size="sm" className="justify-self-start" icon={<Play size={11} fill="currentColor" />} loading={running} onClick={() => void run()}>
        Run tool
      </Button>
      {result && (
        <div className="grid gap-1.5" aria-live="polite">
          <div className="flex items-center gap-2 text-caption">
            <span className={clsx('h-2 w-2 rounded-full', result.ok ? 'bg-ok' : 'bg-crimson')} aria-hidden="true" />
            <span className={result.ok ? 'text-ok' : 'text-danger-hi'}>{result.ok ? 'Worked' : 'Failed'}</span>
            <span className="text-dim">in {duration(result.durationMs)}</span>
          </div>
          <pre className={clsx('selectable max-h-64 overflow-auto whitespace-pre-wrap rounded-lg border border-line bg-bg p-3 font-mono text-caption', result.ok ? 'text-fg' : 'text-danger-hi')}>{result.ok ? result.output : result.error}</pre>
        </div>
      )}
    </section>
  )
}

async function saveTool(tool: CustomTool | null, input: CustomToolInput): Promise<CustomTool> {
  if (!tool) return api.tools.create(input)
  const saved = await api.tools.update(tool.id, input)
  return saved.waitingFrom && !isMobile ? api.tools.approve(saved.id, saved.updatedAt) : saved
}

const blankTool = (taken: string[], kind: CustomToolKind): CustomToolInput => {
  let name = 'new_tool'
  for (let i = 2; taken.includes(name); i++) name = `new_tool_${i}`
  return { name, description: '', kind, params: [], config: { ...STARTER[kind] }, enabled: true }
}

export function ToolMaker({ tool, kind = 'http', taken, usedBy, onClose }: { tool: CustomTool | null; kind?: CustomToolKind; taken: string[]; usedBy: string[]; onClose(): void }) {
  const initial = useMemo<CustomToolInput>(() => (tool ? { name: tool.name, description: tool.description, kind: tool.kind, params: tool.params, config: tool.config, enabled: tool.enabled } : blankTool(taken, kind)), [tool])
  const [draft, setDraft] = useState<CustomToolInput>(initial)
  const [saving, setSaving] = useState(false)
  const [drafting, setDrafting] = useState(false)
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial)
  const set = (patch: Partial<CustomToolInput>) => setDraft((d) => ({ ...d, ...patch }))
  const setConfig = (patch: Record<string, unknown>) => setDraft((d) => ({ ...d, config: { ...d.config, ...patch } }))
  const runsCode = draft.kind === 'command' || draft.kind === 'javascript'
  const nameOk = /^[a-z][a-z0-9_]{1,63}$/.test(draft.name)

  const save = async () => {
    setSaving(true)
    const input = { ...draft, enabled: true }
    const t = await attempt(() => saveTool(tool, input), tool ? 'Tool saved' : 'Tool made')
    setSaving(false)
    if (t) onClose()
  }
  const back = async () => {
    if (dirty && !(await confirmAction('Your changes to this tool will be lost.', { title: 'Leave without saving?', confirmLabel: 'Leave' }))) return
    onClose()
  }
  const draftIt = async () => {
    setDrafting(true)
    const d = await attempt(() => api.tools.draft(draft.description))
    setDrafting(false)
    if (d) setDraft({ ...d, description: d.description || draft.description, enabled: true })
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 's' && dirty) {
        e.preventDefault()
        void save()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto grid w-[min(1180px,calc(100%-40px))] gap-5 py-5 mobile:w-[calc(100%-24px)]">
        <div className="flex flex-wrap items-center gap-3">
          <button onClick={() => void back()} className="flex h-9 items-center gap-1.5 rounded-lg px-1.5 text-ui text-muted hover:text-fg">
            <ArrowLeft size={15} aria-hidden="true" />
            Extensions
          </button>
          <span className="text-line-strong" aria-hidden="true">
            /
          </span>
          <label className="min-w-[200px] flex-1">
            <span className="sr-only">Tool name, as the AI calls it</span>
            <input value={draft.name} onChange={(e) => set({ name: e.target.value.toLowerCase().replace(/[^a-z0-9_]+/g, '_') })} spellCheck={false} autoComplete="off" className="w-full bg-transparent py-1 font-mono text-title font-semibold outline-none" />
          </label>
          {tool && (
            <IconButton
              title="Delete tool"
              aria-label="Delete tool"
              onClick={async () => {
                if (!(await confirmAction(`Agents and automations that use “${tool.name}” will no longer be able to call it.`, { title: 'Delete tool?', confirmLabel: 'Delete', danger: true }))) return
                if (await attempt(() => api.tools.remove(tool.id).then(() => true))) onClose()
              }}
            >
              <Trash2 size={14} />
            </IconButton>
          )}
          <Button variant="primary" loading={saving} disabled={!nameOk} onClick={() => void save()}>
            Save tool
          </Button>
        </div>
        {!nameOk && <p className="-mt-3 text-caption text-warn">Name it in lowercase with underscores, like weather_for_city.</p>}

        {tool && waiting(tool) && (
          <div className="flex items-start gap-2.5 rounded-card border border-warn/35 bg-warn/5 p-3 text-ui">
            <ShieldAlert size={15} className="mt-0.5 shrink-0 text-warn" aria-hidden="true" />
            <span>A model made this tool. Read its settings and try it on the right; saving it allows agents to use it.</span>
          </div>
        )}

        <div className="grid items-start gap-6 min-[1000px]:grid-cols-[minmax(0,1fr)_380px]">
          <ol className="grid min-w-0">
            <Step n={1} title="What should it do?">
              <Textarea rows={3} aria-label="What the tool does" value={draft.description} onChange={(e) => set({ description: e.target.value })} placeholder="Get today’s weather for a city: temperature, rain chance and wind. Use it when I ask about the weather…" className="text-body" />
              <div className="flex flex-wrap items-center gap-3">
                <Button size="sm" icon={<Sparkles size={13} />} loading={drafting} disabled={!draft.description.trim()} onClick={() => void draftIt()}>
                  Draft the rest for me
                </Button>
                <span className="text-caption text-dim">The AI reads this to decide when to use it.</span>
              </div>
            </Step>

            <Step n={2} title="How does it work?">
              <div role="radiogroup" aria-label="How it works" className="grid grid-cols-2 mobile:grid-cols-1 gap-2.5">
                {(Object.keys(KINDS) as CustomToolKind[]).map((k) => {
                  const K = KINDS[k]
                  const on = draft.kind === k
                  return (
                    <button
                      key={k}
                      role="radio"
                      aria-checked={on}
                      onClick={() => !on && setDraft((d) => ({ ...d, kind: k, config: { ...STARTER[k] } }))}
                      className={clsx('flex min-h-[78px] gap-3 rounded-xl border p-3 text-left', on ? 'border-crimson-line bg-elev-2' : 'border-line hover:border-line-strong')}
                    >
                      <span aria-hidden="true" className={clsx('flex h-8 w-8 shrink-0 items-center justify-center rounded-lg', on ? 'bg-crimson text-white' : 'bg-elev-2 text-muted')}>
                        <K.icon size={16} />
                      </span>
                      <span className="grid content-start gap-0.5">
                        <span className="text-ui font-semibold">{K.label}</span>
                        <span className="text-caption text-dim">{K.blurb}</span>
                      </span>
                    </button>
                  )
                })}
              </div>
              {runsCode && (
                <p className="flex items-center gap-2 text-caption text-warn">
                  <AlertTriangle size={14} aria-hidden="true" />
                  This runs on your computer. Only add code you trust.
                </p>
              )}
            </Step>

            <Step n={3} title="What does it need?">
              <ParamsEditor params={draft.params} onChange={(params) => set({ params })} />
            </Step>

            <Step n={4} title={SETUP_TITLE[draft.kind]} last>
              <KindConfig kind={draft.kind} config={draft.config} setConfig={setConfig} params={draft.params} />
            </Step>
          </ol>

          <aside aria-label="Test" className="grid gap-3 min-[1000px]:sticky min-[1000px]:top-4">
            <div className="rounded-2xl border border-line bg-panel px-4 pb-4">
              <TryIt key={draft.params.map((p) => p.name).join()} fields={draft.params} run={(args) => api.tools.test({ kind: draft.kind, config: draft.config, params: draft.params }, args)} />
            </div>
            <details className="rounded-2xl border border-line bg-panel px-4 py-3">
              <summary className="cursor-default text-ui font-medium">What the AI sees</summary>
              <pre className="selectable mt-2 overflow-x-auto whitespace-pre-wrap font-mono text-caption text-muted">
                {[draft.name, draft.description || '(no description yet)', '', ...draft.params.map((p) => `${p.name}  ${PARAM_TYPES.find((x) => x.value === p.type)?.label.toLowerCase()}  ${p.required ? 'needed' : 'optional'}  ${p.description}`)].join('\n')}
              </pre>
            </details>
            {usedBy.length > 0 && <p className="px-1 text-caption text-muted">Used by {usedBy.join(', ')}</p>}
          </aside>
        </div>
      </div>
    </div>
  )
}

function Step({ n, title, hint, last, children }: { n: number; title: string; hint?: string; last?: boolean; children: ReactNode }) {
  return (
    <li className={clsx('relative grid gap-3 pl-12', last ? 'pb-2' : 'pb-8')}>
      {!last && <span aria-hidden="true" className="absolute bottom-1 left-[13px] top-9 w-0.5 bg-elev-2" />}
      <span aria-hidden="true" className="absolute left-0 top-0 flex h-7 w-7 items-center justify-center rounded-full border border-line-strong bg-elev text-ui font-semibold">
        {n}
      </span>
      <div className="flex min-h-7 flex-wrap items-baseline gap-x-3">
        <h2 className="text-section font-semibold leading-7">{title}</h2>
        {hint && <span className="text-caption text-dim">{hint}</span>}
      </div>
      {children}
    </li>
  )
}

function ParamsEditor({ params, onChange }: { params: ToolParam[]; onChange(p: ToolParam[]): void }) {
  const update = (i: number, patch: Partial<ToolParam>) => onChange(params.map((p, j) => (j === i ? { ...p, ...patch } : p)))
  return (
    <div className="grid gap-2">
      {params.length > 0 && (
        <div className="grid grid-cols-[minmax(110px,1fr)_minmax(110px,0.8fr)_minmax(160px,2fr)_auto_auto] items-center gap-2 mobile:grid-cols-1">
          <span className="text-caption text-dim mobile:hidden">Name</span>
          <span className="text-caption text-dim mobile:hidden">Kind</span>
          <span className="text-caption text-dim mobile:hidden">Tell the AI what to put here</span>
          <span className="text-caption text-dim mobile:hidden">Needed</span>
          <span className="mobile:hidden" />
          {params.map((p, i) => (
            <Fragment key={i}>
              <Input aria-label={`Input ${i + 1} name`} className="font-mono" spellCheck={false} autoComplete="off" value={p.name} onChange={(e) => update(i, { name: e.target.value.replace(/[^a-zA-Z0-9_]+/g, '_') })} />
              <Select aria-label={`Input ${i + 1} kind`} value={p.type} onChange={(e) => update(i, { type: e.target.value as ToolParamType })}>
                {PARAM_TYPES.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </Select>
              <Input aria-label={`Input ${i + 1}: what to put here`} placeholder="e.g. City name, like Lisbon…" value={p.description} onChange={(e) => update(i, { description: e.target.value })} />
              <input aria-label={`Input ${i + 1} is needed`} type="checkbox" className="h-4 w-4 justify-self-center accent-crimson" checked={p.required} onChange={(e) => update(i, { required: e.target.checked })} />
              <IconButton aria-label={`Remove input ${i + 1}`} title="Remove" onClick={() => onChange(params.filter((_, j) => j !== i))}>
                <Trash2 size={12} />
              </IconButton>
            </Fragment>
          ))}
        </div>
      )}
      {!params.length && <p className="text-ui text-dim">Nothing yet. The tool runs with no inputs.</p>}
      <Button size="sm" className="justify-self-start" icon={<Plus size={12} />} onClick={() => onChange([...params, { name: `input${params.length + 1}`, type: 'string', description: '', required: true }])}>
        Add an input
      </Button>
    </div>
  )
}

function KindConfig({ kind, config, setConfig, params }: { kind: CustomToolKind; config: Record<string, any>; setConfig(p: Record<string, unknown>): void; params: ToolParam[] }) {
  const str = (k: string) => String(config[k] ?? '')
  const inserts = (field: string) =>
    params.length > 0 && (
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-caption text-dim">Insert an input:</span>
        {params.map((p) => (
          <button key={p.name} onClick={() => setConfig({ [field]: `${str(field)}{{${p.name}}}` })} className="h-7 rounded-full border border-dashed border-line-strong px-2.5 font-mono text-caption text-muted hover:border-solid hover:text-fg">
            {p.name}
          </button>
        ))}
      </div>
    )
  switch (kind) {
    case 'http':
      return (
        <div className="grid gap-3">
          <div className="grid grid-cols-[100px_1fr] gap-2">
            <Select aria-label="Method" value={str('method') || 'GET'} onChange={(e) => setConfig({ method: e.target.value })}>
              {['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((m) => (
                <option key={m}>{m}</option>
              ))}
            </Select>
            <Input aria-label="Web address" className="font-mono text-caption" spellCheck={false} autoComplete="off" value={str('url')} onChange={(e) => setConfig({ url: e.target.value })} placeholder="https://api.example.com/items/{{id}}…" />
          </div>
          {inserts('url')}
          <details>
            <summary className="cursor-default text-ui text-muted hover:text-fg">Headers{config.method && config.method !== 'GET' ? ' and body' : ''}</summary>
            <div className="mt-2 grid gap-3">
              <Field label="Headers (JSON)">
                <Textarea rows={3} className="font-mono text-caption" spellCheck={false} value={str('headers')} onChange={(e) => setConfig({ headers: e.target.value })} />
              </Field>
              {config.method && config.method !== 'GET' && (
                <Field label="Body" hint="Leave empty to send every input as JSON.">
                  <Textarea rows={4} className="font-mono text-caption" spellCheck={false} value={str('body')} onChange={(e) => setConfig({ body: e.target.value })} />
                </Field>
              )}
              <TimeoutField value={config.timeoutMs} onChange={(timeoutMs) => setConfig({ timeoutMs })} />
            </div>
          </details>
        </div>
      )
    case 'javascript':
      return (
        <div className="grid gap-2">
          <p className="text-caption text-dim">
            Inputs are in <span className="font-mono text-muted">args</span>. You can use fetch, and <span className="font-mono text-muted">workspace</span> to read and write files in the run’s folder; require("pptxgenjs") and require("docx") make PowerPoint and Word files. Return the result.
          </p>
          <div className="h-64 overflow-hidden rounded-lg border border-line bg-bg">
            <Editor value={str('code')} onChange={(code) => setConfig({ code })} lang="javascript" />
          </div>
          <TimeoutField value={config.timeoutMs} onChange={(timeoutMs) => setConfig({ timeoutMs })} />
        </div>
      )
    case 'command':
      return (
        <div className="grid gap-3">
          <Field label="Program" hint="A name on PATH (git, node, python) or a full path.">
            <div className="flex gap-2">
              <Input className="font-mono" spellCheck={false} autoComplete="off" value={str('command')} onChange={(e) => setConfig({ command: e.target.value })} />
              <Button
                onClick={async () => {
                  const [f] = await api.app.pickPaths({ title: 'Choose a program' })
                  if (f) setConfig({ command: f })
                }}
              >
                Browse
              </Button>
            </div>
          </Field>
          <Field label="Arguments, one per line" hint="No shell: each line is one argument.">
            <Textarea rows={5} className="font-mono text-caption" spellCheck={false} value={str('args')} onChange={(e) => setConfig({ args: e.target.value })} />
          </Field>
          {inserts('args')}
          <details>
            <summary className="cursor-default text-ui text-muted hover:text-fg">Folder and time limit</summary>
            <div className="mt-2 grid gap-3">
              <Field label="Run it in this folder (optional)">
                <Input className="font-mono" spellCheck={false} value={str('cwd')} onChange={(e) => setConfig({ cwd: e.target.value })} />
              </Field>
              <TimeoutField value={config.timeoutMs} onChange={(timeoutMs) => setConfig({ timeoutMs })} />
            </div>
          </details>
        </div>
      )
    case 'prompt':
      return (
        <div className="grid gap-3">
          <Field label="Prompt">
            <Textarea rows={5} className="text-ui" value={str('prompt')} onChange={(e) => setConfig({ prompt: e.target.value })} placeholder="Give a one-line weather summary for {{city}}…" />
          </Field>
          {inserts('prompt')}
          <Field label="Model">
            <ModelPicker value={(config.model as ModelRef) ?? null} onChange={(model) => setConfig({ model })} allowNone noneLabel="Default model" />
          </Field>
          <details>
            <summary className="cursor-default text-ui text-muted hover:text-fg">Instructions for the model (optional)</summary>
            <Textarea rows={2} className="mt-2" aria-label="Instructions for the model" value={str('system')} onChange={(e) => setConfig({ system: e.target.value })} />
          </details>
        </div>
      )
  }
}

function TimeoutField({ value, onChange }: { value: unknown; onChange(v: number): void }) {
  return (
    <label className="flex items-center gap-2 text-caption text-muted">
      Give up after
      <Input type="number" className="w-24" value={Math.round((Number(value) || 30000) / 1000)} onChange={(e) => onChange(Math.max(1, Number(e.target.value)) * 1000)} />
      seconds
    </label>
  )
}
