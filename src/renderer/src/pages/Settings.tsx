import { useRef, useState, type ComponentType } from 'react'
import clsx from 'clsx'
import { CaretDown, CaretLeft, ChatCircle, CheckCircle, Code, Cpu, DeviceMobile, GearSix, Globe, HardDrive, MagnifyingGlass, PencilSimple, Robot, ShieldCheck, Wrench, X, type Icon } from '@phosphor-icons/react'
import type { Settings } from '@shared/types'
import { useBackHandler } from '@/lib/back'
import { useSyncEffect, useWindowKey } from '@/lib/hooks'
import { isMobile } from '@/lib/platform'
import { resetSettings, trackedSetting, type TrackedSetting } from '@/lib/settings-changes'
import { closeSettingsView, showSettingsTab, useSettingsPlace } from '@/lib/settings-place'
import { matchingRows, rowsHere, SETTINGS_TABS, SETTINGS_VIEWS, tabName, type SettingsRow, type SettingsRowId, type SettingsTab, type SettingsView } from '@/lib/settings-rows'
import { useApp } from '@/lib/store'
import { Button, IconButton, Input, Modal } from '@/components/ui'
import { BackupRow, MoveRow, MoveView, RestoreRow, RestoreView, UndoRestoreRow } from './settings/Backup'
import * as Chats from './settings/Chats'
import * as CodeRows from './settings/Code'
import * as Data from './settings/Data'
import * as General from './settings/General'
import * as Helpers from './settings/Helpers'
import * as Models from './settings/Models'
import * as Phone from './settings/Phone'
import { AskBeforeSendingRow, SentRow, SentView } from './settings/Privacy'
import * as Programs from './settings/Programs'
import * as Web from './settings/Web'

const ICONS: Record<SettingsTab, Icon> = { general: GearSix, chats: ChatCircle, models: Cpu, helpers: Robot, privacy: ShieldCheck, phone: DeviceMobile, code: Code, web: Globe, programs: Wrench, data: HardDrive }

const ROWS: Record<SettingsRowId, ComponentType> = {
  theme: General.ThemeRow,
  textSize: General.TextSizeRow,
  keepRunning: General.KeepRunningRow,
  openAtLogin: General.OpenAtLoginRow,
  missedRuns: General.MissedRunsRow,
  aiTitles: Chats.AiTitlesRow,
  titleModel: Chats.TitleModelRow,
  autoCompact: Chats.AutoCompactRow,
  density: Chats.DensityRow,
  chatTheme: Chats.ChatThemeRow,
  chatThemeStrength: Chats.ChatThemeStrengthRow,
  ownThemes: Chats.OwnThemesRow,
  archived: Chats.ArchivedRow,
  mainFolder: Chats.MainFolderRow,
  chunkSize: Chats.ChunkSizeRow,
  chunkOverlap: Chats.ChunkOverlapRow,
  defaultModel: Models.DefaultModelRow,
  imageModel: Models.ImageModelRow,
  embeddingModel: Models.EmbeddingModelRow,
  dailyLimit: Models.DailyLimitRow,
  runLimit: Models.RunLimitRow,
  usage: Models.UsageRow,
  hfToken: Models.HfTokenRow,
  local3d: Models.Local3dRow,
  localAudio: Models.LocalAudioRow,
  helpersOn: Helpers.HelpersOnRow,
  helperModel: Helpers.HelperModelRow,
  helperAccess: Helpers.HelperAccessRow,
  helperThinking: Helpers.HelperThinkingRow,
  savedAgents: Helpers.SavedAgentsRow,
  reviewModel: Helpers.ReviewModelRow,
  helperSteps: Helpers.HelperStepsRow,
  helperParallel: Helpers.HelperParallelRow,
  levels: Helpers.LevelsRow,
  helperRules: Helpers.HelperRulesRow,
  askBeforeSending: AskBeforeSendingRow,
  sent: SentRow,
  remoteEnabled: Phone.RemoteEnabledRow,
  remoteKeepAwake: Phone.RemoteKeepAwakeRow,
  phones: Phone.PhonesRow,
  remotePort: Phone.RemotePortRow,
  codeWhen: CodeRows.CodeWhenRow,
  codeFix: CodeRows.CodeFixRow,
  codeNoSetup: CodeRows.CodeNoSetupRow,
  formatters: CodeRows.FormattersRow,
  languages: CodeRows.LanguagesRow,
  codeRules: CodeRows.CodeRulesRow,
  design: CodeRows.DesignRow,
  webEngine: Web.WebEngineRow,
  webResults: Web.WebResultsRow,
  trySearch: Web.TrySearchRow,
  webAllowPrivate: Web.WebAllowPrivateRow,
  swatchNetwork: Web.SwatchNetworkRow,
  connection: Web.ConnectionRow,
  searxngUrl: Web.SearxngUrlRow,
  searxngRun: Web.SearxngRunRow,
  obscuraPath: Web.ObscuraPathRow,
  certificate: Web.CertificateRow,
  swatchPort: Web.SwatchPortRow,
  mcpPort: Web.McpPortRow,
  programs: Programs.ProgramsRow,
  containers: Programs.ContainersRow,
  checkPrograms: Programs.CheckProgramsRow,
  bundled: Programs.BundledRow,
  backup: BackupRow,
  restore: RestoreRow,
  undoRestore: UndoRestoreRow,
  move: MoveRow,
  updates: Data.UpdatesRow,
  configDir: Data.ConfigDirRow,
  dataDir: Data.DataDirRow,
  skillsDir: Data.SkillsDirRow,
  setup: Data.SetupRow,
  importApps: Data.ImportAppsRow,
  version: Data.VersionRow,
  reset: Data.ResetRow
}

