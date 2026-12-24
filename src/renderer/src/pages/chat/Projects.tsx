import { useEffect, useState } from 'react'
import clsx from 'clsx'
import { FolderDashed, FolderSimple, Kanban } from '@phosphor-icons/react'
import { PROJECT_BLUE, type ChatSession, type Project, type ProjectDefaults, type ProjectInput } from '@shared/types'
import { api } from '@/lib/api'
import { attempt, useApp } from '@/lib/store'
import { useThreads } from '@/lib/threads'
import { isMobile } from '@/lib/platform'
import { Button, Field, Input, Modal, Select, Switch, Textarea, confirmAction } from '@/components/ui'
import { TRACKER_NAMES, type BoardLink, type TrackerKind } from '@shared/boards'
import type { DesignSystem } from '@shared/design'
import { effortLabel } from '@shared/effort'
import { ModelPicker } from '@/components/ModelPicker'

const TRACKER_NAME: Record<TrackerKind, string> = { ...TRACKER_NAMES, cloth: 'Cloth board' }

const DEFAULT_KEYS = ['model', 'collectionIds', 'knowledgeEnabled', 'skillsEnabled', 'webEnabled', 'customTools', 'fileAccess', 'shell', 'autoApprove', 'subagents', 'codeIntel', 'imagesEnabled', 'thinking', 'container'] as const

export function defaultsFrom(chat: ChatSession): ProjectDefaults {
  const out: ProjectDefaults = {}
  for (const k of DEFAULT_KEYS) (out as Record<string, unknown>)[k] = chat[k]
  return out
}

function describeDefaults(d: ProjectDefaults, folder: string | null): string[] {
  const out: string[] = []
  if (d.model) out.push(d.model.modelId)
  if (d.container) out.push(`Linux container (${d.container.image})`)
  if (folder) out.push(d.fileAccess === 'write' ? 'can edit files' : 'read-only files')
  if (folder && d.shell) out.push('shell')
  if (d.webEnabled) out.push('web')
  if (d.knowledgeEnabled === false) out.push('no knowledge')
  if (d.subagents === false) out.push('no subagents')
  if (d.autoApprove && d.autoApprove !== 'none') out.push(d.autoApprove === 'all' ? 'auto-approve all' : 'auto-approve edits')
  if (d.thinking && d.thinking !== 'off') out.push(`thinking: ${effortLabel(d.thinking)}`)
  return out
}

