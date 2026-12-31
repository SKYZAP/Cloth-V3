import { useEffect, useMemo, useState, type ReactNode } from 'react'
import clsx from 'clsx'
import { ArrowClockwise, ArrowSquareOut, CaretDown, Code, Copy, DotsThree, ImageSquare, LinkSimple, PencilSimple, Swatches as SwatchesIcon } from '@phosphor-icons/react'
import type { Swatch, SwatchLink } from '@shared/swatches'
import { api, useEvent } from '@/lib/api'
import { useCachedState } from '@/lib/cache'
import { attempt, useApp } from '@/lib/store'
import { isMobile } from '@/lib/platform'
import { openSwatch, pickPanelSwatch, useSwatchNav } from '@/lib/swatchNav'
import { Button, IconButton } from '@/components/ui'
import { MockupCanvas } from '@/components/MockupCanvas'
import { SwatchBody, useSwatchView, type SwatchView as View } from '@/components/SwatchViewer'
import { ComposerPopover } from './StatusLine'

const KIND: Record<Swatch['format'], string> = {
  html: 'Page',
  react: 'App',
  mermaid: 'Diagram',
  '3d': '3D model',
  markdown: 'Document',
  svg: 'Image',
  mockup: 'Mockup'
}

export function SwatchesPanel({ sessionId, visible }: { sessionId: string; visible: boolean }) {
  const [all, setAll] = useCachedState<Swatch[] | null>('swatches:items', null)
  const [network, setNetwork] = useCachedState<boolean>('swatches:network', false)
  const picked = useSwatchNav((s) => s.panel)
  const load = () => void api.swatches.list().then(setAll, () => setAll([]))
  useEffect(() => {
    load()
    void api.swatches.status().then((s) => setNetwork(s.running && s.network), () => undefined)
  }, [])
  useEvent('swatches', (e) => {
    if (e.type === 'status') setNetwork(e.status.running && e.status.network)
    else load()
  })

  const mine = useMemo(() => (all ?? []).filter((s) => s.sessionId === sessionId), [all, sessionId])
  const shown = (all ?? []).find((s) => s.id === picked) ?? mine[0] ?? null

  useEffect(() => {
    useSwatchNav.setState({ panelVisible: visible && !!shown, ...(shown && shown.id !== picked ? { panel: shown.id } : {}) })
  }, [visible, shown?.id])
  useEffect(() => () => useSwatchNav.setState({ panelVisible: false }), [])

  if (!all) return <div className="p-4 text-caption text-dim">Loading…</div>
  if (!shown)
    return (
      <div className="grid h-full place-items-center p-6 text-center">
        <div className="max-w-[260px] space-y-2">
          <SwatchesIcon size={26} className="mx-auto text-dim" aria-hidden="true" />
          <p className="text-ui font-medium text-fg">No swatches in this chat yet</p>
          <p className="text-caption text-dim">Ask for a page, a report or a diagram as a swatch. It opens here, and by link on your other devices.</p>
        </div>
      </div>
    )
  return <SwatchView key={shown.id} swatch={shown} others={mine} network={network} sessionId={sessionId} />
}

function SwatchView({ swatch, others, network, sessionId }: { swatch: Swatch; others: Swatch[]; network: boolean; sessionId: string }) {
  const [links, setLinks] = useState<SwatchLink[]>([])
  const [reload, setReload] = useState(0)
  useEffect(() => {
    void api.swatches.links(swatch.id).then(setLinks, () => setLinks([]))
  }, [swatch.id, swatch.version, network])
  const local = links.find((l) => l.kind === 'local')
  const shared = links.find((l) => l.kind !== 'local')
  const preview = isMobile ? shared : local
  const view = useSwatchView({ swatch, preview, reload, sessionId })
  const mockup = swatch.format === 'mockup'
  const old = view.activeVersion !== swatch.version

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="relative z-10 flex h-[52px] shrink-0 items-center gap-1.5 border-b border-line bg-panel px-2">
        <div className="flex min-w-0 flex-1">
          <Switcher swatch={swatch} others={others} view={view} />
        </div>
        {view.mode === 'preview' ? (
          <Button variant="primary" className="shrink-0 mobile:h-10" icon={<ArrowSquareOut size={15} />} disabled={!view.url} onClick={() => view.url && void attempt(() => api.app.openExternal(view.url!))}>
            Open in browser
          </Button>
        ) : view.editing ? (
          <>
            <Button variant="ghost" className="shrink-0 mobile:h-10" onClick={view.cancelEdit}>
              Cancel
            </Button>
            <Button variant="primary" className="shrink-0 mobile:h-10" loading={view.saving} disabled={view.draft === view.code || !view.draft.trim()} onClick={() => void view.saveEdit()}>
              Save v{swatch.version + 1}
            </Button>
          </>
        ) : (
          <Button variant="outline" className="shrink-0 mobile:h-10" onClick={() => view.setMode('preview')}>
            Back to preview
          </Button>
        )}
        <MoreMenu swatch={swatch} view={view} local={local} shared={shared} onReload={() => setReload((n) => n + 1)} />
      </div>
      {old && (
        <div role="status" className="flex shrink-0 items-center gap-3 bg-elev-2 py-2 pl-4 pr-2 text-ui text-fg">
          <span className="min-w-0 flex-1">
            You are looking at version {view.activeVersion}. Version {swatch.version} is the latest.
          </span>
          <Button size="sm" variant="outline" className="shrink-0" onClick={() => view.showVersion(null)}>
            Show latest
          </Button>
        </div>
      )}
      <div className="flex min-h-0 flex-1 flex-col bg-bg">
        {mockup && preview ? <MockupCanvas key={reload} swatch={swatch} base={preview.url} compact pinned={view.version} /> : <SwatchBody swatch={swatch} view={view} isMobile={isMobile} />}
      </div>
    </div>
  )
}

