import { useEffect, useMemo, useRef, useState } from 'react'
import clsx from 'clsx'
import { CaretLeft, Copy, DesktopTower, DeviceMobile, Moon, Plus, Star, Sun, Trash } from '@phosphor-icons/react'
import type { Project } from '@shared/types'
import { DEFAULT_SAMPLE, buildDesign, fontStack, systemPalette, type DesignInput, type DesignSystem } from '@shared/design'
import { api } from '@/lib/api'
import { hasCache, useCachedState } from '@/lib/cache'
import { attempt, useApp } from '@/lib/store'
import { isMobile, useSideBySide } from '@/lib/platform'
import { loadDesignFont } from '@/lib/designFonts'
import { Button, IconButton, Segmented, confirmAction } from '@/components/ui'
import { SwatchesHeader } from '@/components/SwatchesHeader'
import { ProjectsSync } from './design/ProjectsSync'
import { GuidedSetup } from './design/Guided'
import { SampleScreen } from './design/Sample'
import { SimpleControls, UseInProject } from './design/Simple'

export function DesignPage() {
  // Opened for a project (from the chat sidebar), or from the Swatches tabs.
  const focus = useApp((s) => s.designFocus)
  const [designs, setDesigns] = useCachedState<DesignSystem[]>('design:list', [])
  const [activeId, setActiveId] = useState<string | null>(() => focus?.designId ?? localStorage.getItem('cloth.design'))
  const [open, setOpen] = useState(() => !!focus?.designId)
  const [loaded, setLoaded] = useState(() => hasCache('design:list'))
  const [guided, setGuided] = useState<'describe' | 'presets' | null>(null)
  const [projects, setProjects] = useCachedState<Project[]>('design:projects', [])
  const settings = useApp((s) => s.settings)
  const defaultId = settings?.defaultDesignId ?? null
  const forProject = focus?.projectId ? (projects.find((p) => p.id === focus.projectId) ?? null) : null

  const load = async (select?: string) => {
    const list = await api.design.list()
    setDesigns(list)
    setLoaded(true)
    void api.projects.list().then(setProjects, () => undefined)
    if (select) setActiveId(select)
  }
  useEffect(() => {
    void load()
  }, [])
  useEffect(() => {
    try {
      if (activeId) localStorage.setItem('cloth.design', activeId)
    } catch {
      /* storage unavailable */
    }
  }, [activeId])

  const createBlank = async () => {
    const d = await attempt(() => api.design.create({}))
    if (!d) return
    setGuided(null)
    await load(d.id)
    setOpen(true)
  }
  const created = async (id: string) => {
    setGuided(null)
    await load(id)
    setOpen(true)
  }
  const openDesign = (id: string) => (setActiveId(id), setOpen(true))
  const setDefault = (id: string | null) => void useApp.getState().updateSettings({ defaultDesignId: id })

  const active = open ? (designs.find((d) => d.id === activeId) ?? null) : null
  if (guided) return <GuidedSetup start={guided} askDefault={!defaultId} onCancel={() => setGuided(null)} onCreated={(id) => void created(id)} onBlank={() => void createBlank()} />
  if (active)
    return (
      <DesignEditor
        key={active.id}
        design={active}
        isDefault={active.id === defaultId}
        forProjectId={forProject && forProject.designId !== active.id ? forProject.id : null}
        onDefault={(on) => setDefault(on ? active.id : null)}
        onBack={() => (setOpen(false), void load())}
        onSaved={(d) => setDesigns((ds) => ds.map((x) => (x.id === d.id ? d : x)))}
        onDeleted={() => (setOpen(false), void load())}
        onDuplicated={(id) => void load(id)}
      />
    )
  const hint = forProject && !forProject.designId && <p className="rounded-[12px] border border-line bg-elev px-4 py-3 text-ui text-muted">Pick or make a design system for {forProject.name}.</p>
  // The default first, then the most recently changed.
  const ordered = [...designs].sort((a, b) => Number(b.id === defaultId) - Number(a.id === defaultId))
  const empty = loaded && !designs.length
  const actions = !empty && (
    <>
      <Button size="sm" onClick={() => setGuided('presets')}>Start from a finished look</Button>
      <Button size="sm" variant="primary" icon={<Plus size={13} />} onClick={() => setGuided('describe')}>
        New design system
      </Button>
    </>
  )
  return (
    <div className="flex h-full flex-col bg-bg">
      <SwatchesHeader page="design" count={loaded ? designs.length : null} actions={actions} />
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5 mobile:px-3 mobile:py-4">
        <div className="mx-auto grid max-w-5xl gap-4">
        {hint}
        {empty ? (
          <div className="grid justify-items-center gap-3 rounded-[14px] border border-dashed border-line-strong px-5 py-14 text-center">
            <div className="mb-2 flex gap-2.5" aria-hidden="true">
              {[
                ['#f1f6f3', '#059669'],
                ['#fbf5f2', '#c46a45'],
                ['#17141a', '#b07ab0']
              ].map(([bg, c]) => (
                <span key={c} className="relative h-11 w-16 overflow-hidden rounded-lg border border-line-strong" style={{ background: bg }}>
                  <span className="absolute bottom-2 left-2 h-2.5 w-7 rounded" style={{ background: c }} />
                </span>
              ))}
            </div>
            <h2 className="text-section font-semibold tracking-tight">Make your first design system</h2>
            <p className="max-w-[46ch] text-ui text-muted">Colours, fonts and components that your projects’ chats follow when they build.</p>
            <div className="mt-2 flex flex-wrap justify-center gap-2">
              <Button variant="primary" onClick={() => setGuided('describe')}>
                Describe a look
              </Button>
              <Button onClick={() => setGuided('presets')}>Start from a finished look</Button>
            </div>
          </div>
        ) : (
          <div aria-label="Design systems" className="grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-4">
            {ordered.map((d) => (
              <DesignCard key={d.id} design={d} isDefault={d.id === defaultId} projects={projects.filter((p) => p.designId === d.id).length} onOpen={() => openDesign(d.id)} />
            ))}
          </div>
        )}
        </div>
      </div>
    </div>
  )
}

