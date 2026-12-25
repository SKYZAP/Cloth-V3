import { useState } from 'react'
import clsx from 'clsx'
import { ArrowSquareOut, DownloadSimple } from '@phosphor-icons/react'
import { diffusionKit } from '@shared/diffusion'
import { isPrismTernaryRef, lemonadeListId } from '@shared/lemonade'
import type { HubFileGroup } from '@shared/types'
import { api, useAsync } from '@/lib/api'
import { Button, Spinner } from '@/components/ui'
import { LemonadeSetupPrompt } from '../run/AddModel'
import { GB } from '../run/shared'
import type { Found } from './find'
import { ToggleRow } from './inspector'
import { isUp, useLemonade } from './lemonade'
import { useLocal } from './local'
import { downloadCatalog, downloadChoice, downloadHub } from './localActions'
import { SourceTags } from './ModelRow'
import { runtimeNote } from './plan'
import { gb } from './words'

interface Version {
  id: string
  name: string
  sizeGB: number | null
  tooBig: boolean
  slow: boolean
  best: boolean
  group?: HubFileGroup
}

const quantIn = (checkpoint: string | undefined) => (checkpoint?.includes(':') ? checkpoint.split(':').pop()! : null)

function versionsOf(found: Found, groups: HubFileGroup[]): Version[] {
  const own: Version[] =
    found.choice || found.catalog
      ? [
          {
            id: 'own',
            name: found.choice?.featured?.quant ?? quantIn(found.catalog?.checkpoint) ?? 'Standard',
            sizeGB: found.sizeGB,
            tooBig: found.place === 'too-big',
            slow: found.place === 'ram',
            best: found.place !== 'too-big'
          }
        ]
      : []
  const best = own.some((v) => v.best)
  return [
    ...own,
    ...groups
      .filter((g) => g.quant.toLowerCase() !== own[0]?.name.toLowerCase())
      .map((g) => ({ id: g.quant, name: g.quant, sizeGB: g.size / GB, tooBig: g.fit === 'too-big', slow: g.fit === 'ram', best: !best && g.recommended && g.fit !== 'too-big', group: g }))
  ]
}

export function GetPanel({ found, onStarted }: { found: Found; onStarted(key: string): void }) {
  const status = useLemonade((s) => s.status)
  const engines = useLocal((s) => s.engines)
  const { hub, choice, catalog } = found
  const { data: files, error, loading, reload } = useAsync(async () => (hub ? api.runs.hubFiles(hub.id, hub.params) : null), [hub?.id])
  const [picked, setPicked] = useState<string | null>(null)
  const [vision, setVision] = useState(true)
  const [busy, setBusy] = useState(false)
  const versions = versionsOf(found, files?.groups ?? [])
  const version = versions.find((v) => v.id === picked) ?? versions.find((v) => v.best) ?? versions.find((v) => !v.tooBig) ?? versions[0] ?? null
  const projector = version?.group && files ? ([...files.projectors].sort((a, b) => a.size - b.size)[0] ?? null) : null
  const kitMissing = !!hub?.image && !!version?.group && !diffusionKit(hub.id)
  const own = choice?.source === 'runner' || (!!version?.group && (isPrismTernaryRef(hub?.id) || isPrismTernaryRef(version.name)))
  const ready = own || isUp(status) || (!!status?.installed && !catalog)
  const total = version?.sizeGB ? version.sizeGB + (projector && vision ? projector.size / GB : 0) : null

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
      <div className="grid min-h-0 flex-1 content-start gap-4 overflow-y-auto px-5 pb-5 pt-1">
        {versions.length > 0 && (
          <fieldset>
            <legend className="mb-1.5 text-ui font-semibold text-fg">Version</legend>
            {versions.map((v) => (
              <label key={v.id} className={clsx('flex min-h-11 items-center gap-3 rounded-lg px-2 text-ui has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-crimson-line', version?.id === v.id ? 'bg-elev-2' : 'hover:bg-elev', v.tooBig && 'opacity-60')}>
                <input type="radio" name={`version-${found.key}`} checked={version?.id === v.id} onChange={() => setPicked(v.id)} className="accent-[var(--color-crimson)]" />
                <span className="min-w-0 flex-1 truncate font-mono text-caption" translate="no" title={v.name}>
                  {v.name}
                </span>
                <span className={clsx('text-caption', v.best ? 'text-ok' : 'text-dim')}>{v.tooBig ? 'Too big' : v.best ? 'Recommended' : v.slow ? 'Slow' : ''}</span>
                <span className="w-16 text-right tabular-nums text-muted">{v.sizeGB ? gb(v.sizeGB) : ''}</span>
              </label>
            ))}
          </fieldset>
        )}
        {loading && hub && (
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
          <div className="flex min-h-7 items-center justify-between gap-3">
            <dt className="text-muted">Found on</dt>
            <dd className="flex gap-1.5">
              <SourceTags on={found.on} />
            </dd>
          </div>
          {found.maker && (
            <div className="flex min-h-7 items-center justify-between gap-3">
              <dt className="text-muted">Made by</dt>
              <dd translate="no">{found.maker}</dd>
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
        {!ready && version && <LemonadeSetupPrompt compact />}
        {kitMissing && <p className="text-caption text-warn">Cloth can’t set up this image model yet.</p>}
        {note && <p className="text-caption text-muted">{note}</p>}
        <Button variant="primary" className="h-9" icon={<DownloadSimple size={14} />} loading={busy} disabled={!version || version.tooBig || !ready || kitMissing} onClick={() => void download()}>
          {version?.tooBig ? 'Too big' : total ? `Download ${gb(total)}` : version ? 'Download, size unknown' : 'Download'}
        </Button>
      </div>
    </section>
  )
}
