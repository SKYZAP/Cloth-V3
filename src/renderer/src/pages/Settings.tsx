import { useRef, useState, type ComponentType } from 'react'
import clsx from 'clsx'
import { CaretLeft, ChatCircle, CheckCircle, Code, Cpu, DeviceMobile, GearSix, Globe, HardDrive, MagnifyingGlass, PencilSimple, PlugsConnected, Robot, ShieldCheck, Wrench, X, type Icon } from '@phosphor-icons/react'
import { plural } from '@shared/text'
import type { Settings } from '@shared/types'
import { api, useAsync } from '@/lib/api'
import { useBackHandler } from '@/lib/back'
import { useSyncEffect, useWindowKey } from '@/lib/hooks'
import { isMobile } from '@/lib/platform'
import { resetSettings, trackedSetting, type TrackedSetting } from '@/lib/settings-changes'
import { canLeaveSettingsView, closeSettingsView, showSettingsTab, useSettingsPlace } from '@/lib/settings-place'
import { matchingRows, rowsHere, SETTINGS_TAB_GROUPS, SETTINGS_TABS, SETTINGS_VIEWS, tabName, type SettingsRow, type SettingsRowId, type SettingsTab, type SettingsView } from '@/lib/settings-rows'
import { useApp } from '@/lib/store'
import { Button, IconButton, Input, Kbd, Modal, confirmAction } from '@/components/ui'
import { BackupRow, MoveRow, MoveView, RestoreRow, RestoreView, UndoRestoreRow } from './settings/Backup'
import * as Chats from './settings/Chats'
import * as CodeRows from './settings/Code'
import { CopySettingsRow, EditorsRow } from './settings/Editors'
import * as Data from './settings/Data'
import * as General from './settings/General'
import * as Helpers from './settings/Helpers'
import * as McpSettings from './settings/Mcp'
import * as Models from './settings/Models'
import * as Phone from './settings/Phone'
import { AskBeforeSendingRow, SentRow, SentView } from './settings/Privacy'
import * as Programs from './settings/Programs'
import * as Web from './settings/Web'
import { GroupName } from './settings/parts'

