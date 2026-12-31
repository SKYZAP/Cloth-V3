import { useEffect, useRef, useState } from 'react'
import clsx from 'clsx'
import { AnimatePresence, motion } from 'motion/react'
import { Check, Code, Copy, Eye, FloppyDisk, ImageSquare, PencilSimple, Sparkle, WarningCircle, WifiSlash, X } from '@phosphor-icons/react'
import type { Swatch, SwatchLink } from '@shared/swatches'
import { api } from '@/lib/api'
import { attempt, useApp } from '@/lib/store'
import { Button, IconButton } from './ui'
import { Editor } from './Editor'

interface RuntimeError {
  message: string
  stack?: string
}

const PILL_SPRING = { type: 'spring' as const, stiffness: 540, damping: 38, mass: 0.7 }

function editorLang(format: Swatch['format']): 'tsx' | 'markdown' | 'json' | 'text' {
  if (format === 'react') return 'tsx'
  if (format === 'markdown') return 'markdown'
  if (format === 'mockup') return 'json'
  return 'text'
}

export type SwatchView = ReturnType<typeof useSwatchView>

export function useSwatchView({
  swatch,
  preview,
  reload = 0,
  sessionId,
  navigateToChat,
  onVersionChange
}: {
  swatch: Swatch
  preview: SwatchLink | undefined
  reload?: number
  sessionId?: string | null
  navigateToChat?: boolean
  onVersionChange?(v: number | null): void
}) {
  const [mode, setMode] = useState<'preview' | 'code'>('preview')
  const [versions, setVersions] = useState<number[]>([swatch.version])
  const [version, setVersion] = useState<number | null>(null)
  const [code, setCode] = useState<string | null>(null)
  const [codeError, setCodeError] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [saving, setSaving] = useState(false)
  const [exportingPng, setExportingPng] = useState(false)
  const [copied, setCopied] = useState(false)
  const [runtimeErr, setRuntimeErr] = useState<RuntimeError | null>(null)
  const [fixing, setFixing] = useState(false)
  const editOnLoad = useRef(false)

  useEffect(() => {
    setVersion(null)
    onVersionChange?.(null)
    setMode('preview')
    setEditing(false)
    setRuntimeErr(null)
  }, [swatch.id])

  useEffect(() => {
    let live = true
    void api.swatches
      .versions(swatch.id)
      .then((vs) => live && setVersions(vs.length ? vs : [swatch.version]))
      .catch(() => live && setVersions([swatch.version]))
    return () => {
      live = false
    }
  }, [swatch.id, swatch.version])

  useEffect(() => {
    setRuntimeErr(null)
  }, [swatch.id, swatch.version, version, reload])

  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      const d = ev.data as { type?: unknown; swatchId?: unknown; message?: unknown; stack?: unknown } | null
      if (!d || d.type !== 'cloth:swatch-error' || d.swatchId !== swatch.id) return
      const msg = typeof d.message === 'string' && d.message.trim() ? d.message.trim() : 'Runtime error in swatch'
      const stack = typeof d.stack === 'string' && d.stack.trim() ? d.stack.trim() : undefined
      setRuntimeErr({ message: msg, stack })
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [swatch.id])

  useEffect(() => {
    if (mode !== 'code') return
    let live = true
    setCode(null)
    setCodeError(null)
    setEditing(false)
    void api.swatches
      .content(swatch.id, version ?? undefined)
      .then((text) => {
        if (!live) return
        setCode(text)
        setDraft(text)
        setEditing(editOnLoad.current)
        editOnLoad.current = false
      })
      .catch((err: unknown) => live && setCodeError(err instanceof Error ? err.message : String(err)))
    return () => {
      live = false
    }
  }, [mode, swatch.id, swatch.version, version])

  const activeVersion = version ?? swatch.version
  const iframeUrl = preview ? (version ? `${preview.url}${preview.url.includes('?') ? '&' : '?'}v=${version}` : preview.url) : null
  const targetSession = sessionId ?? swatch.sessionId
  const canEdit = swatch.format !== 'mockup'

  const copySource = async () => {
    const text = (editing ? draft : code) ?? (await attempt(() => api.swatches.content(swatch.id, version ?? undefined)))
    if (typeof text !== 'string') return
    await navigator.clipboard.writeText(text)
    setCopied(true)
    useApp.getState().toast('Source copied', 'ok')
    setTimeout(() => setCopied(false), 1400)
  }

  const saveEdit = async () => {
    if (saving || !draft.trim()) return
    setSaving(true)
    const updated = await attempt(() => api.swatches.updateContent(swatch.id, draft))
    setSaving(false)
    if (updated) {
      setCode(draft)
      setEditing(false)
      setVersion(null)
      onVersionChange?.(null)
      setMode('preview')
      useApp.getState().toast(`Saved as v${updated.version}`, 'ok')
    }
  }

  const exportPng = async () => {
    if (exportingPng) return
    setExportingPng(true)
    const ok = await attempt(() => api.swatches.exportPng(swatch.id, version ?? undefined))
    setExportingPng(false)
    if (ok) useApp.getState().toast('PNG exported', 'ok')
  }

  const fixInChat = async () => {
    if (!targetSession || !runtimeErr || fixing) return
    setFixing(true)
    const prompt = [
      `Fix this runtime error in swatch "${swatch.title}" (id: ${swatch.id}, format: ${swatch.format}, version ${activeVersion}):`,
      '```',
      runtimeErr.message,
      ...(runtimeErr.stack ? ['', runtimeErr.stack.slice(0, 800)] : []),
      '```',
      `Update it using publish_swatch with id "${swatch.id}" (prefer patches for surgical fixes).`
    ].join('\n')
    const ok = await attempt(() => api.chat.send(targetSession, prompt))
    setFixing(false)
    if (ok !== undefined) {
      setRuntimeErr(null)
      if (navigateToChat) useApp.getState().setPage('chat')
    }
  }

  const startEdit = () => {
    if (mode === 'code' && code !== null) {
      setDraft(code)
      return setEditing(true)
    }
    editOnLoad.current = true
    setMode('code')
  }

  const cancelEdit = () => {
    setDraft(code ?? '')
    setEditing(false)
  }

  const showVersion = (next: number | null) => {
    setVersion(next)
    onVersionChange?.(next)
  }

  return {
    mode,
    setMode,
    versions,
    version,
    activeVersion,
    showVersion,
    url: iframeUrl,
    code,
    codeError,
    canEdit,
    editing,
    draft,
    setDraft,
    startEdit,
    cancelEdit,
    saveEdit,
    saving,
    copySource,
    copied,
    exportPng,
    exportingPng,
    runtimeErr,
    dismissError: () => setRuntimeErr(null),
    canFix: !!targetSession,
    fixInChat,
    fixing,
    reload
  }
}

