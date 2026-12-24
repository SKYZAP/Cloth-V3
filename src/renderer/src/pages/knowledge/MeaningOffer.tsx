import { useState } from 'react'
import { Sparkle } from '@phosphor-icons/react'
import type { ModelRef } from '@shared/types'
import { embeddingRefs, meaningOffer } from '@shared/meaning-search'
import { plural } from '@shared/text'
import { api, useAsync } from '@/lib/api'
import { recall, remember } from '@/lib/prefs'
import { attempt, useApp } from '@/lib/store'
import { Button } from '@/components/ui'

const LATER = 'cloth.knowledge.meaningLater'

export function MeaningOffer({ onDone }: { onDone(): void }) {
  const settings = useApp((s) => s.settings)
  const providers = useApp((s) => s.providers)
  const [later, setLater] = useState(() => recall(LATER) === '1')
  const [busy, setBusy] = useState<string | null>(null)
  const off = !!settings && !settings.embeddingModel?.modelId
  const local = useAsync(async () => {
    if (!off || later) return null
    const lemonade = await api.lemonade.status()
    const up = lemonade.state === 'running' || lemonade.state === 'external'
    return { lemonade, models: up ? await api.lemonade.models(true) : [] }
  }, [off, later])
  if (!off || later || local.loading) return null
  const offer = meaningOffer({ settings, providers, lemonade: local.data?.lemonade ?? null, models: local.data?.models ?? [] })
  if (offer.kind === 'on') return null

  const use = async (ref: ModelRef) => {
    setBusy('Reading your documents…')
    const done = await attempt(() => api.rag.turnOnMeaning(ref))
    if (!done) return
    useApp.getState().toast(done.collections ? `Search by meaning is on for ${plural(done.collections, 'collection')}` : 'Search by meaning is on', 'ok')
    onDone()
  }
  const turnOn = async () => {
    if (offer.kind === 'setup') return useApp.getState().setPage('providers')
    if (offer.kind === 'ready') return use(offer.ref)
    setBusy('Downloading the model…')
    const ref = await attempt(async () => {
      await api.lemonade.pull({ modelName: offer.modelName })
      await useApp.getState().loadProviders()
      const found = embeddingRefs(useApp.getState().providers).find((r) => r.modelId === offer.modelName)
      if (!found) throw new Error('The model is downloaded but not listed yet. Try Turn on again in a moment.')
      return found
    })
    if (ref) await use(ref)
    else local.reload()
  }
  const detail =
    offer.kind === 'ready'
      ? `Uses ${offer.ref.modelId}, already on this computer.`
      : offer.kind === 'download'
        ? `Uses a small model on this computer.${offer.sizeGB ? ` ${offer.sizeGB < 0.1 ? '<0.1' : offer.sizeGB.toFixed(1)} GB download.` : ''}`
        : 'Needs a small embedding model. Set one up on the Models page.'
  return (
    <section aria-label="Find by meaning" className="flex flex-wrap items-center gap-3 rounded-[12px] border border-line bg-panel px-4 py-3">
      <Sparkle size={16} className="shrink-0 text-info" aria-hidden="true" />
      <div className="min-w-[200px] flex-1">
        <h2 className="text-ui font-medium">Find by meaning, not just matching words</h2>
        <p aria-live="polite" className="text-caption text-dim">
          {busy ?? detail}
        </p>
      </div>
      <Button size="sm" loading={!!busy} onClick={() => void turnOn().finally(() => setBusy(null))}>
        {offer.kind === 'setup' ? 'Open Models' : 'Turn on'}
      </Button>
      {!busy && (
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            remember(LATER, '1')
            setLater(true)
          }}
        >
          Not now
        </Button>
      )}
    </section>
  )
}
