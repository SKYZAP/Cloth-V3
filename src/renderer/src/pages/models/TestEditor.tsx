import { useRef, useState, type MutableRefObject } from 'react'
import { caseName, type EvalCase } from '@shared/evals'
import { useSyncEffect } from '@/lib/hooks'
import { Button, Field, Input, Switch, Textarea, confirmAction } from '@/components/ui'

const split = (text: string) =>
  text
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)

export function TestEditor({
  test,
  fresh,
  dirtyRef,
  onSave,
  onDelete,
  onClose
}: {
  test: EvalCase
  fresh: boolean
  dirtyRef?: MutableRefObject<boolean>
  onSave(c: EvalCase): Promise<void>
  onDelete(): void
  onClose(): void
}) {
  const [name, setName] = useState(test.name ?? '')
  const [prompt, setPrompt] = useState(test.prompt)
  const [include, setInclude] = useState((test.contains ?? []).join(', '))
  const [exclude, setExclude] = useState((test.notContains ?? []).join(', '))
  const [json, setJson] = useState(!!test.jsonValid)
  const [rubric, setRubric] = useState(test.rubric ?? '')
  const [saving, setSaving] = useState(false)
  const rootRef = useRef<HTMLElement>(null)
  const dirty =
    name !== (test.name ?? '') ||
    prompt !== test.prompt ||
    include !== (test.contains ?? []).join(', ') ||
    exclude !== (test.notContains ?? []).join(', ') ||
    json !== !!test.jsonValid ||
    rubric !== (test.rubric ?? '')
  if (dirtyRef) dirtyRef.current = dirty
  useSyncEffect(() => {
    rootRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
    return () => {
      if (dirtyRef) dirtyRef.current = false
    }
  }, [dirtyRef])
  const cancel = async () => {
    if (dirty && !(await confirmAction('You have unsaved changes to this test.', { title: 'Discard changes?', confirmLabel: 'Discard', danger: true }))) return
    if (dirtyRef) dirtyRef.current = false
    onClose()
  }
  const save = async () => {
    setSaving(true)
    await onSave({ ...test, name: name.trim() || undefined, prompt: prompt.trim(), contains: split(include), notContains: split(exclude), jsonValid: json, rubric: rubric.trim() || undefined })
    setSaving(false)
  }
  const title = fresh ? 'New test' : `Edit test: ${caseName(test)}`
  return (
    <section ref={rootRef} aria-label={title} className="grid gap-4 rounded-[12px] border border-line bg-panel p-5 mobile:p-4">
      <h2 className="text-section font-semibold text-fg">{title}</h2>
      <Field label="Name">
        <Input autoFocus={fresh} value={name} onChange={(e) => setName(e.target.value)} placeholder="For example: Answer in JSON" />
      </Field>
      <Field label="What to ask">
        <Textarea rows={3} value={prompt} onChange={(e) => setPrompt(e.target.value)} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Answer must include" hint="Separate words with commas.">
          <Input value={include} onChange={(e) => setInclude(e.target.value)} />
        </Field>
        <Field label="Answer must not include" hint="Separate words with commas.">
          <Input value={exclude} onChange={(e) => setExclude(e.target.value)} placeholder="For example: sorry" />
        </Field>
      </div>
      <Field label="What a judge should look for (optional)" hint="Another model scores the answer against this. Choose the judge above the results.">
        <Textarea rows={2} value={rubric} onChange={(e) => setRubric(e.target.value)} />
      </Field>
      <Switch checked={json} onChange={setJson} label="Must be valid JSON" ariaLabel="Must be valid JSON" />
      <div className="flex flex-wrap items-center gap-2">
        {!fresh && (
          <Button size="sm" variant="danger" onClick={onDelete}>
            Delete test
          </Button>
        )}
        <span className="flex-1" />
        <Button size="sm" onClick={() => void cancel()}>
          Cancel
        </Button>
        <Button size="sm" variant="primary" disabled={!prompt.trim()} loading={saving} onClick={() => void save()}>
          Save test
        </Button>
      </div>
    </section>
  )
}