const VIEWS: Record<SettingsView, ComponentType> = {
  archived: Chats.ArchivedView,
  levels: Helpers.LevelsView,
  helperRules: Helpers.HelperRulesView,
  sent: SentView,
  pair: Phone.PairView,
  languages: CodeRows.LanguagesView,
  formatters: CodeRows.FormattersView,
  trySearch: Web.TrySearchView,
  restore: RestoreView,
  move: MoveView
}

export function SettingsPage() {
  const settings = useApp((s) => s.settings)
  return settings && <SettingsPanel settings={settings} />
}

export function SettingsWindow() {
  const settings = useApp((s) => s.settings)
  const close = () => {
    useApp.getState().closeSettings()
    closeSettingsView()
  }
  if (!settings) return null
  return (
    <Modal open bare title="Settings" width={960} onClose={close}>
      <div className="h-[min(620px,85vh)]">
        <SettingsPanel settings={settings} onClose={close} />
      </div>
    </Modal>
  )
}

function useSaved(): boolean {
  const at = useApp((s) => s.settingsSavedAt)
  const [saved, setSaved] = useState(false)
  useSyncEffect(() => {
    if (Date.now() - at > 2000) return
    setSaved(true)
    const t = setTimeout(() => setSaved(false), 2200)
    return () => clearTimeout(t)
  }, [at])
  return saved
}

