import { useMemo, useState } from 'react'
import { ArrowCounterClockwise, CaretRight, Trash, X } from '@phosphor-icons/react'
import { activeTheme, allThemes, clampStrength, DEFAULT_CHAT_THEME, NO_THEME, STRENGTH_RANGE } from '@shared/chat-themes'
import { warned } from '@shared/failures'
import { timeAgo } from '@/lib/format'
import { DENSITIES, useHarness } from '@/lib/harness'
import { useSyncEffect } from '@/lib/hooks'
import { openSettingsView } from '@/lib/settings-place'
import { useApp } from '@/lib/store'
import { useThreads } from '@/lib/threads'
import { ModelPicker } from '@/components/ModelPicker'
import { Button, IconButton, Input, Segmented, Select, Switch, confirmAction } from '@/components/ui'
import { Line, NumberInput, Row, useSettings, WIDE } from './parts'

const DENSITY_NAMES = { compact: 'Compact', normal: 'Normal', verbose: 'Everything' } as const

export function AiTitlesRow() {
  const [s, update] = useSettings()
  return (
    <Row id="aiTitles">
      <Switch checked={s.aiTitles} onChange={(aiTitles) => update({ aiTitles })} />
    </Row>
  )
}

export function TitleModelRow() {
  const [s, update] = useSettings()
  return (
    <Row id="titleModel">
      <ModelPicker className={WIDE} value={s.titleModel} onChange={(titleModel) => update({ titleModel })} allowNone noneLabel="Same as the chat" />
    </Row>
  )
}

export function AutoCompactRow() {
  const [s, update] = useSettings()
  return (
    <Row id="autoCompact">
      <Switch checked={s.autoCompact} onChange={(autoCompact) => update({ autoCompact })} />
    </Row>
  )
}

export function DensityRow() {
  const density = useHarness((s) => s.density)
  const setDensity = useHarness((s) => s.setDensity)
  const save = (next: (typeof DENSITIES)[number]) => {
    setDensity(next)
    useApp.getState().markSettingsSaved()
  }
  return (
    <Row id="density" onReset={density !== 'normal' ? () => save('normal') : undefined}>
      <Segmented label="Detail shown for each step" value={density} onChange={save} items={DENSITIES.map((value) => ({ value, label: DENSITY_NAMES[value] }))} />
    </Row>
  )
}

export function ChatThemeRow() {
  const [s, update] = useSettings()
  const active = s.chatTheme === NO_THEME ? NO_THEME : (activeTheme(s.chatTheme, s.chatThemes)?.id ?? NO_THEME)
  return (
    <Row id="chatTheme">
      <Select className={WIDE} aria-label="Chat background" value={active} onChange={(e) => update({ chatTheme: e.target.value })}>
        <option value={NO_THEME}>None</option>
        {allThemes(s.chatThemes).map((t) => (
          <option key={t.id} value={t.id}>
            {t.name}
          </option>
        ))}
      </Select>
    </Row>
  )
}

export function ChatThemeStrengthRow() {
  const [s, update] = useSettings()
  const saved = clampStrength(s.chatThemeStrength)
  const [strength, setStrength] = useState(saved)
  useSyncEffect(() => setStrength(saved), [saved])
  const commit = () => strength !== saved && update({ chatThemeStrength: strength })
  return (
    <Row id="chatThemeStrength">
      <input
        type="range"
        aria-label="Chat background strength"
        min={STRENGTH_RANGE[0] * 100}
        max={STRENGTH_RANGE[1] * 100}
        step={5}
        value={Math.round(strength * 100)}
        onChange={(e) => setStrength(Number(e.target.value) / 100)}
        onPointerUp={commit}
        onKeyUp={commit}
        onBlur={commit}
        className="w-44 accent-crimson"
      />
      <span className="w-10 text-right text-caption tabular-nums text-muted">{Math.round(strength * 100)}%</span>
    </Row>
  )
}

export function OwnThemesRow() {
  const [s, update] = useSettings()
  const remove = async (id: string, name: string) => {
    if (!(await confirmAction(`Delete the “${name}” background?`, { title: 'Delete background?', danger: true, confirmLabel: 'Delete' }))) return
    update({ chatThemes: s.chatThemes.filter((x) => x.id !== id), ...(s.chatTheme === id ? { chatTheme: DEFAULT_CHAT_THEME } : {}) })
  }
  return (
    <Row id="ownThemes">
      {s.chatThemes.map((t) => (
        <span key={t.id} className="flex h-8 items-center gap-1.5 rounded-md border border-line bg-elev pl-2 pr-1 text-caption">
          <span className="flex overflow-hidden rounded-full" aria-hidden="true">
            {t.colors.map((c) => (
              <span key={c} className="h-3 w-2" style={{ background: c }} />
            ))}
          </span>
          {t.name}
          <button type="button" aria-label={`Delete ${t.name}`} title="Delete" onClick={() => void remove(t.id, t.name)} className="flex h-7 w-7 items-center justify-center rounded text-dim hover:bg-danger-soft hover:text-danger-hi">
            <X size={12} />
          </button>
        </span>
      ))}
    </Row>
  )
}