/**
 * A system as a specimen: a corner of a screen drawn in its own colours, fonts and corners, with the words
 * written for its product, so systems are told apart by looking rather than by reading their names.
 */
function DesignCard({ design, isDefault, projects, onOpen }: { design: DesignSystem; isDefault: boolean; projects: number; onOpen(): void }) {
  const input = design.input
  const d = useMemo(() => buildDesign(input), [input])
  useEffect(() => {
    void loadDesignFont(input.fontHeading)
    if (input.fontSans !== input.fontHeading) void loadDesignFont(input.fontSans)
  }, [input.fontHeading, input.fontSans])
  const r = input.mode === 'light' ? d.roles.light : d.roles.dark
  const strip = input.palette.length ? input.palette : systemPalette(input, d)
  const words = input.sample ?? DEFAULT_SAMPLE
  const radius = Math.min(input.radius, 14)
  const sans = fontStack(input, 'sans')
  return (
    <button
      onClick={onOpen}
      aria-label={`Open ${design.name}${isDefault ? ', the default' : ''}`}
      className="group flex min-w-0 flex-col overflow-hidden rounded-[14px] border border-line bg-panel text-left outline-none transition-colors hover:border-line-strong focus-visible:ring-2 focus-visible:ring-crimson-line"
    >
      <div className="relative grid min-h-[188px] flex-1 content-between gap-4 p-[18px]" style={{ background: r.background, color: r.text, fontFamily: sans }}>
        <div className="flex items-center gap-3">
          <span className="min-w-0 flex-1 truncate text-[12px] font-medium" style={{ color: r.textMuted }}>
            {words.app}
          </span>
          <span className="flex shrink-0" aria-hidden="true">
            {strip.slice(0, 6).map((c, i) => (
              <span key={i} className="-ml-1 h-3.5 w-3.5 rounded-full first:ml-0" style={{ background: c, boxShadow: `0 0 0 1.5px ${r.background}` }} />
            ))}
          </span>
        </div>
        <div className="grid gap-3">
          <span
            className="line-clamp-2 [text-wrap:balance]"
            style={{ fontFamily: fontStack(input, 'heading'), fontWeight: input.headingWeight, letterSpacing: `${input.headingTracking}em`, fontSize: 24, lineHeight: 1.1 }}
          >
            {words.title}
          </span>
          <span className="flex flex-wrap gap-2 text-[12px] font-semibold">
            <span style={{ background: r.primary, color: r.onPrimary, borderRadius: radius, padding: '6px 12px' }}>{words.primary}</span>
            <span style={{ border: `1px solid ${r.borderStrong}`, color: r.text, borderRadius: radius, padding: '5px 11px' }}>{words.secondary}</span>
          </span>
        </div>
      </div>
      <div className="flex items-center gap-2 border-t border-line px-4 py-3">
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="truncate text-ui font-semibold text-fg">{design.name}</span>
          <span className="truncate text-caption text-dim" translate="no">
            {input.fontHeading}
            {input.fontSans !== input.fontHeading ? ` and ${input.fontSans}` : ''}
          </span>
        </span>
        <span className="grid shrink-0 justify-items-end gap-0.5 text-caption">
          {isDefault ? (
            <span className="flex items-center gap-1 text-warn" title="New projects follow this system">
              <Star size={11} weight="fill" aria-hidden="true" /> Default
            </span>
          ) : (
            <span aria-hidden="true">&nbsp;</span>
          )}
          <span className="tabular-nums text-dim">{projects ? `${projects} project${projects === 1 ? '' : 's'}` : 'No projects'}</span>
        </span>
      </div>
    </button>
  )
}

