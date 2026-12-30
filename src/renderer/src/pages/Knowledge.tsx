import { useEffect, useMemo, useRef, useState } from 'react'
import { FolderPlus, GraduationCap, Plus } from 'lucide-react'
import type { CollectionFreshness, IngestProgress, RagDocument } from '@shared/types'
import { warned } from '@shared/failures'
import { plural } from '@shared/text'
import { api, useAsync, useEvent } from '@/lib/api'
import { useBackHandler } from '@/lib/back'
import { useWindowKey } from '@/lib/hooks'
import { hasCache, setCache, useCachedState } from '@/lib/cache'
import { isMobile } from '@/lib/platform'
import { attempt, useApp } from '@/lib/store'
import { Button } from '@/components/ui'
import { Inspector, InspectorHead, refocus } from '@/components/Inspector'
import { KnowledgeHeader } from '@/components/KnowledgeHeader'
import { PageBody } from '@/components/Page'
import { AddFiles } from './knowledge/AddFiles'
import { CollectionPage } from './knowledge/CollectionPage'
import { CollectionTable } from './knowledge/CollectionTable'
import { MeaningOffer } from './knowledge/MeaningOffer'
import { AddSources, CollectionSettings, DocView, NewCollection } from './knowledge/panels'
import { SearchPanel } from './knowledge/SearchPanel'

type Open = { kind: 'add' } | { kind: 'doc'; id: string } | { kind: 'settings' } | null