export function MainFolderRow() {
  const [s] = useSettings()
  return (
    <Row id="mainFolder" hint={s.defaultWorkspace ? <span className="break-all">{s.defaultWorkspace}</span> : undefined}>
      <Button size="sm" onClick={() => useApp.getState().openOnboarding('folder')}>
        {s.defaultWorkspace ? 'Change' : 'Choose'}
      </Button>
    </Row>
  )
}

export function ChunkSizeRow() {
  const [s, update] = useSettings()
  return (
    <Row id="chunkSize">
      <NumberInput value={s.chunkSize} min={300} max={8000} unit="characters" showRange onCommit={(chunkSize) => update({ chunkSize })} />
    </Row>
  )
}

export function ChunkOverlapRow() {
  const [s, update] = useSettings()
  return (
    <Row id="chunkOverlap">
      <NumberInput value={s.chunkOverlap} min={0} max={2000} unit="characters" showRange onCommit={(chunkOverlap) => update({ chunkOverlap })} />
    </Row>
  )
}

function useArchived() {
  const sessions = useThreads((s) => s.sessions)
  const loaded = useThreads((s) => s.loaded)
  const load = useThreads((s) => s.load)
  const loadProjects = useThreads((s) => s.loadProjects)
  useSyncEffect(() => {
    if (loaded) return
    void load().catch(warned('loading archived chats'))
    void loadProjects().catch(warned('loading projects'))
  }, [loaded, load, loadProjects])
  return useMemo(() => sessions.filter((s) => !!s.archivedAt).sort((a, b) => (b.archivedAt ?? 0) - (a.archivedAt ?? 0)), [sessions])
}

export function ArchivedRow() {
  const archived = useArchived()
  return (
    <Row id="archived">
      <span className="text-ui tabular-nums text-muted">{archived.length || 'None'}</span>
      {archived.length > 0 && (
        <Button size="sm" trailingIcon={<CaretRight size={13} aria-hidden="true" />} onClick={() => openSettingsView('archived')}>
          See them
        </Button>
      )}
    </Row>
  )
}

export function ArchivedView() {
  const archived = useArchived()
  const projects = useThreads((s) => s.projects)
  const [query, setQuery] = useState('')
  const q = query.trim().toLowerCase()
  const shown = archived.filter((s) => !q || s.title.toLowerCase().includes(q) || !!s.preview?.toLowerCase().includes(q))
  const remove = async (id: string, title: string) => {
    if (!(await confirmAction(`“${title}” and its messages are deleted. This can’t be undone.`, { title: 'Delete archived chat?', confirmLabel: 'Delete chat', danger: true }))) return
    await useThreads.getState().destroy(id)
  }
  return (
    <>
      {archived.length > 5 && <Input type="search" className="mb-2" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a chat" aria-label="Find an archived chat" />}
      {!shown.length && <p className="py-8 text-ui text-muted">{archived.length ? 'No archived chat matches that.' : 'No archived chats.'}</p>}
      {shown.map((s) => (
        <Line
          key={s.id}
          name={
            <button type="button" onClick={() => useThreads.getState().setActiveId(s.id, { openPage: true, mobileOpen: true })} className="min-w-0 truncate rounded text-left outline-none hover:underline focus-visible:ring-2 focus-visible:ring-crimson-line">
              {s.title}
            </button>
          }
          hint={[projects.find((p) => p.id === s.projectId)?.name, s.archivedAt ? timeAgo(s.archivedAt) : null].filter(Boolean).join(', ')}
        >
          <Button size="sm" icon={<ArrowCounterClockwise size={13} />} onClick={() => void useThreads.getState().archive(s.id, false)}>
            Bring back
          </Button>
          <IconButton aria-label={`Delete ${s.title}`} title="Delete" className="hover:bg-danger-soft hover:text-danger-hi" onClick={() => void remove(s.id, s.title)}>
            <Trash size={15} />
          </IconButton>
        </Line>
      ))}
    </>
  )
}
