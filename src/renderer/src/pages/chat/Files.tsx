import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import clsx from 'clsx'
import {
  ArrowClockwise,
  ArrowLeft,
  ArrowSquareOut,
  CaretDown,
  CaretRight,
  Check,
  Code,
  Copy,
  Cube,
  Eye,
  File,
  FileCode,
  FileImage,
  FileText,
  FolderDashed,
  FolderOpen,
  FolderSimple,
  MagnifyingGlass,
  Paperclip,
  TextT,
  X
} from '@phosphor-icons/react'
import type { WorkspaceEntry, WorkspaceFile, WorkspaceRoot } from '@shared/types'
import { api, useEvent } from '@/lib/api'
import { lruSet } from '@/lib/cache'
import { attempt } from '@/lib/store'
import { isMobile } from '@/lib/platform'
import { Button } from '@/components/ui'
import { Markdown } from '@/components/Markdown'
import { takeWorkspaceFile, useSetupNav } from './setupNav'

const CODE = /\.(ts|tsx|js|jsx|mjs|cjs|py|rs|go|java|kt|cs|cpp|c|h|rb|php|swift|css|scss|html|json|yaml|yml|toml|sql|sh|ps1|vue|svelte)$/i
const IMAGE = /\.(png|jpe?g|gif|webp|svg|ico|bmp)$/i
const MARKDOWN = /\.(md|mdx|markdown)$/i

interface CachedTree {
  root: WorkspaceRoot | null
  dirs: Record<string, WorkspaceEntry[]>
  open: string[]
}

const treeCache = new Map<string, CachedTree>()

function icon(e: WorkspaceEntry, open: boolean) {
  if (e.dir) return open ? <FolderOpen size={14} weight="fill" className="text-info/80" /> : <FolderSimple size={14} weight="fill" className="text-info/70" />
  if (IMAGE.test(e.name)) return <FileImage size={14} />
  if (MARKDOWN.test(e.name)) return <FileText size={14} className="text-crimson-hi/80" />
  if (CODE.test(e.name)) return <FileCode size={14} />
  if (/\.(txt|rst)$/i.test(e.name)) return <FileText size={14} />
  return <File size={14} />
}

