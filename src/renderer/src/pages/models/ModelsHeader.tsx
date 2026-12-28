import { Plus } from '@phosphor-icons/react'
import type { SystemUsage } from '@shared/types'
import { api } from '@/lib/api'
import { useCachedState } from '@/lib/cache'
import { preloadPage, preloadPages } from '@/lib/preload'
import { useSyncEffect } from '@/lib/hooks'
import { useApp, type Page } from '@/lib/store'
import { Button } from '@/components/ui'
import { SectionHeader } from '@/components/SectionHeader'
import { AddModelModal } from '../run/AddModel'
import { AddProvider } from './AddProvider'
import { ConfigureModal } from './ConfigureModal'
import { FindModels } from './FindModels'
import { ensureLocal, useLocal } from './local'
import { useModelsUi } from './ui'
import { lemonadeListId } from '@shared/lemonade'
import { ensureLemonade, useLemonade } from './lemonade'

const TABS: { page: Page; label: string }[] = [
  { page: 'providers', label: 'All' },
  { page: 'run', label: 'Local' },
  { page: 'arena', label: 'Test' }
]

export function useUsage(every: number): SystemUsage | null {
  const [usage, setUsage] = useCachedState<SystemUsage | null>('models:usage', null)
  useSyncEffect(() => {
    let on = true
    const tick = () => void api.runs.usage().then((u) => on && setUsage(u), () => undefined)
    tick()
    const t = setInterval(tick, every)
    return () => {
      on = false
      clearInterval(t)
    }
  }, [every, setUsage])
  return usage
}

export function ModelsHeader() {
  const page = useApp((s) => s.page)
  const setPage = useApp((s) => s.setPage)
  const loadProviders = useApp((s) => s.loadProviders)
  const dialog = useModelsUi((s) => s.dialog)
  const fromDisk = useModelsUi((s) => s.addFromDisk)
  const preset = useModelsUi((s) => s.providerPreset)
  const open = useModelsUi((s) => s.open)
  const close = useModelsUi((s) => s.close)
  const select = useModelsUi((s) => s.select)
  const hardware = useLocal((s) => s.hardware)
  const engines = useLocal((s) => s.engines)
  const runners = useLocal((s) => s.runners)
  useSyncEffect(() => {
    ensureLocal()
    ensureLemonade()
    return preloadPages(['providers', 'run', 'arena', 'evals'])
  }, [])
  return (
    <header className="shrink-0 border-b border-line bg-bg py-2 pl-5 pr-[max(20px,var(--window-controls))] mobile:px-3 mobile:py-2.5">
      <SectionHeader
        title="Models"
        current={page === 'evals' ? 'arena' : (TABS.find((t) => t.page === page)?.page ?? 'run')}
        tabs={TABS.map((t) => ({ id: t.page, label: t.label, open: () => setPage(t.page), onPrefetch: () => preloadPage(t.page) }))}
        actions={
          <Button size="sm" variant={page === 'arena' || page === 'evals' ? 'secondary' : 'primary'} icon={<Plus size={13} />} onClick={() => open('addProvider')}>
            Add provider
          </Button>
        }
      />

      <ConfigureModal open={dialog === 'configure'} onClose={close} />
      {dialog === 'find' && (
        <FindModels
          onClose={close}
          onOpen={(key) => {
            close()
            select(key)
            setPage('run')
          }}
        />
      )}
      <AddModelModal
        open={dialog === 'addLocal'}
        fromDisk={fromDisk}
        hardware={hardware}
        runners={runners ?? []}
        engines={engines}
        onClose={close}
        onAdded={(r) => {
          close()
          useLocal.getState().add(r)
          select(`r:${r.id}`)
          setPage('run')
        }}
        onLemonadeAdded={(name) => {
          close()
          void useLemonade.getState().refresh()
          select(`l:${lemonadeListId(name)}`)
          setPage('run')
        }}
      />
      <AddProvider
        open={dialog === 'addProvider'}
        preset={preset}
        onClose={close}
        onAdded={async (p) => {
          await loadProviders()
          setPage('providers')
          requestAnimationFrame(() => document.querySelector(`main section[aria-label="${CSS.escape(p.name)}"]`)?.scrollIntoView({ block: 'start' }))
        }}
      />
    </header>
  )
}
