import { useEffect, useState } from 'react'
import clsx from 'clsx'
import { Check, Code, Copy, Eye, Sparkle, WarningCircle, WifiSlash, X } from '@phosphor-icons/react'
import type { Swatch, SwatchLink } from '@shared/swatches'
import { api } from '@/lib/api'
import { attempt, useApp } from '@/lib/store'
import { Button, IconButton } from './ui'
import { Editor } from './Editor'

interface RuntimeError {
  message: string
  stack?: string
}

function editorLang(format: Swatch['format']): 'tsx' | 'markdown' | 'json' | 'text' {
  if (format === 'react') return 'tsx'
  if (format === 'markdown') return 'markdown'
  if (format === 'mockup') return 'json'
  return 'text'
}

/**
 * Shared Preview ↔ Code viewer for HTML, React, Mermaid, Markdown, and SVG swatches.
 * Supports version switching, syntax-highlighted source + 1-click Copy, and iframe
 * runtime/compile error capture with a 1-click "Fix in chat" action.
 */
export function SwatchViewer({
  swatch,
  preview,
  isMobile,
  reload = 0,
  sessionId,
  navigateToChat,
  compact,
  onVersionChange
}: {
  swatch: Swatch
  preview: SwatchLink | undefined
  isMobile: boolean
  reload?: number
  /** Active chat session to send "Fix in chat" prompts to (falls back to swatch.sessionId). */
  sessionId?: string | null
  /** Switch to Chat page after sending a fix prompt (used from the Swatches library page). */
  navigateToChat?: boolean
  compact?: boolean
  onVersionChange?(v: number | null): void
}) {
  const [mode, setMode] = useState<'preview' | 'code'>('preview')
  const [versions, setVersions] = useState<number[]>([swatch.version])
  const [version, setVersion] = useState<number | null>(null)
  const [code, setCode] = useState<string | null>(null)
  const [codeError, setCodeError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [runtimeErr, setRuntimeErr] = useState<RuntimeError | null>(null)
  const [fixing, setFixing] = useState(false)

  // Reset version selection when switching to a different swatch.
  useEffect(() => {
    setVersion(null)
    onVersionChange?.(null)
    setMode('preview')
    setRuntimeErr(null)
  }, [swatch.id]) // eslint-disable-line react-hooks/exhaustive-deps

  // Keep versions list fresh when swatch is republished.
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

  // Clear runtime error on reload, version change, or new version published.
  useEffect(() => {
    setRuntimeErr(null)
  }, [swatch.id, swatch.version, version, reload])

  // Listen for runtime / compile errors forwarded by the swatch bridge script.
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

  // Load source text lazily when Code view is active (or when version changes while viewing code).
  useEffect(() => {
    if (mode !== 'code') return
    let live = true
    setCode(null)
    setCodeError(null)
    void api.swatches
      .content(swatch.id, version ?? undefined)
      .then((text) => live && setCode(text))
      .catch((err: unknown) => live && setCodeError(err instanceof Error ? err.message : String(err)))
    return () => {
      live = false
    }
  }, [mode, swatch.id, swatch.version, version])

  const activeVersion = version ?? swatch.version
  const iframeUrl = preview ? (version ? `${preview.url}${preview.url.includes('?') ? '&' : '?'}v=${version}` : preview.url) : null
  const targetSession = sessionId ?? swatch.sessionId

  const copySource = async () => {
    const text = code ?? (await attempt(() => api.swatches.content(swatch.id, version ?? undefined)))
    if (typeof text !== 'string') return
    await navigator.clipboard.writeText(text)
    setCopied(true)
    useApp.getState().toast('Source copied', 'ok')
    setTimeout(() => setCopied(false), 1400)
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
      if (navigateToChat) {
        useApp.getState().setPage('chat')
      }
    }
  }

  const selectVersion = (val: string) => {
    const next = val === 'latest' ? null : Number(val)
    setVersion(next)
    onVersionChange?.(next)
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Toolbar: Preview / Code toggle + Version picker + Copy source */}
      <div className={clsx('flex shrink-0 items-center gap-2 border-b border-line bg-panel', compact ? 'h-9 px-2.5' : 'h-10 px-3.5')}>
        <div role="tablist" aria-label="Swatch view" className="inline-flex rounded-lg border border-line bg-bg p-0.5">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'preview'}
            onClick={() => setMode('preview')}
            className={clsx(
              'inline-flex h-6 items-center gap-1.5 rounded-md px-2 text-caption font-medium transition-colors',
              mode === 'preview' ? 'bg-elev-2 text-fg' : 'text-dim hover:text-muted'
            )}
          >
            <Eye size={13} aria-hidden="true" />
            Preview
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'code'}
            onClick={() => setMode('code')}
            className={clsx(
              'inline-flex h-6 items-center gap-1.5 rounded-md px-2 text-caption font-medium transition-colors',
              mode === 'code' ? 'bg-elev-2 text-fg' : 'text-dim hover:text-muted'
            )}
          >
            <Code size={13} aria-hidden="true" />
            Code
          </button>
        </div>

        {versions.length > 1 && (
          <select
            aria-label="Swatch version"
            value={version === null ? 'latest' : String(version)}
            onChange={(e) => selectVersion(e.target.value)}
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

        <Button
          size="sm"
          variant="ghost"
          icon={copied ? <Check size={13} className="text-ok" /> : <Copy size={13} />}
          onClick={() => void copySource()}
          className="h-7 px-2 text-caption"
        >
          {copied ? 'Copied' : 'Copy code'}
        </Button>
      </div>

      {/* Captured runtime / compile error banner with 1-click Fix in chat */}
      {runtimeErr && (
        <div role="alert" className="flex shrink-0 items-start gap-2.5 border-b border-danger/30 bg-danger/10 px-3 py-2 text-caption">
          <WarningCircle size={15} className="mt-0.5 shrink-0 text-danger-hi" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <div className="font-medium text-danger-hi">Runtime error in swatch</div>
            <div className="mt-0.5 line-clamp-2 font-mono text-micro text-muted" title={runtimeErr.message}>
              {runtimeErr.message}
            </div>
          </div>
          {targetSession && (
            <Button size="sm" variant="primary" loading={fixing} icon={<Sparkle size={12} />} onClick={() => void fixInChat()} className="h-7 shrink-0">
              Fix in chat
            </Button>
          )}
          <IconButton className="h-6 w-6 shrink-0" title="Dismiss error" aria-label="Dismiss error" onClick={() => setRuntimeErr(null)}>
            <X size={12} />
          </IconButton>
        </div>
      )}

      {/* Body: Live preview iframe or syntax-highlighted CodeMirror source */}
      <div className={clsx('min-h-0 flex-1', mode === 'code' ? 'bg-bg' : 'bg-white')}>
        {mode === 'code' ? (
          codeError ? (
            <div className="p-4 text-caption text-danger-hi">{codeError}</div>
          ) : code === null ? (
            <div className="p-4 text-caption text-dim">Loading source…</div>
          ) : (
            <div className="h-full overflow-auto">
              <Editor value={code} readOnly lang={editorLang(swatch.format)} height="100%" />
            </div>
          )
        ) : iframeUrl ? (
          <iframe
            key={`${swatch.id}:${activeVersion}:${iframeUrl}:${reload}`}
            src={iframeUrl}
            title={swatch.title}
            sandbox="allow-scripts allow-forms allow-popups allow-modals allow-downloads"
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
    </div>
  )
}
