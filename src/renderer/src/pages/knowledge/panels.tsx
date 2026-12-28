import { useRef, useState } from 'react'
import clsx from 'clsx'
import { FilePlus2, FolderPlus, Globe, RefreshCw, Trash2, Type as TypeIcon, Zap } from 'lucide-react'
import type { Collection, IngestProgress, ModelRef, RagDocument } from '@shared/types'
import { plural } from '@shared/text'
import { api, useAsync } from '@/lib/api'
import { useSyncEffect } from '@/lib/hooks'
import { attempt, useApp } from '@/lib/store'
import { bytes, timeAgo } from '@/lib/format'
import { isMobile } from '@/lib/platform'
import { Button, Field, Input, Modal, Segmented, Switch, Textarea, confirmAction } from '@/components/ui'
import { ModelPicker } from '@/components/ModelPicker'
import { InspectorHead } from '@/components/Inspector'

export function DocView({ doc, onClose, reload }: { doc?: RagDocument; onClose(): void; reload(): Promise<void> }) {
  const chunks = useAsync(async () => (doc ? api.rag.chunks(doc.id) : []), [doc?.id, doc?.updatedAt]).data ?? []
  if (!doc) return <InspectorHead title="Document removed" onClose={onClose} />
  return (
    <>
      <InspectorHead
        title={doc.title}
        sub={`${plural(doc.chunkCount, 'passage')}, ${bytes(doc.bytes)}, updated ${timeAgo(doc.updatedAt)}${doc.embedded ? ', embedded' : ''}`}
        onClose={onClose}
        actions={
          <>
            <Button size="sm" variant="ghost" icon={<RefreshCw size={12} />} onClick={() => void attempt(() => api.rag.reindexDocument(doc.id)).then(reload)}>
              Re-index
            </Button>
            <Button
              size="sm"
              variant="danger"
              icon={<Trash2 size={12} />}
              onClick={async () => {
                if (!(await confirmAction(`“${doc.title}” is removed from the collection. The file itself stays.`, { title: 'Remove document?', confirmLabel: 'Remove', danger: true }))) return
                await attempt(() => api.rag.deleteDocument(doc.id))
                await reload()
                onClose()
              }}
            >
              Remove
            </Button>
          </>
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
        <p className="mb-3 truncate font-mono text-caption text-dim" title={doc.source} translate="no">
          {doc.source}
        </p>
        {doc.error && <p className="mb-3 rounded-[10px] border border-warn/30 bg-warn/10 px-3 py-2 text-caption text-warn">{doc.error}</p>}
        <div className="grid gap-2">
          {chunks.map((c) => (
            <div key={c.id} className="rounded-[10px] border border-line bg-panel p-3">
              <div className="mb-1 flex items-center gap-2 text-caption text-dim">
                <span className="tabular-nums">#{c.ord}</span>
                {c.headingPath && <span className="truncate">{c.headingPath}</span>}
                <span className="flex-1" />
                {c.embedded && <span className="text-ok">embedded</span>}
              </div>
              <pre className="selectable whitespace-pre-wrap font-mono text-caption leading-relaxed text-muted">{c.text}</pre>
            </div>
          ))}
        </div>
      </div>
    </>
  )
}

export function CollectionSettings({ collection, docs, onClose, onDeleted }: { collection: Collection; docs: RagDocument[]; onClose(): void; onDeleted(): void }) {
  const [description, setDescription] = useState(collection.description)
  const [showSaved, setShowSaved] = useState(false)
  const descRef = useRef(description)
  const savedRef = useRef(collection.description)
  descRef.current = description
  savedRef.current = collection.description
  const saveDesc = (next: string) => {
    if (next === savedRef.current) return
    savedRef.current = next
    void attempt(() => api.rag.updateCollection(collection.id, { description: next })).then(async (ok) => {
      if (!ok) return
      await useApp.getState().loadCollections()
      setShowSaved(true)
    })
  }
  useSyncEffect(() => {
    if (description === collection.description) return
    const t = setTimeout(() => saveDesc(description), 500)
    return () => clearTimeout(t)
  }, [description, collection.description])
  useSyncEffect(() => () => {
    if (descRef.current !== savedRef.current) saveDesc(descRef.current)
  }, [])
  useSyncEffect(() => {
    if (!showSaved) return
    const t = setTimeout(() => setShowSaved(false), 2000)
    return () => clearTimeout(t)
  }, [showSaved])
  const missing = collection.embedding ? docs.filter((d) => d.status === 'ready' && !d.embedded).length : 0
  return (
    <>
      <InspectorHead title={collection.name} sub="Collection settings" onClose={onClose} />
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
        <div className="grid gap-5">
          <div className="grid gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="collection-description" className="text-caption font-medium text-muted">
                Description
              </label>
              <span role="status" className="min-w-[48px] text-right text-caption font-medium text-ok">
                {showSaved ? 'Saved' : ''}
              </span>
            </div>
            <Textarea
              id="collection-description"
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              onBlur={() => saveDesc(description)}
            />
          </div>
          <Field label="Embedding model">
            <ModelPicker
              kind="embedding"
              value={collection.embedding}
              allowNone
              noneLabel="None: keyword search only"
              onChange={async (embedding) => {
                if (collection.chunkCount && !(await confirmAction('Existing vectors are dropped. Embed the documents again afterwards.', { title: 'Change the embedding model?', confirmLabel: 'Change model' }))) return
                await attempt(() => api.rag.updateCollection(collection.id, { embedding }))
                await useApp.getState().loadCollections()
              }}
            />
          </Field>
          {missing > 0 && (
            <div>
              <Button icon={<Zap size={13} />} onClick={() => void attempt(() => api.rag.embedMissing(collection.id), 'Embedding complete')}>
                Embed {plural(missing, 'document')}
              </Button>
            </div>
          )}
          <div className="border-t border-line pt-4">
            <Button
              variant="danger"
              icon={<Trash2 size={13} />}
              onClick={async () => {
                if (!(await confirmAction(`“${collection.name}” and all of its indexed documents will be deleted. Your files stay where they are.`, { title: `Delete ${collection.name}?`, confirmLabel: 'Delete', danger: true }))) return
                await attempt(() => api.rag.deleteCollection(collection.id))
                await useApp.getState().loadCollections()
                onDeleted()
              }}
            >
              Delete collection
            </Button>
          </div>
        </div>
      </div>
    </>
  )
}

export function NewCollection({ onClose, onCreated }: { onClose(): void; onCreated(c: Collection): void }) {
  const settings = useApp((s) => s.settings)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [embedding, setEmbedding] = useState<ModelRef | null>(settings?.embeddingModel ?? null)
  return (
    <Modal
      open
      onClose={onClose}
      title="New collection"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={!name.trim()}
            onClick={async () => {
              const c = await attempt(() => api.rag.createCollection({ name, description, embedding }))
              if (c) {
                await useApp.getState().loadCollections()
                onCreated(c)
                onClose()
              }
            }}
          >
            Create
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="Name">
          <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="nestjs-docs" />
        </Field>
        <Field label="Description">
          <Input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Official NestJS documentation" />
        </Field>
        <Field label="Embedding model" hint="Optional. Without one, search is keyword-only.">
          <ModelPicker kind="embedding" value={embedding} onChange={setEmbedding} allowNone noneLabel="None: keyword search only" />
        </Field>
      </div>
    </Modal>
  )
}

export function AddSources({ collection, log }: { collection: Collection; log: IngestProgress[] }) {
  const [url, setUrl] = useState('')
  const [crawl, setCrawl] = useState(false)
  const [maxPages, setMaxPages] = useState('25')
  const [maxPagesError, setMaxPagesError] = useState<string | null>(null)
  const [sameOrigin, setSameOrigin] = useState(true)
  const [render, setRender] = useState<'auto' | 'always' | 'never'>('auto')
  const [title, setTitle] = useState('')
  const [text, setText] = useState('')
  const normalizedUrl = (() => {
    const t = url.trim()
    if (!t) return ''
    return /^https?:\/\//i.test(t) ? t : `https://${t}`
  })()
  const urlReady = /^https?:\/\/[^/\s]+\.[^/\s]+/i.test(normalizedUrl) || /^https?:\/\/localhost(?::\d+)?/i.test(normalizedUrl)
  const parseMaxPages = () => {
    const clean = maxPages.replace(/[,\s]/g, '')
    const n = Number(clean)
    return clean && Number.isInteger(n) && n >= 1 && n <= 1000 ? n : null
  }

  const pick = async (directory: boolean) => {
    const paths = await api.app.pickPaths({ directory, multiple: true, title: directory ? 'Index folders' : 'Index files' })
    if (paths.length) await attempt(() => api.rag.ingestPaths(collection.id, paths))
  }

  return (
    <div className="grid gap-4 p-5">
      <div className="space-y-4">
        {!isMobile && (
          <section className="rounded-[12px] border border-line bg-elev p-4">
            <div className="mb-1 flex items-center gap-2 text-ui font-semibold">
              <FolderPlus size={14} className="text-muted" /> Files & folders
            </div>
            <div className="mb-3 text-caption text-dim">Markdown, text, code, PDF, DOCX and HTML.</div>
            <div className="flex gap-2">
              <Button icon={<FilePlus2 size={13} />} onClick={() => void pick(false)}>
                Add files
              </Button>
              <Button icon={<FolderPlus size={13} />} onClick={() => void pick(true)}>
                Add folder
              </Button>
            </div>
          </section>
        )}

        <section className="rounded-[12px] border border-line bg-elev p-4">
          <div className="mb-1 flex items-center gap-2 text-ui font-semibold">
            <Globe size={14} className="text-muted" /> Web page / docs site
          </div>
          <div className="mb-3 text-caption text-dim">
            Readability extraction to Markdown. JavaScript-rendered sites (React/Angular docs) are rendered with the bundled Obscura browser automatically. Crawl follows links under the same path prefix.
          </div>
          <div className="flex gap-2">
            <Input placeholder="https://docs.example.com/guide/" value={url} onChange={(e) => setUrl(e.target.value)} />
            <Button
              variant="primary"
              disabled={!urlReady}
              onClick={async () => {
                const pages = crawl ? parseMaxPages() : 25
                if (crawl && pages === null) {
                  setMaxPagesError('Enter 1–1,000')
                  return
                }
                setMaxPagesError(null)
                const r = await attempt(() => api.rag.ingestUrl({ collectionId: collection.id, url: normalizedUrl, crawl, maxPages: pages ?? 25, sameOrigin, render }))
                if (r) setUrl('')
              }}
            >
              Index
            </Button>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-4">
            <label className="flex items-center gap-2 text-caption text-muted">
              JS rendering
              <Segmented
                value={render}
                onChange={setRender}
                items={[
                  { value: 'auto', label: 'Auto', title: 'Plain fetch; render with Obscura only when the page is an empty JavaScript shell' },
                  { value: 'always', label: 'Always', title: 'Render every page with Obscura' },
                  { value: 'never', label: 'Off', title: 'Plain HTTP only' }
                ]}
              />
            </label>
            <Switch checked={crawl} onChange={setCrawl} label="Crawl linked pages" />
            {crawl && (
              <>
                <label className="flex flex-wrap items-center gap-2 text-caption text-muted">
                  max pages
                  <Input
                    type="text"
                    inputMode="numeric"
                    className="w-20 tabular-nums"
                    aria-invalid={!!maxPagesError}
                    value={maxPages}
                    onChange={(e) => {
                      setMaxPages(e.target.value)
                      if (maxPagesError) setMaxPagesError(null)
                    }}
                  />
                  <span className={maxPagesError ? 'text-danger-hi' : 'text-dim'}>{maxPagesError ?? '1–1,000'}</span>
                </label>
                <Switch checked={sameOrigin} onChange={setSameOrigin} label="Stay under this path" />
              </>
            )}
          </div>
        </section>

        <section className="rounded-[12px] border border-line bg-elev p-4">
          <div className="mb-3 flex items-center gap-2 text-ui font-semibold">
            <TypeIcon size={14} className="text-muted" /> Paste text
          </div>
          <Input className="mb-2" placeholder="Title" value={title} onChange={(e) => setTitle(e.target.value)} />
          <Textarea rows={6} placeholder="Markdown or plain text…" value={text} onChange={(e) => setText(e.target.value)} className="font-mono text-caption" />
          <div className="mt-2 flex justify-end">
            <Button
              variant="primary"
              disabled={!text.trim()}
              onClick={async () => {
                const d = await attempt(() => api.rag.ingestText(collection.id, title || 'Pasted text', text), 'Indexed')
                if (d) {
                  setText('')
                  setTitle('')
                }
              }}
            >
              Index text
            </Button>
          </div>
        </section>
      </div>

      <section className="flex max-h-[640px] flex-col rounded-[12px] border border-line bg-elev">
        <div className="border-b border-line px-3 py-2 text-caption font-semibold">Ingestion log</div>
        <div className="min-h-0 flex-1 overflow-y-auto p-2 font-mono text-caption">
          {log.map((l, i) => (
            <div key={i} className={clsx('truncate px-1 py-0.5', l.error ? 'text-danger-hi' : l.done ? 'text-ok' : 'text-dim')} title={l.error ?? l.message}>
              {l.error ? `Failed: ${l.message}: ${l.error}` : l.message}
            </div>
          ))}
          {!log.length && <div className="p-2 text-dim">Nothing yet.</div>}
        </div>
      </section>
    </div>
  )
}