// ─── Editor ───────────────────────────────────────────────────────────────────

function DesignEditor({
  design,
  isDefault,
  forProjectId,
  onDefault,
  onBack,
  onSaved,
  onDeleted,
  onDuplicated
}: {
  design: DesignSystem
  isDefault: boolean
  /** Opened for this project: "Use in a project" offers it first. */
  forProjectId: string | null
  onDefault(on: boolean): void
  onBack(): void
  onSaved(d: DesignSystem): void
  onDeleted(): void
  onDuplicated(id: string): void
}) {
  const [name, setName] = useState(design.name)
  const [input, setInput] = useState<DesignInput>(design.input)
  const [saves, setSaves] = useState(0)
  const [phoneTab, setPhoneTab] = useState<'edit' | 'view'>('edit')
  const [theme, setTheme] = useState<'light' | 'dark'>(design.input.mode === 'light' ? 'light' : 'dark')
  const [width, setWidth] = useState<'wide' | 'phone'>('wide')
  const [tab, setTab] = useState<'sample' | 'projects'>('sample')
  const side = useSideBySide()

  // Save shortly after the last change.
  const first = useRef(true)
  useEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    const t = setTimeout(() => void api.design.update(design.id, { name, input }).then((d) => (onSaved(d), setSaves((n) => n + 1)), () => undefined), 400)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name, input])
  useEffect(() => {
    if (input.mode !== 'both') setTheme(input.mode)
  }, [input.mode])

  const remove = async () => {
    if (!(await confirmAction(`“${design.name}” is deleted. Projects that follow it stop doing so.`, { title: 'Delete design system?', confirmLabel: 'Delete', danger: true }))) return
    await attempt(() => api.design.remove(design.id))
    onDeleted()
  }
  const duplicate = async () => {
    const d = await attempt(() => api.design.duplicate(design.id))
    if (d) onDuplicated(d.id)
  }

  const controls = <SimpleControls input={input} set={setInput} />
  const themeSwitch = input.mode === 'both' && (
    <Segmented
      value={theme}
      onChange={setTheme}
      items={[
        { value: 'dark', label: <Moon size={13} />, title: 'Dark' },
        { value: 'light', label: <Sun size={13} />, title: 'Light' }
      ]}
    />
  )
  const widthSwitch = !isMobile && (
    <Segmented
      value={width}
      onChange={setWidth}
      items={[
        { value: 'wide', label: <DesktopTower size={13} />, title: 'Wide' },
        { value: 'phone', label: <DeviceMobile size={13} />, title: 'Phone width' }
      ]}
    />
  )
  const phoneFrame = width === 'phone' && tab === 'sample'
  const view = (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-2 overflow-x-auto border-b border-line px-4 py-2 mobile:px-3">
        <Segmented
          value={tab}
          onChange={setTab}
          items={[
            { value: 'sample', label: 'Sample screen' },
            { value: 'projects', label: 'Projects' }
          ]}
        />
        <div className="flex-1" />
        {tab === 'sample' && widthSwitch}
        {tab === 'sample' && themeSwitch}
      </div>
      {tab === 'projects' ? (
        <div className="min-h-0 flex-1">
          <ProjectsSync designId={design.id} version={saves} />
        </div>
      ) : (
        <div className={clsx('min-h-0 flex-1 overflow-auto', phoneFrame && 'bg-elev/40 py-6')}>
          <div className={clsx(phoneFrame ? 'mx-auto w-[390px] overflow-hidden rounded-[28px] border border-line-strong shadow-2xl shadow-black/50' : 'flex min-h-full flex-col')}>
            <SampleScreen input={input} theme={theme} name={name} />
          </div>
        </div>
      )}
    </div>
  )

  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b border-line px-4 py-2.5 mobile:px-3">
        <button onClick={onBack} className="-ml-1.5 flex h-8 items-center gap-1 rounded-lg pl-1 pr-2 text-ui text-dim hover:bg-elev-2 hover:text-fg" aria-label="All design systems">
          <CaretLeft size={14} /> <span className="mobile:hidden">Designs</span>
        </button>
        <input value={name} onChange={(e) => setName(e.target.value)} aria-label="Name" className="min-w-0 flex-1 bg-transparent text-section font-semibold tracking-tight outline-none" />
        <UseInProject designId={design.id} version={saves} forProjectId={forProjectId} />
        <Button icon={<Star size={14} weight={isDefault ? 'fill' : 'regular'} className={isDefault ? 'text-warn' : undefined} />} onClick={() => onDefault(!isDefault)} aria-pressed={isDefault} title={isDefault ? 'New projects follow this system. Click to stop.' : 'Make new projects follow this system'}>
          <span className="mobile:hidden">{isDefault ? 'Default' : 'Make default'}</span>
        </Button>
        <IconButton title="Duplicate" onClick={() => void duplicate()}>
          <Copy size={15} />
        </IconButton>
        <IconButton title="Delete" onClick={() => void remove()}>
          <Trash size={15} />
        </IconButton>
      </div>
      {side ? (
        <div className="flex min-h-0 flex-1">
          <div className="w-[300px] shrink-0 overflow-y-auto overflow-x-hidden border-r border-line">{controls}</div>
          {view}
        </div>
      ) : (
        <>
          <div className="shrink-0 border-b border-line px-3 py-2">
            <Segmented
              value={phoneTab}
              onChange={setPhoneTab}
              items={[
                { value: 'edit', label: 'Edit' },
                { value: 'view', label: 'Preview' }
              ]}
            />
          </div>
          {phoneTab === 'edit' ? <div className="min-h-0 flex-1 overflow-y-auto">{controls}</div> : view}
        </>
      )}
    </div>
  )
}
