import { useState, type ReactNode } from 'react'
import clsx from 'clsx'
import { ArrowSquareOut, DownloadSimple } from '@phosphor-icons/react'
import { diffusionKit } from '@shared/diffusion'
import { isPrismTernaryRef, lemonadeListId } from '@shared/lemonade'
import type { HubFiles, HubModel } from '@shared/types'
import { api, useAsync } from '@/lib/api'
import { Button, Spinner } from '@/components/ui'
import { LemonadeSetupPrompt } from '../run/AddModel'
import { GB } from '../run/shared'
import { reposOf, versionsOf, type Found, type Here } from './find'
import { ToggleRow } from './inspector'
import { isUp, useLemonade } from './lemonade'
import { useLocal } from './local'
import { downloadCatalog, downloadChoice, downloadHub } from './localActions'
import { SourceTags } from './ModelRow'
import { runtimeNote } from './plan'
import { gb } from './words'

async function readRepos(repos: HubModel[]): Promise<{ hub: HubModel; files: HubFiles }[]> {
  const read = await Promise.allSettled(repos.map(async (hub) => ({ hub, files: await api.runs.hubFiles(hub.id, hub.params) })))
  const ok = read.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []))
  const failed = read.find((r) => r.status === 'rejected')
  if (!ok.length && failed) throw failed.reason
  return ok
}

