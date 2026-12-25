import { warned } from '@shared/failures'
import { useEffect, useMemo, useState } from 'react'
import { Download, ExternalLink, FileCode2, FolderOpen, Plus, RefreshCw, Save, Search, Sparkles, Layers, Store, Trash2, Upload, Wand2, X } from 'lucide-react'
import clsx from 'clsx'
import { PencilSimple, SquaresFour } from '@phosphor-icons/react'
import { plural } from '@shared/text'
import type { ModelRef, RegistryPreview, RegistrySkill, SharedSkills, Skill, SkillGroup, SkillRegistryStatus, SkillUpdateFile } from '@shared/types'
import type { ExternalSkillInfo } from '@shared/api'
import { api, useEvent } from '@/lib/api'
import { hasCache, useCachedState } from '@/lib/cache'
import { attempt, useApp } from '@/lib/store'
import { bytes, compact } from '@/lib/format'
import { Badge, Button, Empty, Field, IconButton, Input, ListItem, Modal, PageHeader, Segmented, Spinner, Switch, Tabs, Textarea, confirmAction } from '@/components/ui'
import { Inspector, refocus } from '@/components/Inspector'
import { ModelPicker } from '@/components/ModelPicker'
import { Editor } from '@/components/Editor'
import { Markdown } from '@/components/Markdown'
import { DiffView } from '@/components/DiffView'
import { SkillOverview } from './skills/Overview'
import { FROM, GroupCard, iconOf, isOn, Shelf, SingleCard, Source, Tile } from './skills/Library'
import { skillLibrary, type LibraryGroup, type LibrarySkill, type SkillFrom, type Usage } from './skills/shelves'
import { ImportPackDialog, pickAgentPack } from './agents/PackDialogs'
import { LibraryHeader } from '@/components/LibraryHeader'
import { PageBody } from '@/components/Page'
import { isMobile } from '@/lib/platform'
import { TOOL_PACKS } from '@shared/tool-packs'
import type { AgentPackPreview } from '@shared/agent-pack'

type Tab = 'overview' | 'instructions' | 'files'

type Filter = 'all' | SkillFrom