const ICONS: Record<SettingsTab, Icon> = { general: GearSix, chats: ChatCircle, models: Cpu, helpers: Robot, privacy: ShieldCheck, phone: DeviceMobile, code: Code, web: Globe, mcp: PlugsConnected, programs: Wrench, data: HardDrive }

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
  editors: EditorsRow,
  editorSettings: CopySettingsRow,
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
  mcpServers: McpSettings.McpServersRow,
  mcpEnabled: McpSettings.McpShareRow,
  mcpPort: McpSettings.McpPortRow,
  mcpApps: McpSettings.McpAppsRow,
  mcpExposed: McpSettings.McpExposedRow,
  mcpCustomTools: McpSettings.McpCustomToolsRow,
  mcpActivity: McpSettings.McpActivityRow,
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
  mcpServer: McpSettings.McpServerView,
  mcpAdd: McpSettings.McpAddView,
  mcpJson: McpSettings.McpJsonView,
  mcpConnect: McpSettings.McpConnectView,
  mcpApp: McpSettings.McpAppView,
  mcpExposed: McpSettings.McpExposedView,
  mcpActivity: McpSettings.McpActivityView,
  mcpWaiting: McpSettings.McpWaitingView,
  mcpToolNew: McpSettings.McpToolNewView,
  mcpToolMaker: McpSettings.McpToolMakerView,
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
    void canLeaveSettingsView().then((ok) => {
      if (!ok) return
      useApp.getState().closeSettings()
      closeSettingsView()
    })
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
  const search = useRef<HTMLInputElement>(null)
  const nav = useRef<HTMLElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const saved = useSaved()
  const attention = { mcp: McpSettings.useMcpNeedsAttention(), programs: Programs.useProgramsNeedAttention() } as Partial<Record<SettingsTab, boolean>>
  const dynamicTitle = McpSettings.useMcpViewTitle(view)
  const { data: info } = useAsync(() => api.app.info(), [], 'app:info')
  const { data: backupStatus } = useAsync(() => (isMobile ? Promise.resolve(undefined) : api.backup.status()), [], 'backup:status')
  const { data: webStatus } = useAsync(() => api.web.status(), [settings.webEngine, settings.searxngUrl, settings.obscuraPath, settings.webCaCertPath])
  const available: Partial<Record<SettingsRowId, boolean>> = {
    openAtLogin: info ? info.canOpenAtLogin : undefined,
    undoRestore: backupStatus ? !!backupStatus.previous : undefined,
    searxngRun: webStatus ? !!webStatus.searxng.bundled : undefined
  }

  const rows = rowsHere(settings, isMobile, available)
  const tabs = SETTINGS_TABS.filter((t) => rows.some((r) => r.tab === t.id))
  const tab = tabs.some((t) => t.id === lastTab) ? lastTab : 'general'
  const changedRows = rows.filter((r) => r.track && trackedSetting(r.track)?.changed(settings))
  const only = onlyChanged && changedRows.length > 0
  const q = query.trim()
  const found = q ? matchingRows(rows, q) : only ? changedRows : null
  const View = !found && view ? VIEWS[view] : null
  const shortcut = /Mac|iPhone|iPad/i.test(navigator.platform) ? '⌘F' : 'Ctrl F'

  const clear = () => {
    setQuery('')
    setOnlyChanged(false)
  }
  const back = () => {
    void canLeaveSettingsView().then((ok) => {
      if (ok) closeSettingsView()
    })
  }
  const go = (t: SettingsTab) => {
    void canLeaveSettingsView().then((ok) => {
      if (!ok) return
      clear()
      showSettingsTab(t)
    })
  }
  const resetAll = async () => {
    const tracked = changedRows.map((r) => trackedSetting(r.track!)).filter((t): t is TrackedSetting => !!t)
    if (!tracked.length) return
    if (!(await confirmAction(`This puts ${plural(tracked.length, 'setting')} back to the default.`, { title: 'Reset changed settings?', confirmLabel: 'Reset all', danger: true }))) return
    await useApp.getState().updateSettings(resetSettings(settings, tracked))
    setOnlyChanged(false)
  }
  useBackHandler(isMobile && !!View, back)
  useSyncEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 0
  }, [tab, view, only, q])
  useSyncEffect(() => {
    const active = nav.current?.querySelector<HTMLElement>('[aria-current="page"]')
    active?.scrollIntoView({ inline: 'nearest', block: 'nearest' })
  }, [tab])
  useSyncEffect(() => {
    if (!row) return
    clear()
    const frame = requestAnimationFrame(() => scroller.current?.querySelector(`[data-setting="${row}"]`)?.scrollIntoView({ block: 'center' }))
    return () => cancelAnimationFrame(frame)
  }, [asked])
  useWindowKey((e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'f' || document.querySelector('[role=alertdialog]')) return
    e.preventDefault()
    search.current?.focus()
    search.current?.select()
  })
  useWindowKey(
    (e) => {
      if (e.key !== 'Escape' || document.querySelector('[role=alertdialog]')) return
      if (q || (document.activeElement === search.current && query)) {
        e.preventDefault()
        e.stopPropagation()
        setQuery('')
        return
      }
      if (View) {
        e.preventDefault()
        e.stopPropagation()
        back()
        return
      }
      if (only) {
        e.preventDefault()
        e.stopPropagation()
        setOnlyChanged(false)
      }
    },
    [query, q, View, only],
    true
  )

  const heading = q ? 'Results' : only ? 'Changed settings' : view ? (dynamicTitle ?? SETTINGS_VIEWS[view].name) : tabName(tab)
  return (
    <div className="@container h-full">
      <div className="flex h-full flex-col @min-[700px]:flex-row">
        <div className="flex shrink-0 flex-col border-b border-line bg-bg p-3 @min-[700px]:min-h-0 @min-[700px]:w-[232px] @min-[700px]:border-b-0 @min-[700px]:border-r @min-[700px]:px-2.5 @min-[700px]:pt-4">
          <h1 className="px-2.5 pb-3 text-section font-semibold tracking-tight">Settings</h1>
          <div className="relative">
            <MagnifyingGlass size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-dim" aria-hidden="true" />
            <Input
              ref={search}
              className={clsx('pl-8', query || isMobile ? 'pr-8' : 'pr-12')}
              placeholder="Find a setting"
              aria-label="Find a setting"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {query ? (
              <IconButton aria-label="Clear search" title="Clear" className="absolute right-0.5 top-1/2 -translate-y-1/2" onClick={() => setQuery('')}>
                <X size={13} />
              </IconButton>
            ) : (
              !isMobile && <Kbd className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2">{shortcut}</Kbd>
            )}
          </div>
          <nav ref={nav} aria-label="Settings" className="settings-nav-fade mt-2.5 flex gap-0.5 overflow-x-auto pr-4 @min-[700px]:min-h-0 @min-[700px]:flex-1 @min-[700px]:flex-col @min-[700px]:gap-3 @min-[700px]:overflow-y-auto @min-[700px]:pr-0">
            {SETTINGS_TAB_GROUPS.map((g) => {
              const items = g.tabs.map((id) => tabs.find((t) => t.id === id)).filter((t): t is (typeof tabs)[number] => !!t)
              if (!items.length) return null
              return (
                <div key={g.name} className="flex shrink-0 gap-0.5 @min-[700px]:flex-col">
                  <span className="hidden px-2.5 pb-0.5 text-micro font-semibold uppercase tracking-wider text-dim @min-[700px]:block">{g.name}</span>
                  {items.map((t) => (
                    <TabButton key={t.id} icon={ICONS[t.id]} name={t.name} on={!found && t.id === tab} warn={!isMobile && !!attention[t.id]} onClick={() => go(t.id)} />
                  ))}
                </div>
              )
            })}
          </nav>
        </div>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <header className="flex min-h-14 shrink-0 flex-wrap items-center gap-2 border-b border-line px-4 @min-[700px]:pl-7 @min-[700px]:pr-3">
            {View && (
              <IconButton aria-label="Back" title="Back (Esc)" className="-ml-2 h-8 w-8" onClick={back}>
                <CaretLeft size={16} weight="bold" />
              </IconButton>
            )}
            <div className="flex min-w-0 flex-1 items-center gap-1.5">
              {View && view && (
                <>
                  <button type="button" onClick={back} className="hidden shrink-0 rounded text-ui font-medium text-muted outline-none hover:text-fg hover:underline focus-visible:ring-2 focus-visible:ring-crimson-line @min-[520px]:inline">
                    {tabName(SETTINGS_VIEWS[view].tab)}
                  </button>
                  <span aria-hidden="true" className="hidden text-ui text-dim @min-[520px]:inline">
                    /
                  </span>
                </>
              )}
              <h2 className="min-w-0 truncate text-section font-semibold tracking-tight">{heading}</h2>
            </div>
            <span role="status" className="flex min-w-[60px] items-center justify-end gap-1.5 text-ui font-medium text-ok">
              {saved && (
                <>
                  <CheckCircle size={16} weight="fill" aria-hidden="true" /> Saved
                </>
              )}
            </span>
            {changedRows.length > 0 && (
              <Button size="sm" aria-pressed={only} className={clsx(only && 'border-crimson-line bg-crimson-soft text-fg hover:bg-crimson-soft')} icon={<PencilSimple size={13} />} onClick={() => (setQuery(''), setOnlyChanged(!only))}>
                {changedRows.length} changed
              </Button>
            )}
            {onClose && (
              <IconButton aria-label="Close settings" title="Close (Esc)" className="h-8 w-8" onClick={onClose}>
                <X size={16} />
              </IconButton>
            )}
          </header>
          <div ref={scroller} className="@container min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-5 pb-6 @min-[700px]:px-7">
            {View ? <View /> : found ? <Found rows={found} /> : <TabRows key={tab} rows={rows.filter((r) => r.tab === tab)} />}
            {only && !q && (
              <Button variant="danger" className="mt-4" onClick={() => void resetAll()}>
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

function TabRows({ rows }: { rows: SettingsRow[] }) {
  if (!rows.some((r) => r.section)) {
    return (
      <div className="rounded-xl border border-line bg-card px-4">
        <Rows rows={rows} />
      </div>
    )
  }
  const sections: { name: string | undefined; rows: SettingsRow[] }[] = []
  for (const r of rows) {
    const prev = sections.at(-1)
    if (prev && prev.name === r.section) prev.rows.push(r)
    else sections.push({ name: r.section, rows: [r] })
  }
  return (
    <div className="space-y-6">
      {sections.map((sec) => (
        <section key={sec.name ?? 'default'} className="[&:not(:has([data-setting]))]:hidden">
          {sec.name && <GroupName>{sec.name}</GroupName>}
          <div className="rounded-xl border border-line bg-card px-4">
            <Rows rows={sec.rows} />
          </div>
        </section>
      ))}
    </div>
  )
}

function Found({ rows }: { rows: SettingsRow[] }) {
  if (!rows.length) return <p className="py-10 text-ui text-muted">No setting matches that. Try “theme”, “backup” or “port”.</p>
  return (
    <div className="space-y-6">
      {SETTINGS_TABS.map((t) => {
        const own = rows.filter((r) => r.tab === t.id)
        if (!own.length) return null
        return (
          <section key={t.id} className="[&:not(:has([data-setting]))]:hidden">
            <GroupName>{t.name}</GroupName>
            <div className="rounded-xl border border-line bg-card px-4">
              <Rows rows={own} />
            </div>
          </section>
        )
      })}
    </div>
  )
}