export function SwatchViewer({
  swatch,
  preview,
  isMobile,
  navigateToChat,
  onVersionChange
}: {
  swatch: Swatch
  preview: SwatchLink | undefined
  isMobile: boolean
  navigateToChat?: boolean
  onVersionChange?(v: number | null): void
}) {
  const view = useSwatchView({ swatch, preview, navigateToChat, onVersionChange })
  const { mode, setMode, versions, version, showVersion, code, canEdit, editing, draft, startEdit, cancelEdit, saveEdit, saving, copySource, copied, exportPng, exportingPng } = view

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex min-h-10 shrink-0 flex-wrap items-center gap-2 border-b border-line bg-panel px-3.5 py-1">
        <div role="tablist" aria-label="Swatch view" className="inline-flex rounded-lg border border-line bg-bg p-0.5">
          {(
            [
              ['preview', 'Preview', Eye],
              ['code', 'Code', Code]
            ] as const
          ).map(([id, label, Icon]) => {
            const on = mode === id
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={on}
                onClick={() => setMode(id)}
                className={clsx(
                  'relative inline-flex h-6 items-center gap-1.5 rounded-md px-2 text-caption font-medium transition-colors',
                  on ? 'text-fg' : 'text-dim hover:text-muted'
                )}
              >
                {on && <motion.span layoutId={`swatch-mode-${swatch.id}`} transition={PILL_SPRING} aria-hidden="true" className="absolute inset-0 rounded-md bg-elev-2" />}
                <Icon size={13} aria-hidden="true" className="relative z-[1]" />
                <span className="relative z-[1]">{label}</span>
              </button>
            )
          })}
        </div>

        {versions.length > 1 && (
          <select
            aria-label="Swatch version"
            value={version === null ? 'latest' : String(version)}
            onChange={(e) => showVersion(e.target.value === 'latest' ? null : Number(e.target.value))}
            className="h-7 rounded-md border border-line-strong bg-bg px-2 text-caption text-muted focus-visible:outline-2 focus-visible:outline-crimson"
          >
            <option value="latest">v{versions[versions.length - 1]} (latest)</option>
            {versions
              .slice(0, -1)
              .reverse()
              .map((v) => (
                <option key={v} value={v}>
                  v{v}
                </option>
              ))}
          </select>
        )}

        <div className="flex-1" />

        {mode === 'code' && canEdit && code !== null && (
          editing ? (
            <>
              <Button size="sm" variant="ghost" onClick={cancelEdit} className="h-7 px-2 text-caption">
                Cancel
              </Button>
              <Button size="sm" variant="primary" loading={saving} disabled={draft === code || !draft.trim()} icon={<FloppyDisk size={13} />} onClick={() => void saveEdit()} className="h-7 px-2.5 text-caption">
                Save v{swatch.version + 1}
              </Button>
            </>
          ) : (
            <Button size="sm" variant="outline" icon={<PencilSimple size={13} />} onClick={startEdit} className="h-7 px-2 text-caption">
              Edit
            </Button>
          )
        )}

        {!isMobile && mode === 'preview' && preview && (
          <Button size="sm" variant="ghost" loading={exportingPng} icon={<ImageSquare size={13} />} onClick={() => void exportPng()} className="h-7 px-2 text-caption" title="Export rendered PNG">
            PNG
          </Button>
        )}

        <Button
          size="sm"
          variant="ghost"
          icon={copied ? <Check size={13} className="text-ok" /> : <Copy size={13} />}
          onClick={() => void copySource()}
          className="h-7 px-2 text-caption"
        >
          {copied ? 'Copied' : 'Copy'}
        </Button>
      </div>
      <SwatchBody swatch={swatch} view={view} isMobile={isMobile} />
    </div>
  )
}