function SettingsPanel({ settings, onClose }: { settings: Settings; onClose?(): void }) {
  const { tab: lastTab, view, row, asked } = useSettingsPlace()
  const [query, setQuery] = useState('')
  const [onlyChanged, setOnlyChanged] = useState(false)
  const [open, setOpen] = useState<Partial<Record<SettingsTab, boolean>>>({})
  const search = useRef<HTMLInputElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const saved = useSaved()
  const attention = { programs: Programs.useProgramsNeedAttention() } as Partial<Record<SettingsTab, boolean>>

  const rows = rowsHere(settings, isMobile)
  const tabs = SETTINGS_TABS.filter((t) => rows.some((r) => r.tab === t.id))
  const tab = tabs.some((t) => t.id === lastTab) ? lastTab : 'general'
  const changedRows = rows.filter((r) => r.track && trackedSetting(r.track)?.changed(settings))
  const only = onlyChanged && changedRows.length > 0
  const q = query.trim()
  const found = q ? matchingRows(rows, q) : only ? changedRows : null
  const View = !found && view ? VIEWS[view] : null

  const clear = () => {
    setQuery('')
    setOnlyChanged(false)
  }
  const go = (t: SettingsTab) => {
    clear()
    showSettingsTab(t)
  }
  useBackHandler(isMobile && !!View, closeSettingsView)
  useSyncEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 0
  }, [tab, view, only, q])
  useSyncEffect(() => {
    if (!row) return
    clear()
    if (rows.find((r) => r.id === row)?.more) setOpen((o) => ({ ...o, [tab]: true }))
    const frame = requestAnimationFrame(() => scroller.current?.querySelector(`[data-setting="${row}"]`)?.scrollIntoView({ block: 'center' }))
    return () => cancelAnimationFrame(frame)
  }, [asked])
  useWindowKey((e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'f' || document.querySelector('[role=alertdialog]')) return
    e.preventDefault()
    search.current?.focus()
    search.current?.select()
  })

  const heading = q ? 'Results' : only ? 'Changed settings' : view ? SETTINGS_VIEWS[view].name : tabName(tab)
  return (
    <div className="@container h-full">
      <div className="flex h-full flex-col @min-[700px]:flex-row">
        <div className="flex shrink-0 flex-col border-b border-line bg-bg p-3 @min-[700px]:min-h-0 @min-[700px]:w-[232px] @min-[700px]:border-b-0 @min-[700px]:border-r @min-[700px]:px-2.5 @min-[700px]:pt-4">
          <h1 className="px-2.5 pb-3 text-section font-semibold tracking-tight">Settings</h1>
          <div className="relative">
            <MagnifyingGlass size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-dim" aria-hidden="true" />
            <Input
              ref={search}
              className="pl-8 pr-8"
              placeholder="Find a setting"
              aria-label="Find a setting"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Escape' || !query) return
                e.stopPropagation()
                setQuery('')
              }}
            />
            {query && (
              <IconButton aria-label="Clear search" title="Clear" className="absolute right-0.5 top-0.5" onClick={() => setQuery('')}>
                <X size={13} />
              </IconButton>
            )}
          </div>
          <nav aria-label="Settings" className="mt-2.5 flex gap-0.5 overflow-x-auto @min-[700px]:min-h-0 @min-[700px]:flex-1 @min-[700px]:flex-col @min-[700px]:overflow-y-auto">
            {tabs.map((t) => (
              <TabButton key={t.id} icon={ICONS[t.id]} name={t.name} on={!found && t.id === tab} warn={!isMobile && !!attention[t.id]} onClick={() => go(t.id)} />
            ))}
          </nav>
        </div>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <header className="flex min-h-14 shrink-0 flex-wrap items-center gap-2 px-4 @min-[700px]:pl-7 @min-[700px]:pr-3">
            {View && (
              <IconButton aria-label="Back" title="Back" className="-ml-2 h-8 w-8" onClick={closeSettingsView}>
                <CaretLeft size={16} weight="bold" />
              </IconButton>
            )}
            <h2 className="min-w-0 flex-1 truncate text-section font-semibold tracking-tight">{heading}</h2>
            <span role="status" className="flex items-center gap-1.5 text-ui font-medium text-ok">
              {saved && (
                <>
                  <CheckCircle size={16} weight="fill" aria-hidden="true" /> Saved
                </>
              )}
            </span>
            {changedRows.length > 0 && (
              <Button size="sm" aria-pressed={only} className={clsx(only && 'border-crimson-line')} icon={<PencilSimple size={13} />} onClick={() => (setQuery(''), setOnlyChanged(!only))}>
                {changedRows.length} changed
              </Button>
            )}
            {onClose && (
              <IconButton aria-label="Close settings" title="Close (Esc)" className="h-8 w-8" onClick={onClose}>
                <X size={16} />
              </IconButton>
            )}
          </header>
          <div ref={scroller} className="@container min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-6 @min-[700px]:px-7">
            {View ? (
              <View />
            ) : found ? (
              <Found rows={found} />
            ) : (
              <TabRows key={tab} rows={rows.filter((r) => r.tab === tab)} open={!!open[tab]} onToggle={() => setOpen({ ...open, [tab]: !open[tab] })} />
            )}
            {only && !q && (
              <Button className="mt-4" onClick={() => useApp.getState().updateSettings(resetSettings(settings, changedRows.map((r) => trackedSetting(r.track!)).filter((t): t is TrackedSetting => !!t)))}>
                Reset all
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

function TabButton({ icon: I, name, on, warn, onClick }: { icon: Icon; name: string; on: boolean; warn: boolean; onClick(): void }) {
  return (
    <button
      type="button"
      aria-current={on ? 'page' : undefined}
      onClick={onClick}
      className={clsx('flex h-9 shrink-0 items-center gap-2.5 whitespace-nowrap rounded-lg px-2.5 text-left text-ui font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-crimson-line mobile:h-10', on ? 'bg-elev-2 text-fg' : 'text-muted hover:bg-tint/[0.05] hover:text-fg')}
    >
      <I size={17} className="shrink-0" aria-hidden="true" />
      <span className="flex-1">{name}</span>
      {warn && <span role="img" aria-label="Needs attention" title="Needs attention" className="h-2 w-2 shrink-0 rounded-full bg-warn" />}
    </button>
  )
}

function Rows({ rows }: { rows: readonly SettingsRow[] }) {
  return rows.map((r) => {
    const View = ROWS[r.id]
    return <View key={r.id} />
  })
}

function TabRows({ rows, open, onToggle }: { rows: SettingsRow[]; open: boolean; onToggle(): void }) {
  const more = rows.filter((r) => r.more)
  return (
    <>
      <Rows rows={rows.filter((r) => !r.more)} />
      {more.length > 0 && (
        <button type="button" aria-expanded={open} onClick={onToggle} className="flex h-11 w-full items-center gap-2 border-t border-line text-left text-ui font-medium text-muted outline-none first:border-t-0 hover:text-fg focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-crimson-line">
          <CaretDown size={13} className={clsx('transition-transform', open && 'rotate-180')} aria-hidden="true" />
          {open ? 'Show less' : `Show ${more.length} more`}
        </button>
      )}
      {open && <Rows rows={more} />}
    </>
  )
}

function Found({ rows }: { rows: SettingsRow[] }) {
  if (!rows.length) return <p className="py-10 text-ui text-muted">No setting matches that. Try “theme”, “backup” or “port”.</p>
  return SETTINGS_TABS.map((t) => {
    const own = rows.filter((r) => r.tab === t.id)
    if (!own.length) return null
    return (
      <section key={t.id} className="[&:not(:has([data-setting]))]:hidden">
        <h3 className="pb-1 pt-4 text-caption font-semibold text-muted">{t.name}</h3>
        <div>
          <Rows rows={own} />
        </div>
      </section>
    )
  })
}