export function SkillsPage() {
  const [skills, setSkills] = useCachedState<Skill[]>('skills:list', [])
  const [groups, setGroups] = useCachedState<SkillGroup[]>('skills:groups', [])
  const [used, setUsed] = useCachedState<Usage>('skills:used', {})
  const [modes, setModes] = useCachedState<SharedSkills | null>('skills:modes', null)
  const [loaded, setLoaded] = useState(() => hasCache('skills:list'))
  const [openName, setOpenName] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [from, setFrom] = useState<Filter>('all')
  const [creating, setCreating] = useState<NewMode | null>(null)
  const [adding, setAdding] = useState<{ open: boolean; tab: AddTab }>({ open: false, tab: 'registry' })
  const [due, setDue] = useCachedState<string[]>('skills:due', [])
  const [checking, setChecking] = useState(false)
  const [packs, setPacks] = useCachedState<{ id: string; skills: string[] }[]>('skills:packs', [])
  const [incoming, setIncoming] = useState<AgentPackPreview | null>(null)

  const load = async (open?: string) => {
    const [list, inPacks, g, u, m] = await Promise.all([api.skills.list(), api.skills.packs().catch(warned('loading skill packs', [])), api.skills.groups().catch(warned('loading skill groups', [])), api.skills.usageAll().catch(warned('loading skill usage', {})), api.chat.sharedSkills().catch(warned('loading the skill switches', null))])
    setSkills(list)
    setPacks(inPacks)
    setGroups(g)
    setUsed(u)
    setModes(m)
    setLoaded(true)
    if (open) setOpenName(open)
    else setOpenName((cur) => (cur && list.some((s) => s.name === cur) ? cur : null))
  }
  useEffect(() => {
    void load()
  }, [])
  useEvent('skills', (e) => {
    if (e.type === 'changed') void load()
  })

  const titled = packs.map((p) => ({ ...p, title: TOOL_PACKS.find((t) => t.id === p.id)?.title ?? p.id }))
  const every = skillLibrary(skills, groups, used, titled)
  const shown = skillLibrary(skills, groups, used, titled, { query, from })
  const items = [...every.groups.flatMap((g) => g.skills), ...every.singles]
  const open = items.find((s) => s.skill.name === openName) ?? null
  const downloaded = items.filter((s) => s.from === 'downloaded').map((s) => s.skill.name)
  const close = () => {
    const name = openName
    setOpenName(null)
    refocus(name ? `skill:${name}` : null)
  }

  const setMode = async (names: string[], on: boolean) => {
    const next = await attempt(() => api.chat.setSharedSkills(names, on ? 'auto' : 'off'))
    if (next) setModes(next)
  }
  const checkUpdates = async () => {
    setChecking(true)
    const found = await Promise.all(downloaded.map((n) => api.skills.registryStatus(n).then((st) => (st.updateAvailable ? n : null), warned('checking a skill for updates', null))))
    setChecking(false)
    const newer = found.filter((n): n is string => !!n)
    setDue(newer)
    useApp.getState().toast(newer.length ? `${plural(newer.length, 'skill')} can be updated` : 'Your downloaded skills are up to date', newer.length ? 'info' : 'ok')
  }
  const updateSkills = async (names: string[], title: string) => {
    if (!(await confirmAction(`skills.sh has a newer version of ${names.join(', ')}. Each skill’s folder is replaced; its evals.json is kept.`, { title: `Update ${title}?`, confirmLabel: 'Update' }))) return
    const done: string[] = []
    for (const name of names) if (await attempt(() => api.skills.registryUpdate(name))) done.push(name)
    setDue(due.filter((n) => !done.includes(n)))
    if (done.length) useApp.getState().toast(`Updated ${title}`, 'ok')
    void load()
  }
  const removeGroup = async (group: LibraryGroup) => {
    const all = every.groups.find((g) => g.key === group.key)?.skills ?? group.skills
    if (!(await confirmAction(`All ${all.length} skills from ${group.repo} move to the skills-trash folder, where you can still recover them.`, { title: `Remove ${group.title}?`, confirmLabel: 'Move to trash', danger: true }))) return
    for (const s of all) await attempt(() => api.skills.remove(s.skill.name))
    void load()
  }

  const importPack = async () => {
    const preview = await pickAgentPack()
    if (!preview) return
    setAdding((a) => ({ ...a, open: false }))
    setIncoming(preview)
  }
  const card = { modes, due: new Set(due), onOpen: setOpenName, onMode: (names: string[], on: boolean) => void setMode(names, on), onUpdate: updateSkills }

  return (
    <div className="relative flex h-full flex-col bg-bg">
      <LibraryHeader
        page="skills"
        count={loaded ? skills.length : null}
        actions={
          <>
            <Button size="sm" icon={<PencilSimple size={13} />} onClick={() => setCreating('ai')}>
              Write a skill
            </Button>
            <Button size="sm" variant="primary" icon={<Plus size={13} />} onClick={() => setAdding({ open: true, tab: 'registry' })}>
              Add skills
            </Button>
          </>
        }
      />
      <PageBody>
        {skills.length > 0 && (
          <div className="grid gap-6">
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative w-[300px] mobile:w-full">
                <Search size={13} className="absolute left-2.5 top-2.5 text-dim" aria-hidden="true" />
                <Input className="w-full pl-7" type="search" aria-label="Find a skill" placeholder="Find a skill" value={query} onChange={(e) => setQuery(e.target.value)} />
              </div>
              <Segmented label="Where skills come from" value={from} onChange={setFrom} items={(['all', 'built', 'downloaded', 'yours'] as const).map((f) => ({ value: f, label: <FilterLabel from={f} count={every.counts[f]} /> }))} />
              {downloaded.length > 0 && (
                <Button size="sm" variant="ghost" className="ml-auto mobile:ml-0" icon={<RefreshCw size={12} />} loading={checking} onClick={() => void checkUpdates()}>
                  Check for updates
                </Button>
              )}
            </div>
            {shown.groups.length > 0 && (
              <Shelf title="Groups" wide>
                {shown.groups.map((g) => (
                  <GroupCard key={g.key} group={g} onRemove={(x) => void removeGroup(x)} {...card} />
                ))}
              </Shelf>
            )}
            {shown.singles.length > 0 && (
              <Shelf title="Single skills">
                {shown.singles.map((s) => (
                  <SingleCard key={s.skill.name} item={s} {...card} />
                ))}
              </Shelf>
            )}
            {!shown.groups.length && !shown.singles.length && (
              <div className="flex flex-col items-center gap-3 py-14">
                <p className="text-ui text-muted">{query.trim() ? 'No skill matches that.' : from === 'yours' ? 'You haven’t written a skill yet.' : 'You haven’t downloaded a skill yet.'}</p>
                <Button
                  onClick={() => {
                    setQuery('')
                    setFrom('all')
                  }}
                >
                  Show every skill
                </Button>
              </div>
            )}
          </div>
        )}
        {loaded && !skills.length && (
          <div className="rounded-[14px] border border-dashed border-line-strong">
            <Empty
              icon={<Sparkles size={20} />}
              title="Add your first skill"
              action={
                <div className="flex flex-wrap justify-center gap-2">
                  <Button icon={<Store size={13} />} onClick={() => setAdding({ open: true, tab: 'registry' })}>
                    Browse skills.sh
                  </Button>
                  <Button icon={<FolderOpen size={13} />} onClick={() => setAdding({ open: true, tab: 'local' })}>
                    Import existing
                  </Button>
                  <Button variant="primary" icon={<Wand2 size={13} />} onClick={() => setCreating('ai')}>
                    Write one with AI
                  </Button>
                </div>
              }
            >
              A skill teaches Cloth to do a job your way.
            </Empty>
          </div>
        )}
      </PageBody>

      <Inspector open={!!open} label={open?.title ?? ''} onClose={close} width={800}>
        {open && <SkillView key={open.skill.name} item={open} on={isOn(modes, open)} onUse={(v) => void setMode([open.skill.name], v)} onClose={close} onChanged={(name) => void load(name)} />}
      </Inspector>
      <NewSkill open={!!creating} mode={creating ?? 'ai'} onClose={() => setCreating(null)} onCreated={(n) => void load(n)} />
      <AddSkills
        open={adding.open}
        tab={adding.tab}
        onTab={(tab) => setAdding((a) => ({ ...a, tab }))}
        onClose={() => setAdding((a) => ({ ...a, open: false }))}
        onImported={() => void load()}
        onPackFile={() => void importPack()}
      />
      {incoming && (
        <ImportPackDialog
          preview={incoming}
          onClose={() => setIncoming(null)}
          onAdded={() => {
            setIncoming(null)
            void load()
          }}
        />
      )}
    </div>
  )
}