export function KnowledgePage() {
  const collections = useApp((s) => s.collections)
  const loadCollections = useApp((s) => s.loadCollections)
  const hasModel = useApp((s) => !!s.settings?.defaultModel)
  const [openId, setOpenId] = useState<string | null>(null)
  const [docsBy, setDocsBy] = useCachedState<Record<string, RagDocument[]>>('knowledge:docsBy', {})
  const [creating, setCreating] = useState(false)
  const [adding, setAdding] = useState(false)
  const [loaded, setLoaded] = useState(() => collections.length > 0 || hasCache('knowledge:loaded'))
  const [open, setOpen] = useState<Open>(null)
  const [log, setLog] = useState<IngestProgress[]>([])
  const [loadingExamples, setLoadingExamples] = useState(false)
  const refreshTimer = useRef<number | null>(null)
  const loadedCols = useRef(new Set<string>())
  const dirtyCols = useRef(new Set<string>())

  const loadDocs = async (ids: string[]) => {
    if (!ids.length) return
    const lists = await Promise.all(ids.map((id) => api.rag.documents(id).then((d) => [id, d] as const, () => [id, [] as RagDocument[]] as const)))
    for (const [id] of lists) loadedCols.current.add(id)
    setDocsBy((cur) => ({ ...cur, ...Object.fromEntries(lists) }))
  }
  useEffect(() => {
    void loadCollections().then(() => {
      setCache('knowledge:loaded', true)
      setLoaded(true)
    })
  }, [loadCollections])
  useEffect(() => {
    if (openId && !collections.some((c) => c.id === openId)) setOpenId(null)
    const ids = new Set(collections.map((c) => c.id))
    for (const id of loadedCols.current) if (!ids.has(id)) loadedCols.current.delete(id)
    const missing = collections.map((c) => c.id).filter((id) => !loadedCols.current.has(id))
    if (missing.length) void loadDocs(missing)
  }, [collections])
  useEvent('ingest', (p) => {
    setLog((l) => [p, ...l].slice(0, 200))
    dirtyCols.current.add(p.collectionId)
    if (refreshTimer.current) return
    refreshTimer.current = window.setTimeout(() => {
      refreshTimer.current = null
      const ids = [...dirtyCols.current]
      dirtyCols.current.clear()
      void loadDocs(ids)
      void loadCollections()
      fresh.reload()
    }, 600)
  })

  const ids = collections.map((c) => c.id).join()
  const fresh = useAsync(
    async () => Object.fromEntries((await Promise.all(collections.map((c) => api.rag.freshness(c.id).catch(warned('checking for changed files', null))))).filter((f): f is CollectionFreshness => !!f).map((f) => [f.collectionId, f])),
    [ids],
    'knowledge:fresh'
  )
  const update = async (id: string) => {
    const r = await attempt(() => api.rag.updateChanged(id))
    if (r) useApp.getState().toast(r.removed ? `Updating ${plural(r.queued, 'file')}; removed ${r.removed} that are gone` : `Updating ${plural(r.queued, 'file')}`, 'info')
    await loadDocs([id])
    fresh.reload()
  }
  const active = collections.find((c) => c.id === openId)
  const docs = active ? docsBy[active.id] : undefined
  const hasExamples = collections.some((c) => c.name === 'Cloth examples')
  const openCollection = (id: string) => {
    setOpen(null)
    setOpenId(id)
    refocus('knowledge-back')
  }
  const back = () => {
    const id = openId
    setOpen(null)
    setOpenId(null)
    refocus(id)
  }
  useBackHandler(!!active && !open, back)
  useWindowKey(
    (e) => {
      if (!active || open || e.key !== 'Escape' || e.defaultPrevented || document.querySelector('[role="dialog"][aria-modal="true"], [role="alertdialog"]')) return
      e.preventDefault()
      e.stopPropagation()
      back()
    },
    [active, open],
    true
  )
  const loadExamples = async () => {
    setLoadingExamples(true)
    const col = await attempt(() => api.rag.loadExamples())
    setLoadingExamples(false)
    await loadCollections()
    if (col) openCollection(col.id)
    else if (col === null) useApp.getState().toast('No example documents are bundled with this build', 'info')
  }
  const openKey = open?.kind === 'doc' ? open.id : (open?.kind ?? null)
  const close = () => {
    const key = openKey
    setOpen(null)
    refocus(key)
  }
  const names = useMemo(() => Object.fromEntries(collections.map((c) => [c.id, c.name])), [collections])

  if (loaded && !collections.length)
    return (
      <div className="flex h-full flex-col overflow-y-auto bg-bg">
        <KnowledgeHeader page="knowledge" />
        <div className="mx-auto grid max-w-[520px] flex-1 content-center justify-items-center gap-3 px-5 py-10 text-center">
          <h2 className="text-section font-semibold tracking-tight">Give Cloth something to know</h2>
          <p className="text-ui text-muted">Add files or a folder. Chats search them and show where each answer came from.</p>
          <div className="mt-2 flex flex-wrap justify-center gap-2">
            <Button icon={<GraduationCap size={13} />} loading={loadingExamples} onClick={() => void loadExamples()}>
              Load the examples
            </Button>
            <Button variant={isMobile ? 'primary' : 'secondary'} onClick={() => setCreating(true)}>
              New collection
            </Button>
            {!isMobile && (
              <Button variant="primary" icon={<Plus size={13} />} onClick={() => setAdding(true)}>
                Add files or a folder
              </Button>
            )}
          </div>
        </div>
        {creating && <NewCollection onClose={() => setCreating(false)} onCreated={(c) => openCollection(c.id)} />}
        {adding && <AddFiles collections={collections} onClose={() => setAdding(false)} onAdded={openCollection} />}
      </div>
    )

  return (
    <div className="relative flex h-full flex-col bg-bg">
      <KnowledgeHeader
        page="knowledge"
        actions={
          !active ? (
            <>
              {!hasExamples && (
                <Button size="sm" aria-label="Load the examples" title="Load the examples" icon={<GraduationCap size={13} />} loading={loadingExamples} onClick={() => void loadExamples()}>
                  <span className="@max-[780px]:hidden">Load the examples</span>
                </Button>
              )}
              <Button size="sm" variant={isMobile ? 'primary' : 'secondary'} aria-label="New collection" title="New collection" icon={<FolderPlus size={13} />} onClick={() => setCreating(true)}>
                <span className="@max-[780px]:hidden">New collection</span>
              </Button>
              {!isMobile && (
                <Button size="sm" variant="primary" aria-label="Add files or a folder" icon={<Plus size={13} />} onClick={() => setAdding(true)}>
                  <span>
                    Add files<span className="@max-[780px]:hidden"> or a folder</span>
                  </span>
                </Button>
              )}
            </>
          ) : undefined
        }
      />
      <PageBody className="flex flex-col gap-4">
          {active ? (
            <CollectionPage
              key={active.id}
              collection={active}
              docs={docs}
              fresh={fresh.data?.[active.id]}
              onUpdate={() => update(active.id)}
              onBack={back}
              onAdd={() => setOpen({ kind: 'add' })}
              onSettings={() => setOpen({ kind: 'settings' })}
              onOpenDoc={(id) => setOpen({ kind: 'doc', id })}
            />
          ) : (
            <>
              {collections.length > 0 && <SearchPanel collections={collections} placeholder="Search all collections" names={names} start={hasModel ? 'ask' : 'search'} />}
              <MeaningOffer onDone={() => void loadCollections()} />
              <CollectionTable collections={collections} docsBy={docsBy} fresh={fresh.data ?? {}} checking={fresh.loading && !fresh.data} onOpen={openCollection} onUpdate={update} />
            </>
          )}
      </PageBody>

      <Inspector open={!!open && !!active} label={open?.kind === 'add' ? 'Add sources' : open?.kind === 'settings' ? `${active?.name} settings` : 'Document'} onClose={close} width={760}>
        {active && open?.kind === 'add' && (
          <>
            <InspectorHead title={`Add to ${active.name}`} onClose={close} />
            <div className="min-h-0 flex-1 overflow-y-auto">
              <AddSources collection={active} log={log.filter((l) => l.collectionId === active.id)} />
            </div>
          </>
        )}
        {active && open?.kind === 'settings' && (
          <CollectionSettings
            key={active.id}
            collection={active}
            docs={docs ?? []}
            onClose={close}
            onDeleted={() => {
              setOpen(null)
              setOpenId(null)
            }}
          />
        )}
        {active && open?.kind === 'doc' && <DocView doc={docs?.find((d) => d.id === open.id)} onClose={close} reload={() => loadDocs([active.id]).then(() => loadCollections())} />}
      </Inspector>
      {creating && <NewCollection onClose={() => setCreating(false)} onCreated={(c) => openCollection(c.id)} />}
        {adding && <AddFiles collections={collections} onClose={() => setAdding(false)} onAdded={openCollection} />}
    </div>
  )
}
