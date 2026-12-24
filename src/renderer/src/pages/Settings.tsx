import { useMemo, useRef, useState } from 'react'
import { CaretRight, MagnifyingGlass, X } from '@phosphor-icons/react'
import clsx from 'clsx'
import type { Settings } from '@shared/types'
import { useSyncEffect, useWindowKey } from '@/lib/hooks'
import { isMobile, useSideBySide } from '@/lib/platform'
import { preloadPage } from '@/lib/preload'
import { matchingSections, sectionById, SETTINGS_SECTIONS, SETTINGS_TABS, type SettingsSection, type SettingsSectionId } from '@/lib/settings-sections'
import { noteSettingsSection, openSettingsSection, useSettingsPlace } from '@/lib/settings-place'
import { useApp } from '@/lib/store'
import { ModelPicker } from '@/components/ModelPicker'
import { SplitBack, SplitDetail, SplitRoot } from '@/components/SplitView'
import { Button, Input, Kbd, ListPane } from '@/components/ui'
import { DependencySettings } from './DependencySettings'
import { PhoneSettings } from './PhoneSettings'
import { WebSearchSettings } from './WebSearchSettings'
import { AboutSection } from './settings/About'
import { BackupSection } from './settings/Backup'
import { ChangesLine } from './settings/Changes'
import { ChatSection } from './settings/Chat'
import { CodingRulesSection, LanguagesSection } from './settings/Code'
import { NetworkSection, SwatchSettings } from './settings/Connections'
import { HighlightMatch, SpendGuardrailsGroup } from './settings/DisplayAndGuardrails'
import { LookSection, RunningSection } from './settings/General'
import { Group, NumberInput, Row } from './settings/parts'
import { PrivacySection } from './settings/Privacy'
import { SettingsHeader } from './settings/SettingsHeader'
import { SubagentSection, TierSection } from './settings/Subagents'
import { Toolkit3dGroup } from './settings/Toolkit3dGroup'

export { openSettingsSection }

const HERE_SECTIONS = SETTINGS_SECTIONS.filter((s) => !(s.desktopOnly && isMobile))
const FIND_KEY = window.cloth.platform === 'darwin' ? '⌘F' : 'Ctrl F'

export function SettingsPage() {
  const settings = useApp((s) => s.settings)
  if (!settings) return null
  return isMobile ? <SettingsSplit settings={settings} /> : <SettingsDocument settings={settings} />
}

function SettingsDocument({ settings }: { settings: Settings }) {
  const { section, asked } = useSettingsPlace()
  const [query, setQuery] = useState('')
  const search = useRef<HTMLInputElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const q = query.trim().toLowerCase()
  const tab = sectionById(section).tab
  const ofTab = HERE_SECTIONS.filter((s) => s.tab === tab)
  const shown = q ? matchingSections(HERE_SECTIONS, q) : ofTab

  useSyncEffect(() => preloadPage('dashboard'), [])
  useSyncEffect(() => {
    setQuery('')
    const frame = requestAnimationFrame(() => {
      if (section === ofTab[0]?.id) scroller.current?.scrollTo({ top: 0 })
      else document.getElementById(`settings-${section}`)?.scrollIntoView({ behavior: 'auto', block: 'start' })
    })
    return () => cancelAnimationFrame(frame)
  }, [asked])
  useWindowKey((e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'f' || document.querySelector('[aria-modal="true"]')) return
    e.preventDefault()
    search.current?.focus()
    search.current?.select()
  })

  return (
    <div className="@container flex h-full flex-col bg-bg">
      <SettingsHeader
        tab={tab}
        actions={
          <div className="relative w-56 max-w-full">
            <MagnifyingGlass size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-dim" aria-hidden="true" />
            <Input ref={search} className="pl-8 pr-14" placeholder="Find a setting" aria-label="Find a setting" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setQuery('')} />
            <span className="absolute right-2 top-1/2 flex -translate-y-1/2">
              {query ? (
                <button type="button" onClick={() => setQuery('')} className="rounded text-dim outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-crimson-line" aria-label="Clear search">
                  <X size={14} />
                </button>
              ) : (
                <span className="pointer-events-none">
                  <Kbd>{FIND_KEY}</Kbd>
                </span>
              )}
            </span>
          </div>
        }
      />
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto px-5">
        <div className={clsx('mx-auto space-y-6 pb-16 pt-5 @min-[1200px]:max-w-[2400px]', tab === 'privacy' && !q ? 'max-w-[864px]' : 'max-w-[780px]')}>
          {q && shown.length > 0 && (
            <div role="status" className="text-caption tabular-nums text-dim">
              {shown.length} matching {shown.length === 1 ? 'section' : 'sections'}
            </div>
          )}
          {!q && ofTab.length > 5 && (
            <nav aria-label="On this page" className="flex flex-wrap gap-1.5">
              {ofTab.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => openSettingsSection(s.id)}
                  className="h-7 rounded-md border border-line px-2.5 text-caption text-muted outline-none transition-colors hover:border-line-strong hover:bg-elev hover:text-fg focus-visible:ring-2 focus-visible:ring-crimson-line"
                >
                  {s.name}
                </button>
              ))}
            </nav>
          )}
          {shown.map((s) => (
            <SectionView key={s.id} section={s} query={q} settings={settings} />
          ))}
          {!shown.length && (
            <p className="py-12 text-center text-ui text-dim">
              Nothing matches <span className="text-fg">“{query.trim()}”</span>. Try a word like “theme”, “backup” or “port”.
            </p>
          )}
          {!q && <ChangesLine settings={settings} />}
        </div>
      </div>
    </div>
  )
}