function FilterLabel({ from, count }: { from: Filter; count: number }) {
  const { label, icon: Glyph, tone } = from === 'all' ? { label: 'All', icon: SquaresFour, tone: 'text-muted' } : FROM[from]
  return (
    <span className="flex items-center gap-1.5">
      <Glyph size={14} className={clsx('mobile:hidden', tone)} aria-hidden="true" />
      {label}
      <span className="font-normal tabular-nums text-dim">{count}</span>
    </span>
  )
}

type NewMode = 'ai' | 'manual'

function NewSkill({ open, mode: initialMode, onClose, onCreated }: { open: boolean; mode: NewMode; onClose(): void; onCreated(name: string): void }) {
  const settings = useApp((s) => s.settings)
  const [mode, setMode] = useState<NewMode>(initialMode)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [request, setRequest] = useState('')
  const [model, setModel] = useState<ModelRef | null>(settings?.defaultModel ?? null)
  const [generating, setGenerating] = useState(false)
  useEffect(() => {
    if (open) {
      setMode(initialMode)
      setName('')
      setDescription('')
      setRequest('')
    }
  }, [open, initialMode])
  useEffect(() => {
    if (!model && settings?.defaultModel) setModel(settings.defaultModel)
  }, [settings?.defaultModel])

  const createManual = async () => {
    const s = await attempt(() =>
      api.skills.create({
        name,
        description,
        body: `# ${name}\n\n## When to use\n\n- \n\n## Instructions\n\n1. \n\n## Examples\n\n`
      })
    )
    if (s) {
      onCreated(s.name)
      onClose()
    }
  }
  const generate = async () => {
    if (!model) return
    setGenerating(true)
    const s = await attempt(() => api.skills.generate({ request, model, name: name.trim() || undefined }), 'Skill drafted — review it before you rely on it')
    setGenerating(false)
    if (s) {
      onCreated(s.name)
      onClose()
    }
  }

  return (
    <Modal
      open={open}
      onClose={() => !generating && onClose()}
      title="New skill"
      width={560}
      footer={
        <>
          <Button variant="ghost" disabled={generating} onClick={onClose}>
            Cancel
          </Button>
          {mode === 'ai' ? (
            <Button variant="primary" icon={<Wand2 size={13} />} loading={generating} disabled={!request.trim() || !model} onClick={() => void generate()}>
              {generating ? 'Writing the skill…' : 'Generate skill'}
            </Button>
          ) : (
            <Button variant="primary" disabled={!name.trim() || !description.trim()} onClick={() => void createManual()}>
              Create skill
            </Button>
          )}
        </>
      }
    >
      <Tabs
        className="-mt-1 mb-4"
        value={mode}
        onChange={setMode}
        items={[
          { value: 'ai', label: <><Wand2 size={13} /> Generate with AI</> },
          { value: 'manual', label: 'Write it myself' }
        ]}
      />
      {mode === 'ai' ? (
        <div className="space-y-3">
          <Field label="What should the skill do?" >
            <Textarea
              autoFocus
              rows={6}
              value={request}
              disabled={generating}
              onChange={(e) => setRequest(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && request.trim() && model && !generating) void generate()
              }}
              placeholder="Write database migrations with Drizzle for our Postgres setup: generate them with drizzle-kit, never edit applied ones, and always add a down step…"
            />
          </Field>
          <div className="grid grid-cols-2 gap-3 mobile:grid-cols-1">
            <Field label="Name (optional)">
              <Input value={name} disabled={generating} onChange={(e) => setName(e.target.value)} placeholder="drizzle-migrations" />
            </Field>
            <Field label="Model" hint={model ? 'Writes the skill.' : 'Add a model on the Models page first.'}>
              <ModelPicker value={model} onChange={setModel} />
            </Field>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <Field label="Name" hint="Lowercase, digits and dashes — it becomes the folder name.">
            <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="nestjs-guards" />
          </Field>
          <Field label="Description" hint="Agents decide whether to load it from this line.">
            <Textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Write NestJS guards and role-based authorization. Use when protecting routes…" />
          </Field>
        </div>
      )}
    </Modal>
  )
}