function Switcher({ swatch, others, view }: { swatch: Swatch; others: Swatch[]; view: View }) {
  const label = (
    <>
      <span className="min-w-0 truncate text-[14px] font-semibold text-fg">{swatch.title}</span>
      {view.versions.length > 1 && <span className="shrink-0 text-caption text-muted">v{view.activeVersion}</span>}
    </>
  )
  const elsewhere = others.some((s) => s.id !== swatch.id)
  if (!elsewhere && view.versions.length < 2)
    return (
      <div className="flex min-w-0 items-center px-2" title={swatch.title}>
        {label}
      </div>
    )
  return (
    <ComposerPopover
      side="bottom"
      width={320}
      sheetTitle="Swatches in this chat"
      className="min-w-0"
      trigger={(open, toggle) => (
        <button
          type="button"
          onClick={toggle}
          aria-haspopup="dialog"
          aria-expanded={open}
          title={swatch.title}
          className={clsx('flex h-9 max-w-full items-center gap-2 rounded-lg px-2 text-left transition-colors hover:bg-tint/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-line mobile:h-10', open && 'bg-tint/[0.06]')}
        >
          {label}
          <CaretDown size={12} className="shrink-0 text-muted" aria-hidden="true" />
        </button>
      )}
    >
      {(close) => (
        <>
          {elsewhere && (
            <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
              {!isMobile && <div className="px-2.5 pb-1 pt-1.5 text-caption text-muted">Swatches in this chat</div>}
              {others.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  aria-current={s.id === swatch.id || undefined}
                  onClick={() => {
                    close()
                    pickPanelSwatch(s.id)
                  }}
                  className={clsx('flex h-10 w-full items-center gap-2.5 rounded-md px-2.5 text-left text-ui text-fg transition-colors', s.id === swatch.id ? 'bg-elev-2' : 'hover:bg-elev-2')}
                >
                  <span className="min-w-0 flex-1 truncate">{s.title}</span>
                  <span className="shrink-0 text-caption text-muted">{KIND[s.format]}</span>
                </button>
              ))}
            </div>
          )}
          {view.versions.length > 1 && (
            <div className={clsx('flex shrink-0 items-start gap-2 px-4 py-1.5', elsewhere && 'border-t border-line')}>
              <span className="flex-1 py-1.5 text-caption text-muted">Version</span>
              <div role="group" aria-label="Version" className="flex max-h-28 max-w-[220px] flex-wrap justify-end gap-1 overflow-y-auto">
                {view.versions.map((v) => (
                  <button
                    key={v}
                    type="button"
                    aria-label={`Version ${v}`}
                    aria-pressed={v === view.activeVersion}
                    onClick={() => {
                      close()
                      view.showVersion(v === swatch.version ? null : v)
                    }}
                    className={clsx('h-8 min-w-8 rounded-md px-1.5 text-ui tabular-nums text-fg transition-colors mobile:h-10 mobile:min-w-10', v === view.activeVersion ? 'bg-hover' : 'hover:bg-elev-2')}
                  >
                    {v}
                  </button>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </ComposerPopover>
  )
}

function MoreMenu({ swatch, view, local, shared, onReload }: { swatch: Swatch; view: View; local?: SwatchLink; shared?: SwatchLink; onReload(): void }) {
  const link = shared ?? local
  const copyLink = async () => {
    if (!link) return
    await navigator.clipboard.writeText(link.url)
    useApp.getState().toast(shared ? 'Link copied. It opens on devices on your network.' : 'Link copied. It opens on this computer.', 'ok')
  }
  return (
    <ComposerPopover
      side="bottom"
      align="right"
      width={248}
      sheetTitle="More actions"
      role="menu"
      trigger={(open, toggle) => (
        <IconButton title="More actions" aria-label="More actions" aria-haspopup="menu" aria-expanded={open} active={open} onClick={toggle} className="h-8 w-8 text-fg">
          <DotsThree size={20} weight="bold" />
        </IconButton>
      )}
    >
      {(close) => {
        const item = (label: string, icon: ReactNode, run: () => unknown, disabled = false) => (
          <button
            type="button"
            role="menuitem"
            disabled={disabled}
            onClick={() => {
              close()
              void run()
            }}
            className="flex h-[34px] w-full items-center gap-2.5 rounded-md px-2.5 text-left text-ui text-fg transition-colors hover:bg-elev-2 disabled:opacity-45 mobile:h-11"
          >
            {icon}
            {label}
          </button>
        )
        return (
          <div className="overflow-y-auto p-1.5">
            {item('Copy link', <LinkSimple size={16} />, copyLink, !link)}
            {item('Show on the Swatches page', <SwatchesIcon size={16} />, () => openSwatch(swatch.id))}
            <div className="mx-1 my-1.5 border-t border-line" />
            {view.canEdit && (
              <>
                {view.mode === 'preview' && item('View code', <Code size={16} />, () => view.setMode('code'))}
                {!view.editing && item('Edit code', <PencilSimple size={16} />, view.startEdit)}
                {item('Copy code', <Copy size={16} />, view.copySource)}
                {!isMobile && item('Save as PNG', <ImageSquare size={16} />, view.exportPng, view.exportingPng || !view.url)}
              </>
            )}
            {view.mode === 'preview' && item('Reload', <ArrowClockwise size={16} />, onReload)}
            {link && (
              <p className="mt-1.5 border-t border-line px-2.5 pb-1 pt-2 text-caption text-muted">{shared ? 'Links also open on devices on your network.' : 'Links open on this computer only.'}</p>
            )}
          </div>
        )
      }}
    </ComposerPopover>
  )
}
