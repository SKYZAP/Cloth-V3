import { useState } from 'react'
import { FolderOpen } from '@phosphor-icons/react'
import type { MemoryRecord, MemoryScopeKind } from '@shared/memory'
import { api, useAsync } from '@/lib/api'
import { isMobile } from '@/lib/platform'
import { useApp } from '@/lib/store'
import { Button, Field, Input, Select, Textarea } from '@/components/ui'

export interface MemoryDraft {
  scope: MemoryScopeKind
  scopeId: string
  content: string
  tags: string[]
}

export function MemoryForm({ memory, submit, onSubmit, onCancel }: { memory?: MemoryRecord; submit: string; onSubmit(d: MemoryDraft): Promise<unknown>; onCancel(): void }) {
  const workspace = useApp((s) => s.settings?.defaultWorkspace)
  const [content, setContent] = useState(memory?.content ?? '')
  const [scope, setScope] = useState<MemoryScopeKind>(memory?.scope ?? 'global')
  const [scopeId, setScopeId] = useState(memory?.scopeId ?? '')
  const [tags, setTags] = useState(memory?.tags.join(', ') ?? '')
  const [busy, setBusy] = useState(false)
  const lists = useAsync(async () => {
    const [projects, agents] = await Promise.all([api.projects.list(), api.agents.list()])
    return { project: projects.map((p) => ({ id: p.id, name: p.name })), agent: agents.map((a) => ({ id: a.id, name: a.name })) }
  }, [])
  const options = scope === 'project' || scope === 'agent' ? (lists.data?.[scope] ?? []) : []
  const known = options.some((o) => o.id === scopeId)
  const ready = !!content.trim() && (scope === 'global' || !!scopeId.trim())

  const submitForm = () => {
    if (!ready || busy) return
    setBusy(true)
    const seen = new Set<string>()
    const list = tags
      .split(',')
      .map((t) => t.trim())
      .filter((t) => {
        if (!t) return false
        const key = t.toLowerCase()
        if (seen.has(key)) return false
        seen.add(key)
        return true
      })
    void onSubmit({ scope, scopeId: scope === 'global' ? 'global' : scopeId.trim(), content: content.trim(), tags: list }).finally(() => setBusy(false))
  }
  return (
    <form
      className="grid gap-3"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          onCancel()
        } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
          e.preventDefault()
          submitForm()
        }
      }}
      onSubmit={(e) => {
        e.preventDefault()
        submitForm()
      }}
    >
      <Field label="What to remember">
        <Textarea autoFocus rows={2} value={content} onChange={(e) => setContent(e.target.value)} placeholder="For example: run the tests before every commit" />
      </Field>
      <div className="grid grid-cols-2 gap-3 mobile:grid-cols-1">
        <Field label="Use it in">
          <Select
            value={scope}
            onChange={(e) => {
              const next = e.target.value as MemoryScopeKind
              setScope(next)
              setScopeId(next === 'repo' ? (workspace ?? '') : '')
            }}
          >
            <option value="global">Every chat</option>
            <option value="project">One project</option>
            <option value="repo">One folder</option>
            <option value="agent">One agent</option>
          </Select>
        </Field>
        {(scope === 'project' || scope === 'agent') && (
          <Field label={scope === 'project' ? 'Project' : 'Agent'}>
            <Select value={scopeId} onChange={(e) => setScopeId(e.target.value)}>
              <option value="">{options.length ? (scope === 'project' ? 'Choose a project' : 'Choose an agent') : scope === 'project' ? 'No projects yet' : 'No agents yet'}</option>
              {scopeId && !known && <option value={scopeId}>{scopeId}</option>}
              {options.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </Select>
          </Field>
        )}
        {scope === 'repo' && (
          <Field label="Folder">
            <div className="flex gap-2">
              <Input value={scopeId} onChange={(e) => setScopeId(e.target.value)} className="font-mono" spellCheck={false} />
              {!isMobile && (
                <Button
                  type="button"
                  icon={<FolderOpen size={14} />}
                  onClick={async () => {
                    const [dir] = await api.app.pickPaths({ directory: true, title: 'Folder this memory is for' })
                    if (dir) setScopeId(dir)
                  }}
                >
                  Choose
                </Button>
              )}
            </div>
          </Field>
        )}
      </div>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <Field label="Tags" hint="Optional, separated by commas.">
          <Input value={tags} onChange={(e) => setTags(e.target.value)} />
        </Field>
        <div className="flex gap-2">
          <Button type="button" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={!ready} loading={busy}>
            {submit}
          </Button>
        </div>
      </div>
    </form>
  )
}