type AddTab = 'registry' | 'local'

function AddSkills({ open, tab, onTab, onClose, onImported, onPackFile }: { open: boolean; tab: AddTab; onTab(t: AddTab): void; onClose(): void; onImported(name?: string): void; onPackFile(): void }) {
  return (
    <Modal open={open} onClose={onClose} title="Add skills" width={900}>
      <Tabs
        className="-mx-4 -mt-4 mb-4 px-3"
        value={tab}
        onChange={onTab}
        items={[
          { value: 'registry', label: <span className="flex items-center gap-1.5"><Store size={13} /> skills.sh registry</span> },
          { value: 'local', label: <span className="flex items-center gap-1.5"><FolderOpen size={13} /> Local folders</span> }
        ]}
      />
      {tab === 'registry' ? <RegistryBrowser onInstalled={onImported} /> : <LocalImport open={open} onImported={() => onImported()} onPackFile={onPackFile} />}
    </Modal>
  )
}

const REGISTRY_TOPICS = ['react', 'testing', 'git', 'security', 'design', 'docs', 'python', 'nestjs']

function RegistryBrowser({ onInstalled }: { onInstalled(name: string): void }) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<RegistrySkill[] | null>(null)
  const [searching, setSearching] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [preview, setPreview] = useState<RegistryPreview | null>(null)
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [installing, setInstalling] = useState(false)
  const [installingSet, setInstallingSet] = useState<string | null>(null)

  useEffect(() => {
    const q = query.trim()
    if (q.length < 2) {
      setResults(null)
      setError(null)
      return
    }
    setSearching(true)
    const t = setTimeout(() => {
      api.skills
        .registrySearch(q)
        .then((r) => {
          setResults(r)
          setError(null)
          if (r[0] && !r.some((x) => x.id === selected)) setSelected(r[0].id)
        })
        .catch((err) => setError(err instanceof Error ? err.message : String(err)))
        .finally(() => setSearching(false))
    }, 300)
    return () => clearTimeout(t)
  }, [query])

  useEffect(() => {
    if (!selected) return setPreview(null)
    setPreview(null)
    setPreviewError(null)
    let live = true
    api.skills
      .registryPreview(selected)
      .then((p) => live && setPreview(p))
      .catch((err) => live && setPreviewError(err instanceof Error ? err.message : String(err)))
    return () => {
      live = false
    }
  }, [selected])

  const install = async (overwrite = false) => {
    if (!preview) return
    setInstalling(true)
    try {
      const name = await api.skills.registryInstall(preview.id, overwrite)
      useApp.getState().toast(`Installed ${name} from skills.sh`, 'ok')
      setPreview({ ...preview, installedAs: name })
      setResults((rs) => rs?.map((r) => (r.id === preview.id ? { ...r, installedAs: name } : r)) ?? null)
      onInstalled(name)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (/already exists/.test(msg) && (await confirmAction(`${msg}.`, { title: 'Replace the existing skill?', confirmLabel: 'Replace', danger: true }))) {
        setInstalling(false)
        return install(true)
      }
      useApp.getState().toast(msg, 'error')
    } finally {
      setInstalling(false)
    }
  }

  const installAll = async (source: string, items: RegistrySkill[]) => {
    setInstallingSet(source)
    let done = 0
    for (const r of items.filter((x) => !x.installedAs)) {
      const name = await attempt(() => api.skills.registryInstall(r.id))
      if (!name) continue
      done++
      setResults((rs) => rs?.map((x) => (x.id === r.id ? { ...x, installedAs: name } : x)) ?? null)
      if (preview?.id === r.id) setPreview({ ...preview, installedAs: name })
      onInstalled(name)
    }
    setInstallingSet(null)
    if (done) useApp.getState().toast(`Installed ${done} skill${done === 1 ? '' : 's'} from ${source}`, 'ok')
  }

  return (
    <div className="grid h-[min(520px,60vh)] grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] gap-4">
      <div className="flex min-h-0 flex-col">
        <div className="relative">
          <Search size={13} className="absolute left-2.5 top-2.5 text-dim" />
          <Input autoFocus className="pl-7" placeholder="Search skills.sh — e.g. react, testing, commit" value={query} onChange={(e) => setQuery(e.target.value)} />
          {searching && <Spinner size={13} className="absolute right-2.5 top-2.5" />}
        </div>
        <div className="mt-2 min-h-0 flex-1 overflow-y-auto">
          {error && <div className="rounded-lg border border-danger-line bg-danger-soft px-3 py-2 text-caption text-danger-hi">{error}</div>}
          {!results && !error && (
            <div className="p-2">
              <div className="mb-2 text-caption text-dim">Browse the open agent-skills registry. Popular topics:</div>
              <div className="flex flex-wrap gap-1.5">
                {REGISTRY_TOPICS.map((t) => (
                  <button key={t} onClick={() => setQuery(t)} className="rounded-full border border-line px-2.5 py-1 text-caption text-muted hover:border-crimson-line hover:text-fg">
                    {t}
                  </button>
                ))}
              </div>
            </div>
          )}
          {results && !results.length && <div className="p-3 text-caption text-dim">No skills match “{query}”.</div>}
          {sourcesOf(results ?? []).map(([source, items]) => (
            <div key={source} className={clsx(items.length > 1 && 'my-1.5 rounded-[10px] border border-line')}>
              {items.length > 1 && (
                <div className="flex items-center gap-2 border-b border-line px-2.5 py-1.5">
                  <Layers size={13} className="shrink-0 text-skill-dot" aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate text-caption font-medium" translate="no">
                    {source}
                  </span>
                  <span className="text-caption tabular-nums text-dim">{items.length}</span>
                  {items.some((r) => !r.installedAs) && (
                    <Button size="sm" icon={<Download size={12} />} loading={installingSet === source} onClick={() => void installAll(source, items)}>
                      Install all
                    </Button>
                  )}
                </div>
              )}
              {items.map((r) => (
                <ListItem key={r.id} active={r.id === selected} onClick={() => setSelected(r.id)}>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate font-mono text-caption text-fg">{r.name}</span>
                      {r.installedAs && <Badge tone="ok">installed</Badge>}
                    </div>
                    {items.length === 1 && <div className="truncate text-caption text-dim">{r.source}</div>}
                  </div>
                  <span className="flex shrink-0 items-center gap-1 text-caption text-dim" title={`${r.installs.toLocaleString()} installs`}>
                    <Download size={11} />
                    {compact(r.installs)}
                  </span>
                </ListItem>
              ))}
            </div>
          ))}
        </div>
      </div>

      <div className="flex min-h-0 flex-col rounded-[10px] border border-line bg-bg">
        {!selected ? (
          <Empty icon={<Store size={20} />} title="skills.sh">
            Search the registry, pick a skill to preview its SKILL.md, then install it into your hub.
          </Empty>
        ) : previewError ? (
          <div className="p-4 text-ui text-danger-hi">{previewError}</div>
        ) : !preview ? (
          <div className="flex h-full items-center justify-center">
            <Spinner />
          </div>
        ) : (
          <>
            <div className="border-b border-line p-4">
              <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1">
                  <div className="font-mono text-body font-semibold">{preview.name}</div>
                  <div className="mt-0.5 line-clamp-3 text-caption text-muted">{preview.description || 'No description'}</div>
                  <button onClick={() => void api.app.openExternal(preview.url)} className="mt-1 flex max-w-full items-center gap-1 font-mono text-caption text-dim hover:text-fg" title={preview.url}>
                    <ExternalLink size={11} className="shrink-0" />
                    <span className="truncate">{preview.id}</span>
                  </button>
                </div>
                {preview.installedAs ? (
                  <Button size="sm" icon={<RefreshCw size={12} />} loading={installing} onClick={() => void install(true)} title="Download the latest snapshot again">
                    Reinstall
                  </Button>
                ) : (
                  <Button size="sm" variant="primary" icon={<Download size={12} />} loading={installing} onClick={() => void install()}>
                    Install
                  </Button>
                )}
              </div>
              <div className="mt-2.5 flex flex-wrap gap-1">
                {preview.files.slice(0, 6).map((f) => (
                  <Badge key={f.path} tone="dim">
                    {f.path} · {bytes(f.bytes)}
                  </Badge>
                ))}
                {preview.files.length > 6 && (
                  <Badge tone="dim" title={preview.files.slice(6).map((f) => f.path).join('\n')}>
                    +{preview.files.length - 6} more files
                  </Badge>
                )}
              </div>
              <div className="mt-2 text-caption text-dim">Third-party instructions from a public repository — review them before relying on the skill. Nothing in a skill runs until an agent chooses to follow it.</div>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-4">
              <Markdown text={preview.body} />
            </div>
          </>
        )}
      </div>
    </div>
  )
}