export function GetPanel({ found, here, top, onStarted, onOpen }: { found: Found; here?: Here[]; top?: ReactNode; onStarted(key: string): void; onOpen?(key: string): void }) {
  const status = useLemonade((s) => s.status)
  const engines = useLocal((s) => s.engines)
  const repos = reposOf(found)
  const { data: files, error, loading, reload } = useAsync(() => readRepos(repos), [repos.map((r) => r.id).join()])
  const [picked, setPicked] = useState<string | null>(null)
  const [vision, setVision] = useState(true)
  const [busy, setBusy] = useState(false)
  const versions = versionsOf(found, files ?? [], here)
  const version = versions.find((v) => v.id === picked) ?? versions.find((v) => v.best) ?? versions.find((v) => !v.tooBig) ?? versions[0] ?? null
  const choice = version?.from?.choice
  const catalog = version?.from?.catalog
  const hub = version?.hub ?? repos[0]
  const projector = version?.projector ?? null
  const kitMissing = !!hub?.image && !!version?.group && !diffusionKit(hub.id)
  const own = choice?.source === 'runner' || (!!version?.group && (isPrismTernaryRef(hub?.id) || isPrismTernaryRef(version.name)))
  const ready = own || isUp(status) || (!!status?.installed && !catalog)
  const total = version?.sizeGB ? version.sizeGB + (projector && vision && !hub?.image ? projector.size / GB : 0) : null
  const makers = new Set(versions.map((v) => v.maker))
  const installed = onOpen ? version?.installed : null

  const download = async () => {
    if (!version) return
    setBusy(true)
    if (version.group && hub) {
      const got = await downloadHub(hub, version.group, projector && vision ? projector.path : null)
      if (got && 'runner' in got) {
        useLocal.getState().add(got.runner)
        onStarted(`r:${got.runner.id}`)
      } else if (got) {
        onStarted(`l:${lemonadeListId(got.name)}`)
      }
    } else if (choice) {
      const got = await downloadChoice(choice)
      if (got) onStarted(choice.source === 'runner' ? `r:${choice.id}` : `l:${got.ref.modelId}`)
    } else if (catalog) {
      void downloadCatalog(catalog.id)
      onStarted(`l:${catalog.id}`)
    }
    setBusy(false)
  }

  const note = choice ? runtimeNote(engines, choice) : null
  return (
    <section aria-label={`${found.name} details`} className="flex min-h-0 flex-1 flex-col">
      <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] content-start gap-4 overflow-y-auto px-5 pb-5 pt-1">
        {top}
        {versions.length > 0 && (
          <fieldset className="min-w-0">
            <legend className="mb-1.5 text-ui font-semibold text-fg">Versions</legend>
            {versions.map((v) => (
              <label key={v.id} className={clsx('flex min-h-9 min-w-0 items-center gap-2.5 rounded-lg px-2 text-ui mobile:min-h-11 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-crimson-line', version?.id === v.id ? 'bg-elev-2' : 'hover:bg-elev', v.tooBig && 'opacity-60')}>
                <input type="radio" name={`version-${found.key}`} checked={version?.id === v.id} onChange={() => setPicked(v.id)} className="shrink-0 accent-[var(--color-crimson)]" />
                <span className="flex min-w-0 flex-1 items-baseline gap-2" translate="no" title={makers.size > 1 && v.maker ? `${v.name}, from ${v.maker}` : v.name}>
                  <span className="shrink-0 font-mono text-caption">{v.name}</span>
                  {makers.size > 1 && v.maker && <span className="min-w-0 truncate text-caption text-dim">{v.maker}</span>}
                </span>
                <span className={clsx('shrink-0 text-caption', v.installed || v.best ? 'text-ok' : 'text-dim')}>{v.installed ? 'Installed' : v.tooBig ? 'Too big' : v.best ? 'Recommended' : v.slow ? 'Slow' : ''}</span>
                <span className="w-14 shrink-0 text-right tabular-nums text-muted">{v.sizeGB ? gb(v.sizeGB) : ''}</span>
              </label>
            ))}
          </fieldset>
        )}
        {loading && repos.length > 0 && (
          <p role="status" className="flex items-center gap-2 text-ui text-dim">
            <Spinner size={13} /> Reading the versions…
          </p>
        )}
        {error && (
          <div role="alert" className="grid gap-2 text-ui text-danger-hi">
            <p className="break-words">{error}</p>
            <Button size="sm" className="justify-self-start" onClick={() => void reload()}>
              Try again
            </Button>
          </div>
        )}
        {files && !versions.length && <p className="text-ui text-muted">This one has no version Cloth can run.</p>}
        {projector && !hub?.image && <ToggleRow title={`Read images, ${gb(projector.size / GB)}`} checked={vision} onChange={setVision} />}
        <dl className="grid gap-2 text-ui">
          <div className="flex min-h-7 min-w-0 items-center justify-between gap-3">
            <dt className="text-muted">Found on</dt>
            <dd className="flex gap-1.5">
              <SourceTags on={found.on} />
            </dd>
          </div>
          {version?.maker && (
            <div className="flex min-h-7 items-center justify-between gap-3">
              <dt className="text-muted">Made by</dt>
              <dd className="min-w-0 truncate" translate="no" title={version.maker}>
                {version.maker}
              </dd>
            </div>
          )}
        </dl>
        {hub && (
          <Button size="sm" variant="ghost" className="justify-self-start" icon={<ArrowSquareOut size={13} />} onClick={() => void api.app.openExternal(`https://huggingface.co/${hub.id}`)}>
            Open on Hugging Face
          </Button>
        )}
      </div>
      <div className="grid shrink-0 gap-2 border-t border-line px-5 pb-4 pt-3.5">
        {!ready && version && !installed && <LemonadeSetupPrompt compact />}
        {kitMissing && <p className="text-caption text-warn">Cloth can’t set up this image model yet.</p>}
        {note && <p className="text-caption text-muted">{note}</p>}
        {installed ? (
          <Button className="h-9" onClick={() => onOpen?.(installed)}>
            Load options
          </Button>
        ) : (
          <Button variant="primary" className="h-9" icon={<DownloadSimple size={14} />} loading={busy} disabled={!version || version.tooBig || !ready || kitMissing} onClick={() => void download()}>
          {version?.tooBig ? 'Too big' : total ? `Download ${gb(total)}` : version ? 'Download, size unknown' : 'Download'}
        </Button>
        )}
      </div>
    </section>
  )
}