export function SwatchBody({ swatch, view, isMobile }: { swatch: Swatch; view: SwatchView; isMobile: boolean }) {
  const { mode, code, codeError, editing, draft, setDraft, runtimeErr, dismissError, canFix, fixInChat, fixing, activeVersion, url, reload } = view
  return (
    <>
      <AnimatePresence initial={false}>
        {runtimeErr && (
          <motion.div
            key="swatch-error"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            className="shrink-0 overflow-hidden"
          >
            <div role="alert" className="flex items-start gap-2.5 border-b border-danger/30 bg-danger/10 px-3 py-2 text-caption">
              <WarningCircle size={15} className="mt-0.5 shrink-0 text-danger-hi" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <div className="font-medium text-danger-hi">This swatch hit an error</div>
                <div className="mt-0.5 line-clamp-2 font-mono text-micro text-muted" title={runtimeErr.message}>
                  {runtimeErr.message}
                </div>
              </div>
              {canFix && (
                <Button size="sm" variant="primary" loading={fixing} icon={<Sparkle size={12} />} onClick={() => void fixInChat()} className="h-7 shrink-0">
                  Fix in chat
                </Button>
              )}
              <IconButton className="h-6 w-6 shrink-0" title="Dismiss error" aria-label="Dismiss error" onClick={dismissError}>
                <X size={12} />
              </IconButton>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <div className={clsx('min-h-0 flex-1', mode === 'code' || swatch.format === '3d' ? 'bg-bg' : 'bg-white')}>
        {mode === 'code' ? (
          codeError ? (
            <div className="p-4 text-caption text-danger-hi">{codeError}</div>
          ) : code === null ? (
            <div className="p-4 text-caption text-dim">Loading source…</div>
          ) : (
            <div className="h-full overflow-auto">
              <Editor value={editing ? draft : code} onChange={editing ? setDraft : undefined} readOnly={!editing} lang={editorLang(swatch.format)} height="100%" />
            </div>
          )
        ) : url ? (
          <iframe
            key={`${swatch.id}:${activeVersion}:${url}:${reload}`}
            src={url}
            title={swatch.title}
            sandbox="allow-scripts allow-forms allow-popups allow-modals allow-downloads allow-pointer-lock"
            className="h-full w-full border-0"
          />
        ) : (
          <div className="grid h-full place-items-center bg-bg p-6 text-center">
            <div className="max-w-xs">
              <WifiSlash size={24} className="mx-auto mb-3 text-dim" aria-hidden="true" />
              <p className="text-ui font-medium text-fg">This swatch is not reachable here</p>
              <p className="mt-1.5 text-caption leading-relaxed text-dim">
                {isMobile ? 'Turn on network sharing on the computer running Cloth to open this swatch on your phone.' : 'The swatch server is starting. The preview will appear when it is ready.'}
              </p>
            </div>
          </div>
        )}
      </div>
    </>
  )
}