function ProjectDialog({
  open,
  project,
  from,
  onClose,
  onSaved,
  onDeleted
}: {
  open: boolean
  project: Project | null
  from: ChatSession | null
  onClose(): void
  onSaved(p: Project): void
  onDeleted(id: string): void
}) {
  const [name, setName] = useState('')
  const [folder, setFolder] = useState<string | null>(null)
  const [instructions, setInstructions] = useState('')
  const [defaults, setDefaults] = useState<ProjectDefaults>({})
  const [designId, setDesignId] = useState<string | null>(null)
  const [designs, setDesigns] = useState<DesignSystem[]>([])
  const [saving, setSaving] = useState(false)
  const [tracker, setTracker] = useState<TrackerKind | null>(null)
  const [link, setLink] = useState<BoardLink | null>(null)
  const [wantLink, setWantLink] = useState(false)

  useEffect(() => {
    if (!open) return
    setTracker(null)
    setLink(null)
    setWantLink(false)
    void Promise.all([api.boards.overview(), api.boards.links()]).then(
      ([o, links]) => {
        setTracker(o.connection?.kind ?? null)
        const l = project ? (links[project.id] ?? null) : null
        setLink(l)
        setWantLink(!!l)
      },
      () => undefined
    )
    setName(project?.name ?? '')
    setFolder(project?.folder ?? null)
    setInstructions(project?.instructions ?? '')
    setDefaults(project?.defaults ?? {})
    setDesignId(project?.designId ?? null)
    if (open) void api.design.list().then(setDesigns, () => undefined)
  }, [open, project])

  const pickFolder = async () => {
    const [dir] = await api.app.pickPaths({ directory: true, title: 'Project folder' })
    if (!dir) return
    setFolder(dir)
    if (!name.trim()) setName(dir.split(/[\\/]/).filter(Boolean).pop() ?? '')
  }

  const save = async () => {
    setSaving(true)
    const input: ProjectInput = { name, folder, instructions, defaults, designId }
    const saved = await attempt(() => (project ? api.projects.update(project.id, input) : api.projects.create(input)), project ? 'Project saved' : 'Project created')
    if (saved && tracker && wantLink && !link) {
      const l = await attempt(() => api.boards.linkChatProject(saved.id))
      if (l) useApp.getState().toast(`Linked to the ${TRACKER_NAME[l.kind]} project ${l.name}`, 'ok')
    }
    if (saved && link && !wantLink) await attempt(() => api.boards.unlinkChatProject(saved.id), `Unlinked from ${TRACKER_NAME[link.kind]}`)
    setSaving(false)
    if (saved) onSaved(saved)
  }

  const openBoard = async () => {
    if (!link) return
    const ok = await attempt(() => api.boards.selectProject(link.projectId))
    if (!ok) return
    onClose()
    useApp.getState().setPage('boards')
  }

  const remove = async () => {
    if (!project) return
    if (!(await confirmAction(`“${project.name}” is removed from the sidebar. Its chats are kept and move to No project.`, { title: 'Delete project?', confirmLabel: 'Delete project', danger: true }))) return
    const ok = await attempt(() => api.projects.remove(project.id), 'Project deleted')
    if (ok !== null) onDeleted(project.id)
  }

  const summary = describeDefaults(defaults, folder)

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={project ? 'Edit project' : 'New project'}
      width={540}
      footer={
        <>
          {project && !project.builtin && (
            <Button variant="ghost" className="mr-auto !text-danger-hi" onClick={() => void remove()}>
              Delete project
            </Button>
          )}
          {project?.builtin && <span className="mr-auto text-caption text-dim">Built in</span>}
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={saving} disabled={!name.trim()} onClick={() => void save()}>
            {project ? 'Save project' : 'Create project'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Name">
          <Input value={name} autoFocus={!isMobile} placeholder="e.g. Billing service" onChange={(e) => setName(e.target.value)} />
        </Field>

        <Field label="Folder" hint="Optional.">
          <div className={clsx('flex items-center gap-2.5 rounded-[10px] border px-3 py-2', folder ? 'border-line bg-elev' : 'border-dashed border-line-strong')}>
            {folder ? <FolderSimple size={17} weight="fill" style={{ color: project?.color ?? PROJECT_BLUE }} /> : <FolderDashed size={17} className="text-dim" />}
            <span className={clsx('min-w-0 flex-1 truncate font-mono text-caption', folder ? 'text-fg' : 'text-dim')}>{folder ?? 'No folder'}</span>
            {folder && (
              <Button size="sm" variant="ghost" onClick={() => setFolder(null)}>
                Clear
              </Button>
            )}
            <Button size="sm" onClick={() => void pickFolder()}>
              Choose…
            </Button>
          </div>
        </Field>

        <Field label="Instructions" hint="Added to every chat, with the folder's AGENTS.md, CLAUDE.md or .github/copilot-instructions.md.">
          <Textarea rows={4} value={instructions} placeholder="e.g. TypeScript monorepo. Run tests with pnpm test. Keep changes small." onChange={(e) => setInstructions(e.target.value)} />
        </Field>

        {!!designs.length && (
          <Field label="Design system" hint="Its DESIGN.md is added to the project's chats.">
            <Select value={designId ?? ''} onChange={(e) => setDesignId(e.target.value || null)}>
              <option value="">None</option>
              {designs.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </Select>
          </Field>
        )}

        <Field label="Board" hint={tracker ? undefined : 'Optional.'}>
          {tracker ? (
            <div className="flex items-center gap-3 rounded-[10px] border border-line bg-elev px-3 py-2.5">
              <Kanban size={17} className="shrink-0 text-dim" />
              <div className="min-w-0 flex-1">
                <div className="text-ui font-medium">Link to {TRACKER_NAME[tracker]}</div>
                <div className="mt-0.5 text-caption leading-relaxed text-dim">
                  {link && wantLink
                    ? <>Linked to the {TRACKER_NAME[link.kind]} project {link.name}. Chats opened from its tickets come here.</>
                    : link
                      ? 'Unlinks when you save. The project and its tickets stay in the tracker.'
                      : tracker === 'plane' || tracker === 'cloth'
                        ? `Uses the ${TRACKER_NAME[tracker]} project named “${name.trim() || 'this project'}”, or creates it, as this project's board.`
                        : `Uses the Jira project named “${name.trim() || 'this project'}” as this project's board.`}
                </div>
              </div>
              {link && wantLink && (
                <Button size="sm" onClick={() => void openBoard()}>
                  Open board
                </Button>
              )}
              <Switch checked={wantLink} onChange={setWantLink} ariaLabel={`Link to ${TRACKER_NAME[tracker]}`} />
            </div>
          ) : (
            <div className="flex items-center gap-3 rounded-[10px] border border-dashed border-line-strong px-3 py-2.5">
              <Kanban size={17} className="shrink-0 text-dim" />
              <span className="min-w-0 flex-1 text-caption text-dim">Connect Plane or Jira in Boards to give this project a board.</span>
              <Button
                size="sm"
                onClick={() => {
                  onClose()
                  useApp.getState().setPage('boards')
                }}
              >
                Open Boards
              </Button>
            </div>
          )}
        </Field>

        <div className="rounded-[14px] border border-line bg-elev p-3">
          <div className="text-caption font-medium text-muted">New chats start with</div>
          <div className="mt-2">
            <ModelPicker value={defaults.model ?? null} allowNone noneLabel="Default model" onChange={(model) => setDefaults((d) => ({ ...d, model }))} />
          </div>
          <div className="mt-2 text-caption text-dim">{summary.length ? summary.join(' · ') : 'Cloth’s usual chat settings'}</div>
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {from && (
              <Button size="sm" onClick={() => setDefaults(defaultsFrom(from))} title={`Knowledge, tools, file access, approvals and model from “${from.title}”`}>
                Use settings from “{from.title.length > 28 ? `${from.title.slice(0, 28)}…` : from.title}”
              </Button>
            )}
            {!!Object.keys(defaults).length && (
              <Button size="sm" variant="ghost" onClick={() => setDefaults({})}>
                Reset
              </Button>
            )}
          </div>
        </div>
      </div>
    </Modal>
  )
}

export function ProjectDialogHost() {
  const dialog = useThreads((s) => s.projectDialog)
  const from = useThreads((s) => s.sessions.find((c) => c.id === s.activeId) ?? null)
  const { closeProjectDialog, loadProjects, load, setCollapsed } = useThreads.getState()
  const done = () => {
    closeProjectDialog()
    void loadProjects()
    void load()
  }
  return (
    <ProjectDialog
      open={dialog.open}
      project={dialog.project}
      from={from}
      onClose={closeProjectDialog}
      onSaved={(p) => {
        done()
        setCollapsed(p.id, false)
      }}
      onDeleted={done}
    />
  )
}