function size(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

/** Extract leading YAML frontmatter (`--- ... ---`) into compact key/value pairs and remaining Markdown body. */
function splitFrontmatter(raw: string): { meta: [string, string][]; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(raw)
  if (!m) return { meta: [], body: raw }
  const meta: [string, string][] = []
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z0-9_.-]+):\s*(.*)$/.exec(line.trim())
    if (kv && kv[2].trim()) meta.push([kv[1], kv[2].trim().replace(/^["']|["']$/g, '')])
  }
  return { meta, body: raw.slice(m[0].length) }
}

/** The chat's folder (or its container copy) as a live-updating tree, with code, image, and Markdown preview. */
export function Files({ sessionId, visible, onAttach, onInsert, onPickFolder }: { sessionId: string; visible: boolean; onAttach(f: WorkspaceFile): void; onInsert(path: string): void; onPickFolder(): void }) {
  const cached = treeCache.get(sessionId)
  const [root, setRoot] = useState<WorkspaceRoot | null>(() => cached?.root ?? null)
  const [dirs, setDirs] = useState<Record<string, WorkspaceEntry[]>>(() => cached?.dirs ?? {})
  const [open, setOpen] = useState<Set<string>>(() => new Set(cached?.open ?? []))
  const [filter, setFilter] = useState('')
  const [searchResults, setSearchResults] = useState<string[] | null>(null)
  const [searching, setSearching] = useState(false)
  const [searchTick, setSearchTick] = useState(0)
  const [file, setFile] = useState<WorkspaceFile | null>(null)
  const [fileMissing, setFileMissing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)

  const openRef = useRef(open)
  openRef.current = open
  const fileRef = useRef(file)
  fileRef.current = file
  const refreshSeq = useRef(0)
  const searchSeq = useRef(0)

  // Keep per-session tree cached across chat switches.
  useEffect(() => {
    lruSet(treeCache, sessionId, { root, dirs, open: [...open] }, 20)
  }, [sessionId, root, dirs, open])

  const load = useCallback(
    async (dir: string): Promise<boolean> => {
      try {
        const entries = await api.panel.list(sessionId, dir)
        setDirs((d) => ({ ...d, [dir]: entries }))
        setError(null)
        return true
      } catch (err) {
        if (dir === '') {
          setError(err instanceof Error ? err.message : String(err))
        } else {
          // Expanded subfolder was removed or renamed on disk: prune it cleanly.
          setDirs((d) => {
            if (!(dir in d)) return d
            const next = { ...d }
            delete next[dir]
            return next
          })
          setOpen((cur) => {
            if (!cur.has(dir)) return cur
            const next = new Set(cur)
            next.delete(dir)
            return next
          })
        }
        return false
      }
    },
    [sessionId]
  )

  const refresh = useCallback(
    async (silent = false) => {
      const seq = ++refreshSeq.current
      if (!silent) setRefreshing(true)
      try {
        const r = await api.panel.root(sessionId)
        if (seq !== refreshSeq.current) return
        setRoot(r)
        if (!r.path) {
          setDirs({})
          return
        }
        // Re-read root + every expanded folder (external edits, terminal commands, or agent writes).
        const folders = ['', ...openRef.current]
        await Promise.all(folders.map((d) => load(d)))
        // Also keep the currently previewed file fresh in place without resetting scroll/view mode.
        const currentFile = fileRef.current
        if (currentFile && seq === refreshSeq.current) {
          try {
            const latest = await api.panel.read(sessionId, currentFile.path)
            if (seq !== refreshSeq.current) return
            setFileMissing(false)
            setFile((prev) => {
              if (!prev || prev.path !== latest.path) return prev
              if (prev.kind === latest.kind && prev.size === latest.size && prev.text === latest.text && prev.data === latest.data && prev.truncated === latest.truncated) return prev
              return latest
            })
          } catch {
            if (seq === refreshSeq.current) setFileMissing(true)
          }
        }
      } finally {
        if (seq === refreshSeq.current) setRefreshing(false)
      }
    },
    [sessionId, load]
  )

  useEffect(() => {
    const hit = treeCache.get(sessionId)
    setDirs(hit?.dirs ?? {})
    setOpen(new Set(hit?.open ?? []))
    setRoot(hit?.root ?? null)
    setFile(null)
    setFileMissing(false)
    setSearchResults(null)
    setError(null)
  }, [sessionId])

  useEffect(() => {
    if (visible) void refresh(true)
  }, [visible, sessionId, refresh])

  // Live OS file watcher while this Files tab is visible and has a folder.
  const watchRoot = root?.path ?? null
  useEffect(() => {
    if (!visible || !watchRoot) return
    void api.panel.watchFiles(sessionId).catch(() => undefined)
    return () => {
      void api.panel.unwatchFiles(sessionId).catch(() => undefined)
    }
  }, [visible, watchRoot, sessionId])

  // Refresh immediately when the watcher reports workspace changes.
  useEvent('panel', (e) => {
    if (e.sessionId === sessionId && e.type === 'files-changed' && visible) {
      void refresh(true)
      setSearchTick((t) => t + 1)
    }
  })

  // Refresh after chat turns or workspace setup changes as a fallback (e.g. remote/mobile or container init).
  useEvent('chat', (e) => {
    if (e.sessionId === sessionId && (e.type === 'end' || e.type === 'setup') && visible) {
      void refresh(true)
      setSearchTick((t) => t + 1)
    }
  })

  // Catch up whenever the user switches back to Cloth.
  useEffect(() => {
    if (!visible) return
    const onFocus = () => void refresh(true)
    const onVis = () => {
      if (!document.hidden) void refresh(true)
    }
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onVis)
    return () => {
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onVis)
    }
  }, [visible, refresh])

  const toggle = (dir: string) => {
    setOpen((cur) => {
      const next = new Set(cur)
      if (next.has(dir)) next.delete(dir)
      else {
        next.add(dir)
        void load(dir)
      }
      return next
    })
  }
  const revealFolder = async (dirPath: string) => {
    const clean = dirPath.replace(/\/+$/, '')
    if (!clean) return
    const parts = clean.split('/')
    const ancestors: string[] = []
    for (let i = 0; i < parts.length; i++) ancestors.push(parts.slice(0, i + 1).join('/'))
    setFilter('')
    setOpen((cur) => {
      const next = new Set(cur)
      for (const a of ancestors) next.add(a)
      return next
    })
    await Promise.all(['', ...ancestors].map((d) => load(d)))
  }
  const preview = async (path: string) => {
    const f = await attempt(() => api.panel.read(sessionId, path))
    if (f) {
      setFileMissing(false)
      setFile(f)
    }
  }
  // A file clicked in the chat (a path in a reply, a tool's changed file): show it once this tab is on screen.
  const request = useSetupNav((n) => n.file)
  useEffect(() => {
    if (!request || !visible) return
    takeWorkspaceFile(request.seq)
    void preview(request.path)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request?.seq, visible])

  const q = filter.trim()
  useEffect(() => {
    if (!q || !visible || !root?.path) {
      setSearchResults(null)
      setSearching(false)
      return
    }
    const seq = ++searchSeq.current
    setSearching(true)
    const t = setTimeout(() => {
      void api.panel
        .searchFiles(sessionId, q, true, 100)
        .then((res) => {
          if (seq === searchSeq.current) setSearchResults(res)
        })
        .catch(() => {
          if (seq === searchSeq.current) setSearchResults([])
        })
        .finally(() => {
          if (seq === searchSeq.current) setSearching(false)
        })
    }, 70)
    return () => clearTimeout(t)
  }, [q, visible, root?.path, sessionId, searchTick])

  const rows = useMemo(() => {
    const out: { e: WorkspaceEntry; depth: number }[] = []
    const walk = (dir: string, depth: number) => {
      for (const e of dirs[dir] ?? []) {
        out.push({ e, depth })
        if (e.dir && open.has(e.path)) walk(e.path, depth + 1)
      }
    }
    walk('', 0)
    return out
  }, [dirs, open])

  const searchEntries = useMemo(() => {
    if (!q || !searchResults) return []
    return searchResults.map((raw) => {
      const dir = raw.endsWith('/')
      const path = dir ? raw.slice(0, -1) : raw
      const slash = path.lastIndexOf('/')
      const name = slash >= 0 ? path.slice(slash + 1) : path
      const parent = slash >= 0 ? path.slice(0, slash) : ''
      const entry: WorkspaceEntry = { name, path, dir, size: 0, ignored: false }
      return { entry, parent }
    })
  }, [q, searchResults])

  if (root && !root.path)
    return (
      <div className="grid h-full place-items-center p-6 text-center">
        <div className="space-y-3">
          <FolderDashed size={28} className="mx-auto text-dim" />
          <div className="text-ui text-dim">This chat has no folder yet.</div>
          {!isMobile && (
            <Button size="sm" icon={<FolderSimple size={13} />} onClick={onPickFolder}>
              Choose a folder
            </Button>
          )}
        </div>
      </div>
    )

  if (file) {
    return (
      <Preview
        file={file}
        missing={fileMissing}
        sessionId={sessionId}
        onBack={() => (setFile(null), setFileMissing(false))}
        onRefresh={() => void refresh(false)}
        refreshing={refreshing}
        onAttach={() => onAttach(file)}
        onInsert={() => onInsert(file.path)}
      />
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-1.5 border-b border-line px-2 py-1.5">
        <div className="flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-md border border-line bg-panel px-2 focus-within:border-crimson-line">
          <MagnifyingGlass size={12} className="shrink-0 text-dim" />
          <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Search all files…" aria-label="Search files" className="min-w-0 flex-1 bg-transparent text-caption outline-none placeholder:text-dim" />
          {filter && (
            <button type="button" onClick={() => setFilter('')} className="flex h-4 w-4 shrink-0 items-center justify-center rounded text-dim hover:text-fg" aria-label="Clear search">
              <X size={11} />
            </button>
          )}
        </div>
        <button onClick={() => (void refresh(false), setSearchTick((t) => t + 1))} className="flex h-7 w-7 items-center justify-center rounded-md text-dim hover:bg-elev hover:text-fg" aria-label="Refresh" title="Refresh">
          <ArrowClockwise size={13} className={clsx(refreshing && 'animate-spin')} />
        </button>
      </div>
      {root?.container && (
        <div className="flex shrink-0 items-start gap-2 border-b border-line bg-info/[0.06] px-3 py-2 text-caption text-muted">
          <Cube size={13} className="mt-0.5 shrink-0 text-info" />
          The container's copy of your folder — changes reach your folder when you apply them.
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-auto py-1">
        {error && <div className="px-3 py-2 text-caption text-warn">{error}</div>}
        {q ? (
          <>
            {searchEntries.map(({ entry, parent }) => (
              <button
                key={entry.dir ? `${entry.path}/` : entry.path}
                onClick={() => (entry.dir ? void revealFolder(entry.path) : void preview(entry.path))}
                title={entry.path}
                className="flex min-h-[28px] w-full items-center gap-1.5 px-2.5 py-1 text-left text-ui text-muted hover:bg-elev hover:text-fg"
              >
                <span className="shrink-0">{icon(entry, false)}</span>
                <span className="min-w-0 flex-1 truncate">
                  <span className="text-fg">{entry.name}</span>
                  {parent && <span className="ml-1.5 text-micro text-dim">{parent}</span>}
                </span>
              </button>
            ))}
            {!searching && searchResults && !searchEntries.length && (
              <div className="px-3 py-2 text-caption text-dim">No matching files or folders in this workspace.</div>
            )}
          </>
        ) : (
          <>
            {rows.map(({ e, depth }) => (
              <button
                key={e.path}
                onClick={() => (e.dir ? toggle(e.path) : void preview(e.path))}
                title={e.path}
                className={clsx('flex h-[26px] w-full items-center gap-1.5 pr-2 text-left text-ui hover:bg-elev', e.ignored ? 'text-dim opacity-55 hover:opacity-100' : 'text-muted hover:text-fg')}
                style={{ paddingLeft: 8 + depth * 14 }}
              >
                <span className="flex w-3 shrink-0 justify-center text-dim">{e.dir ? open.has(e.path) ? <CaretDown size={10} /> : <CaretRight size={10} /> : null}</span>
                <span className="shrink-0">{icon(e, open.has(e.path))}</span>
                <span className="min-w-0 flex-1 truncate">{e.name}</span>
                {!e.dir && <span className="shrink-0 text-micro text-dim">{size(e.size)}</span>}
              </button>
            ))}
            {root?.path && dirs[''] && !rows.length && <div className="px-3 py-2 text-caption text-dim">The folder is empty.</div>}
          </>
        )}
      </div>
    </div>
  )
}

function Preview({
  file,
  missing,
  sessionId,
  onBack,
  onRefresh,
  refreshing,
  onAttach,
  onInsert
}: {
  file: WorkspaceFile
  missing: boolean
  sessionId: string
  onBack(): void
  onRefresh(): void
  refreshing: boolean
  onAttach(): void
  onInsert(): void
}) {
  const isMarkdown = file.kind === 'text' && MARKDOWN.test(file.path)
  const [mdMode, setMdMode] = useState<'preview' | 'raw'>('preview')
  const [copied, setCopied] = useState(false)
  const scroller = useRef<HTMLDivElement>(null)

  // Reset scroll when switching to a different file.
  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 0
  }, [file.path])

  const lines = useMemo(() => (file.text ?? '').split('\n'), [file.text])
  const parsedMd = useMemo(() => (isMarkdown ? splitFrontmatter(file.text ?? '') : null), [isMarkdown, file.text])
  const name = file.path.split('/').pop()

  const copyText = () => {
    if (file.text === undefined) return
    void navigator.clipboard.writeText(file.text)
    setCopied(true)
    setTimeout(() => setCopied(false), 1200)
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-1 border-b border-line px-1.5 py-1.5">
        <button onClick={onBack} className="flex h-7 w-7 items-center justify-center rounded-md text-muted hover:bg-elev hover:text-fg" aria-label="Back to files">
          <ArrowLeft size={14} />
        </button>
        <div className="min-w-0 flex-1">
          <div className="truncate text-ui font-medium">{name}</div>
          <div className="truncate text-micro text-dim">
            {file.path} · {size(file.size)}
            {file.truncated ? ' · first 1 MB' : ''}
          </div>
        </div>
        <button onClick={onRefresh} className="flex h-7 w-7 items-center justify-center rounded-md text-muted hover:bg-elev hover:text-fg" title="Refresh file" aria-label="Refresh file">
          <ArrowClockwise size={13} className={clsx(refreshing && 'animate-spin')} />
        </button>
        {file.kind === 'text' && (
          <button onClick={copyText} className="flex h-7 w-7 items-center justify-center rounded-md text-muted hover:bg-elev hover:text-fg" title={copied ? 'Copied' : 'Copy contents'} aria-label="Copy contents">
            {copied ? <Check size={13} className="text-ok" /> : <Copy size={13} />}
          </button>
        )}
        {file.kind !== 'binary' && (
          <button onClick={onAttach} className="flex h-7 items-center gap-1 rounded-md px-2 text-caption text-muted hover:bg-elev hover:text-fg" title="Attach this file to your next message">
            <Paperclip size={13} /> Attach
          </button>
        )}
        <button onClick={onInsert} className="flex h-7 w-7 items-center justify-center rounded-md text-muted hover:bg-elev hover:text-fg" title="Insert the path into your message" aria-label="Insert path">
          <TextT size={14} />
        </button>
        {!isMobile && (
          <button onClick={() => void attempt(() => api.panel.open(sessionId, file.path))} className="flex h-7 w-7 items-center justify-center rounded-md text-muted hover:bg-elev hover:text-fg" title="Open with the default app" aria-label="Open">
            <ArrowSquareOut size={14} />
          </button>
        )}
      </div>
      {isMarkdown && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line bg-panel/40 px-2.5 py-1">
          <div role="group" aria-label="Markdown view" className="flex shrink-0 rounded-md border border-line bg-panel p-0.5">
            <button
              type="button"
              onClick={() => setMdMode('preview')}
              aria-pressed={mdMode === 'preview'}
              title="Rendered Markdown"
              className={clsx(
                'flex h-6 items-center gap-1 rounded px-2 text-micro transition-colors',
                mdMode === 'preview' ? 'bg-elev-2 font-medium text-fg' : 'text-dim hover:text-fg'
              )}
            >
              <Eye size={12} />
              Preview
            </button>
            <button
              type="button"
              onClick={() => setMdMode('raw')}
              aria-pressed={mdMode === 'raw'}
              title="Raw Markdown source"
              className={clsx(
                'flex h-6 items-center gap-1 rounded px-2 text-micro transition-colors',
                mdMode === 'raw' ? 'bg-elev-2 font-medium text-fg' : 'text-dim hover:text-fg'
              )}
            >
              <Code size={12} />
              Raw
            </button>
          </div>
          <span className="truncate text-micro text-dim">Live synced</span>
        </div>
      )}
      {missing && (
        <div className="shrink-0 border-b border-line bg-warn/10 px-3 py-1.5 text-caption text-warn">
          This file was removed or moved on disk. Showing the last loaded copy.
        </div>
      )}
      <div ref={scroller} className="min-h-0 flex-1 overflow-auto">
        {file.kind === 'image' ? (
          <div className="grid min-h-full place-items-center bg-[repeating-conic-gradient(rgb(255_255_255/0.04)_0_25%,transparent_0_50%)] bg-[length:16px_16px] p-4">
            <img src={`data:${file.mimeType};base64,${file.data}`} alt={name} className="max-w-full object-contain" />
          </div>
        ) : file.kind === 'binary' ? (
          <div className="p-6 text-center text-ui text-dim">A binary file — no preview.</div>
        ) : isMarkdown && mdMode === 'preview' ? (
          <div className="selectable px-4 py-3.5">
            {parsedMd && parsedMd.meta.length > 0 && (
              <dl className="mb-4 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 rounded-lg border border-line bg-panel px-3 py-2 text-caption">
                {parsedMd.meta.map(([k, v]) => (
                  <div key={k} className="contents">
                    <dt className="font-mono text-micro text-dim">{k}</dt>
                    <dd className="min-w-0 truncate text-muted">{v}</dd>
                  </div>
                ))}
              </dl>
            )}
            <Markdown text={parsedMd?.body ?? file.text ?? ''} className="text-ui" />
          </div>
        ) : (
          <table className="w-full border-collapse font-mono text-caption leading-[1.55]">
            <tbody>
              {lines.map((l, i) => (
                <tr key={i}>
                  <td className="w-px select-none whitespace-nowrap px-2.5 text-right align-top text-dim/70">{i + 1}</td>
                  <td className="selectable whitespace-pre pr-4 text-fg/90">{l || ' '}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}