function SectionView({ section: s, query, settings }: { section: SettingsSection; query: string; settings: Settings }) {
  return (
    <section
      id={`settings-${s.id}`}
      aria-labelledby={`settings-${s.id}-title`}
      className="scroll-mt-4 @min-[1200px]:grid @min-[1200px]:grid-cols-[260px_minmax(0,1fr)] @min-[1200px]:gap-x-12 @min-[2100px]:grid-cols-[360px_minmax(0,1fr)]"
    >
      <div className="mb-3 @min-[1200px]:sticky @min-[1200px]:top-6 @min-[1200px]:self-start">
        <h2 id={`settings-${s.id}-title`} className="text-body font-semibold text-fg">
          <HighlightMatch text={s.name} query={query} />
        </h2>
        {s.blurb && (
          <p className="mt-0.5 max-w-[64ch] text-caption text-dim">
            <HighlightMatch text={s.blurb} query={query} />
          </p>
        )}
      </div>
      <div className={clsx('min-w-0 gap-x-6 *:break-inside-avoid', s.id !== 'privacy' && '@min-[1500px]:has-[>*+*]:columns-2 @min-[1500px]:[&>section:only-child]:max-w-[calc(50%-12px)]')}>
        <SectionBody id={s.id} settings={settings} />
      </div>
    </section>
  )
}

function SettingsSplit({ settings }: { settings: Settings }) {
  const { section, asked } = useSettingsPlace()
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(asked > 0)
  const side = useSideBySide()
  const shown = useMemo(() => matchingSections(HERE_SECTIONS, query), [query])
  const current = HERE_SECTIONS.find((s) => s.id === section) ?? HERE_SECTIONS[0]

  useSyncEffect(() => {
    if (!asked) return
    setQuery('')
    setOpen(true)
    useSettingsPlace.setState({ asked: 0 })
  }, [asked])

  const pick = (id: SettingsSectionId) => {
    if (id === 'usage') return openSettingsSection(id)
    noteSettingsSection(id)
    setOpen(true)
  }

  return (
    <SplitRoot open={open} onBack={() => setOpen(false)}>
      <ListPane
        width={248}
        header={
          <div className="space-y-2">
            <div className="text-ui font-semibold">Settings</div>
            <div className="relative">
              <MagnifyingGlass size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-dim" aria-hidden="true" />
              <Input className="pl-7 pr-7" placeholder="Search settings" aria-label="Search settings" value={query} onChange={(e) => setQuery(e.target.value)} />
              {query && (
                <button type="button" onClick={() => setQuery('')} className="absolute right-2 top-1/2 -translate-y-1/2 text-dim hover:text-fg" aria-label="Clear search">
                  <X size={13} />
                </button>
              )}
            </div>
          </div>
        }
      >
        {SETTINGS_TABS.map((t) => {
          const own = shown.filter((s) => s.tab === t.id)
          if (!own.length) return null
          return (
            <div key={t.id} className="pb-2">
              {(own.length > 1 || own[0].name !== t.name) && <div className="px-3 pb-1 pt-2 text-caption font-medium text-dim">{t.name}</div>}
              {own.map((s) => {
                const on = side && s.id === current.id
                return (
                  <button
                    key={s.id}
                    type="button"
                    aria-current={on ? 'page' : undefined}
                    onClick={() => pick(s.id)}
                    className={clsx(
                      'mx-0.5 my-0.5 flex w-[calc(100%-4px)] items-center gap-3 rounded-[10px] px-2.5 py-2 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-crimson-line mobile:min-h-[48px]',
                      on ? 'bg-elev-2 text-fg' : 'text-fg hover:bg-elev'
                    )}
                  >
                    <span className="min-w-0 flex-1 text-body font-medium">{s.name}</span>
                    {!side && <CaretRight size={14} className="text-dim" aria-hidden="true" />}
                  </button>
                )
              })}
            </div>
          )
        })}
        {!shown.length && <div className="p-4 text-center text-caption text-dim">Nothing matches “{query.trim()}”.</div>}
        {!query.trim() && (
          <div className="px-2 py-3">
            <ChangesLine settings={settings} />
          </div>
        )}
      </ListPane>

      <SplitDetail>
        <div className="h-full overflow-y-auto px-6 pb-10 pt-6 mobile:px-4 mobile:pt-3">
          <div className="mb-5 flex items-start gap-2">
            <SplitBack className="mt-0.5" />
            <h1 className="text-title font-semibold tracking-tight">{current.name}</h1>
          </div>
          <SectionBody id={current.id} settings={settings} />
        </div>
      </SplitDetail>
    </SplitRoot>
  )
}