function LocalImport({ open, onImported, onPackFile }: { open: boolean; onImported(): void; onPackFile(): void }) {
  const [found, setFound] = useState<ExternalSkillInfo[] | null>(null)
  const [extra, setExtra] = useState<string[]>([])
  useEffect(() => {
    if (open) void api.skills.discover(extra).then(setFound)
  }, [open, extra])
  const bySource = useMemo(() => {
    const m = new Map<string, ExternalSkillInfo[]>()
    for (const s of found ?? []) m.set(s.source, [...(m.get(s.source) ?? []), s])
    return [...m.entries()]
  }, [found])

  const importOne = async (dir: string, overwrite = false) => {
    const names = await attempt(() => api.skills.importFrom(dir, overwrite))
    if (names) {
      useApp.getState().toast(names.length ? `Imported ${names.join(', ')}` : 'Already in the hub', names.length ? 'ok' : 'info')
      onImported()
      setFound(await api.skills.discover(extra))
    }
  }

  return (
    <div className="h-[min(520px,60vh)] overflow-y-auto">
      <div className="mb-3 flex items-center justify-between gap-3">
        <div className="text-caption text-dim">Skills found in ~/.claude/skills, ~/.agents/skills, ~/.codex/skills, ~/.cursor/skills and ~/.omp/skills.</div>
        {!isMobile && (
          <Button size="sm" className="ml-auto" icon={<Download size={13} />} onClick={onPackFile}>
            Import a pack file…
          </Button>
        )}
        {!isMobile && (
          <Button
            size="sm"
            icon={<FolderOpen size={13} />}
            onClick={async () => {
              const [dir] = await api.app.pickPaths({ directory: true, title: 'Folder containing skills' })
              if (dir) setExtra((e) => [...new Set([...e, dir])])
            }}
          >
            Scan another folder…
          </Button>
        )}
      </div>
      {!found ? (
        <Spinner />
      ) : !found.length ? (
        <div className="text-ui text-dim">No skills found in those folders.</div>
      ) : (
        <div className="space-y-4">
          {bySource.map(([source, items]) => (
            <div key={source}>
              <div className="mb-1.5 flex items-center justify-between">
                <span className="font-mono text-caption text-dim">{source}</span>
                <Button size="sm" variant="ghost" onClick={() => void importOne(source)}>
                  Import all new
                </Button>
              </div>
              <div className="overflow-hidden rounded-lg border border-line">
                {items.map((s) => (
                  <div key={s.dir} className="flex items-center gap-3 border-b border-line px-3 py-2 last:border-0">
                    <div className="min-w-0 flex-1">
                      <div className="font-mono text-caption">{s.name}</div>
                      <div className="truncate text-caption text-dim">{s.description}</div>
                    </div>
                    {s.imported ? (
                      <Button size="sm" variant="ghost" onClick={async () => (await confirmAction(`The hub's copy of ${s.name} will be replaced with the version in ${s.source}.`, { title: 'Re-import skill?', confirmLabel: 'Re-import', danger: true })) && void importOne(s.dir, true)}>
                        Re-import
                      </Button>
                    ) : (
                      <Button size="sm" onClick={() => void importOne(s.dir)}>
                        Import
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function SkillView({ item, on, onUse, onChanged, onClose }: { item: LibrarySkill; on: boolean; onUse(on: boolean): void; onChanged(name?: string): void; onClose(): void }) {
  const { skill } = item
  const [tab, setTab] = useState<Tab>('overview')
  const [name, setName] = useState(skill.name)
  const [description, setDescription] = useState(skill.description)
  const [body, setBody] = useState(skill.body)
  const [saving, setSaving] = useState(false)
  const [installOpen, setInstallOpen] = useState(false)
  const [updating, setUpdating] = useState(false)
  const [update, setUpdate] = useState<SkillUpdateFile[] | null>(null)
  const [status, setStatus] = useState<SkillRegistryStatus | null>(null)
  const dirty = name !== skill.name || description !== skill.description || body !== skill.body
  const linked = status ? status.linked : (skill.source ?? null)

  const refreshStatus = async () => {
    const s = await api.skills.registryStatus(skill.name).catch(warned('checking the skill registry', null))
    if (!s) return
    setStatus(s)
    if ((s.linked?.id ?? null) !== (skill.source?.id ?? null)) onChanged(skill.name)
  }
  useEffect(() => {
    void refreshStatus()
  }, [skill.name])

  const startUpdate = async () => {
    setUpdating(true)
    const diff = await attempt(() => api.skills.registryUpdateDiff(skill.name))
    setUpdating(false)
    if (!diff) return
    if (!diff.length) {
      useApp.getState().toast('Already up to date', 'ok')
      void refreshStatus()
      return
    }
    setUpdate(diff)
  }
  const applyUpdate = async () => {
    setUpdating(true)
    const updated = await attempt(() => api.skills.registryUpdate(skill.name), `Updated ${skill.name}`)
    setUpdating(false)
    setUpdate(null)
    if (updated) {
      onChanged(updated)
      void refreshStatus()
    }
  }

  const save = async () => {
    setSaving(true)
    const s = await attempt(() => api.skills.update(skill.name, { name, description, body, frontmatter: skill.frontmatter }), 'Skill saved')
    setSaving(false)
    if (s) onChanged(s.name)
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
    <div className="flex h-full flex-col">
      <PageHeader
        title={
          <span className="flex items-center gap-3">
            <Tile icon={iconOf(skill.name)} from={item.from} size={36} />
            <span className="min-w-0">
              <span className="block truncate">{item.title}</span>
              <span className="block font-normal tracking-normal">
                <Source from={item.from} repo={item.repo} />
              </span>
            </span>
          </span>
        }
        actions={
          <>
            {item.from !== 'built' && <Switch checked={on} onChange={onUse} ariaLabel={`Use ${skill.name} in chats`} />}
            <IconButton title="Show the folder" aria-label="Show the folder" onClick={() => void api.app.openPath(skill.dir)}>
              <FolderOpen size={14} />
            </IconButton>
            {linked && (
              <Button icon={<RefreshCw size={13} />} loading={updating} onClick={() => void startUpdate()} title={status?.updateAvailable ? 'Update available from skills.sh' : 'Up to date — check again'}>
                Update
                {status?.updateAvailable && <span className="h-1.5 w-1.5 rounded-full bg-crimson" aria-label="Update available" />}
              </Button>
            )}
            <Button icon={<Upload size={13} />} onClick={() => setInstallOpen(true)}>
              Install to…
            </Button>
            {item.from !== 'built' && (
              <IconButton
                title="Delete this skill"
                aria-label="Delete this skill"
                onClick={async () => {
                  if (!(await confirmAction(`“${skill.name}” will be moved to the skills-trash folder, where you can still recover it.`, { title: 'Delete skill?', confirmLabel: 'Move to trash', danger: true }))) return
                  await attempt(() => api.skills.remove(skill.name))
                  onChanged()
                }}
              >
                <Trash2 size={14} />
              </IconButton>
            )}
            <Button variant="primary" icon={<Save size={13} />} disabled={!dirty} loading={saving} onClick={() => void save()}>
              Save
            </Button>
            <IconButton title="Close (Esc)" aria-label="Close" onClick={onClose}>
              <X size={15} />
            </IconButton>
          </>
        }
      />
      <Tabs
        className="px-3"
        value={tab}
        onChange={setTab}
        items={[
          { value: 'overview', label: 'Overview' },
          { value: 'instructions', label: 'SKILL.md' },
          { value: 'files', label: `Files (${skill.files.length})` }
        ]}
      />
      <div className="min-h-0 flex-1">
        {tab === 'overview' && <SkillOverview skill={skill} linked={linked} status={status} updating={updating} onUpdate={() => void startUpdate()} onLinkChanged={() => void refreshStatus()} onOpenTab={setTab} />}
        {tab === 'instructions' && (
          <div className="flex h-full flex-col">
            <div className="grid grid-cols-[240px_1fr] gap-3 border-b border-line px-5 py-3">
              <Field label="Name">
                <Input className="font-mono" value={name} onChange={(e) => setName(e.target.value)} />
              </Field>
              <Field label="Description">
                <Input value={description} onChange={(e) => setDescription(e.target.value)} />
              </Field>
            </div>
            <div className="grid min-h-0 flex-1 grid-cols-2">
              <div className="min-h-0 overflow-hidden border-r border-line">
                <Editor value={body} onChange={setBody} />
              </div>
              <div className="min-h-0 overflow-y-auto px-6 py-4">
                <div className="mb-2 text-caption font-medium text-dim">Preview</div>
                <Markdown text={body} />
              </div>
            </div>
          </div>
        )}
        {tab === 'files' && <SkillFiles skill={skill} onChanged={() => onChanged(skill.name)} />}
      </div>
      <InstallModal open={installOpen} onClose={() => setInstallOpen(false)} skill={skill} />
      <Modal
        open={!!update}
        onClose={() => setUpdate(null)}
        title={`Update ${skill.name} from skills.sh`}
        width={860}
        footer={
          <>
            <Button variant="ghost" onClick={() => setUpdate(null)}>
              Keep mine
            </Button>
            <Button variant="primary" loading={updating} onClick={() => void applyUpdate()}>
              Update
            </Button>
          </>
        }
      >
        <p className="mb-3 text-caption text-dim">
          {update?.length ? `${update.length} file${update.length === 1 ? '' : 's'} would change. Red is what you have; green is the new version.` : 'Only the version number changed: the files are the same.'}
        </p>
        <div className="grid gap-3">
          {update?.map((f) => (
            <div key={f.path}>
              <div className="mb-1 flex items-center gap-2 text-caption">
                <span className="font-mono text-muted">{f.path}</span>
                <span className={f.kind === 'removed' ? 'text-danger-hi' : f.kind === 'added' ? 'text-ok' : 'text-dim'}>{f.kind}</span>
              </div>
              <DiffView diff={f.diff} maxHeight={280} />
            </div>
          ))}
        </div>
      </Modal>
    </div>
  )
}

function InstallModal({ open, onClose, skill }: { open: boolean; onClose(): void; skill: Skill }) {
  const [sources, setSources] = useState<string[]>([])
  useEffect(() => {
    if (open) void api.skills.knownSources().then(setSources)
  }, [open])
  const install = async (root: string) => {
    const path = await attempt(() => api.skills.exportTo(skill.name, root))
    if (path) useApp.getState().toast(`Installed to ${path}`, 'ok')
  }
  return (
    <Modal open={open} onClose={onClose} title={`Install ${skill.name}`}>
      <div className="space-y-1.5">
        {sources.map((s) => (
          <div key={s} className="flex items-center gap-2 rounded-md border border-line px-3 py-2">
            <span className="min-w-0 flex-1 truncate font-mono text-caption">{s}</span>
            <Button size="sm" icon={<Download size={12} />} onClick={() => void install(s)}>
              Install
            </Button>
          </div>
        ))}
        <Button
          variant="ghost"
          icon={<FolderOpen size={13} />}
          onClick={async () => {
            const [dir] = await api.app.pickPaths({ directory: true, title: 'Target skills folder' })
            if (dir) await install(dir)
          }}
        >
          Other folder…
        </Button>
      </div>
    </Modal>
  )
}

function SkillFiles({ skill, onChanged }: { skill: Skill; onChanged(): void }) {
  const [path, setPath] = useState<string | null>(null)
  const [content, setContent] = useState('')
  const [original, setOriginal] = useState('')
  const [newPath, setNewPath] = useState('')
  useEffect(() => {
    if (!path) return
    void api.skills.readFile(skill.name, path).then((c) => {
      setContent(c)
      setOriginal(c)
    })
  }, [path, skill.name])
  const lang = path?.endsWith('.json') ? 'json' : path?.endsWith('.md') ? 'markdown' : 'text'
  return (
    <div className="flex h-full">
      <div className="flex w-64 shrink-0 flex-col border-r border-line">
        <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
          {skill.files.map((f) => (
            <ListItem key={f} active={f === path} onClick={() => setPath(f)}>
              <FileCode2 size={13} className="shrink-0 text-dim" />
              <span className="truncate font-mono text-caption">{f}</span>
            </ListItem>
          ))}
        </div>
        <div className="flex gap-1.5 border-t border-line p-2">
          <Input placeholder="references/api.md" value={newPath} onChange={(e) => setNewPath(e.target.value)} className="font-mono text-caption" />
          <Button
            size="sm"
            disabled={!newPath.trim()}
            onClick={async () => {
              await attempt(() => api.skills.writeFile(skill.name, newPath.trim(), ''))
              setPath(newPath.trim())
              setNewPath('')
              onChanged()
            }}
          >
            Add
          </Button>
        </div>
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        {path ? (
          <>
            <div className="flex items-center justify-between border-b border-line px-4 py-2">
              <span className="font-mono text-caption text-muted">{path}</span>
              <Button
                size="sm"
                variant="primary"
                disabled={content === original || path === 'SKILL.md'}
                title={path === 'SKILL.md' ? 'Edit SKILL.md on the first tab' : undefined}
                onClick={async () => {
                  await attempt(() => api.skills.writeFile(skill.name, path, content), 'Saved')
                  setOriginal(content)
                  onChanged()
                }}
              >
                Save file
              </Button>
            </div>
            <div className="min-h-0 flex-1 overflow-hidden">
              <Editor value={content} onChange={setContent} lang={lang} readOnly={path === 'SKILL.md'} />
            </div>
          </>
        ) : (
          <Empty title="No bundled files" />
        )}
      </div>
    </div>
  )
}

function sourcesOf(results: RegistrySkill[]): [string, RegistrySkill[]][] {
  const by = new Map<string, RegistrySkill[]>()
  for (const r of results) by.set(r.source, [...(by.get(r.source) ?? []), r])
  return [...by]
}