function SectionBody({ id, settings }: { id: SettingsSectionId; settings: Settings }) {
  const update = useApp((s) => s.updateSettings)
  switch (id) {
    case 'look':
      return <LookSection settings={settings} />
    case 'running':
      return <RunningSection settings={settings} />
    case 'backup':
      return <BackupSection />
    case 'models':
      return (
        <>
          <Group>
            <Row label="Chat">
              <ModelPicker className="w-72 mobile:w-full" value={settings.defaultModel} onChange={(m) => void update({ defaultModel: m })} allowNone noneLabel="None" />
            </Row>
            <Row label="Embeddings">
              <ModelPicker className="w-72 mobile:w-full" kind="embedding" value={settings.embeddingModel} onChange={(m) => void update({ embeddingModel: m })} allowNone noneLabel="None (BM25 only)" />
            </Row>
            <Row label="Images">
              <ModelPicker className="w-72 mobile:w-full" kind="image" value={settings.imageModel} onChange={(m) => void update({ imageModel: m })} allowNone noneLabel="First image model available" />
            </Row>
          </Group>
          <Toolkit3dGroup settings={settings} onUpdate={update} />
        </>
      )
    case 'spending':
      return <SpendGuardrailsGroup settings={settings} onUpdate={update} />
    case 'subagents':
      return (
        <>
          <SubagentSection value={settings.subagents} />
          <TierSection tiers={settings.agentTiers} />
        </>
      )
    case 'privacy':
      return <PrivacySection settings={settings} />
    case 'phone':
      return <PhoneSettings />
    case 'usage':
      return (
        <Group>
          <Row label="Usage" hint="Tokens, cost and which models did the work.">
            <Button onClick={() => openSettingsSection('usage')}>Open Usage</Button>
          </Row>
        </Group>
      )
    case 'chat':
      return <ChatSection settings={settings} />
    case 'knowledge':
      return (
        <Group>
          <Row label="Chunk size" track="chunkSize" hint="Smaller chunks give sharper matches with less context around them.">
            <NumberInput value={settings.chunkSize} min={300} max={8000} step={100} suffix="chars" onCommit={(chunkSize) => void update({ chunkSize })} />
          </Row>
          <Row label="Overlap" track="chunkOverlap" hint="Text repeated between neighbouring chunks so sentences aren’t cut in half.">
            <NumberInput value={settings.chunkOverlap} min={0} max={2000} step={50} suffix="chars" onCommit={(chunkOverlap) => void update({ chunkOverlap })} />
          </Row>
        </Group>
      )
    case 'design':
      return (
        <Group>
          <Row label="Design systems" hint="They live in the Library.">
            <Button size="sm" onClick={() => useApp.getState().openDesign(null)}>
              Open design systems
            </Button>
          </Row>
        </Group>
      )
    case 'coding':
      return <CodingRulesSection />
    case 'languages':
      return <LanguagesSection languages={settings.languages ?? []} />
    case 'web':
      return <WebSearchSettings />
    case 'network':
      return <NetworkSection settings={settings} />
    case 'swatches':
      return <SwatchSettings settings={settings} />
    case 'mcp':
      return (
        <Group>
          <Row label="Port" track="mcpPort" hint="Change it if another app already uses this port.">
            <NumberInput value={settings.mcpPort} min={1024} max={65535} onCommit={(mcpPort) => void update({ mcpPort })} />
          </Row>
        </Group>
      )
    case 'deps':
      return <DependencySettings />
    case 'about':
      return <AboutSection />
  }
}
