import { useMemo, useState, type ReactNode } from 'react'
import { ChatText, Check, FolderOpen, Palette, Warning } from '@phosphor-icons/react'
import { hasReadableText, type CodeLook } from '@shared/design'
import { plural } from '@shared/text'
import { api } from '@/lib/api'
import { isMobile } from '@/lib/platform'
import { attempt } from '@/lib/store'
import { Button, Modal } from '@/components/ui'
import { presetLooks, type Look } from './Guided'
import { SampleScreen } from './Sample'

const SHOWN = 3

function Start({ icon, title, text, children }: { icon: ReactNode; title: string; text: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="grid content-start justify-items-start gap-2 rounded-[12px] border border-line bg-panel p-4">
      <span className="text-crimson-text" aria-hidden="true">
        {icon}
      </span>
      <h2 className="text-body font-semibold">{title}</h2>
      <p className="text-ui text-muted">{text}</p>
      <div className="mt-1">{children}</div>
    </section>
  )
}

export function Starts({ compact = false, onDescribe, onLooks, onLook }: { compact?: boolean; onDescribe(): void; onLooks(): void; onLook(look: Look): void }) {
  const [reading, setReading] = useState(false)
  const [found, setFound] = useState<CodeLook | null>(null)
  const choose = async () => {
    const paths = await attempt(() => api.app.pickPaths({ directory: true, title: 'Folder with your code' }))
    if (!paths?.length) return
    setReading(true)
    const look = await attempt(() => api.design.readFolder(paths[0]))
    setReading(false)
    if (look) setFound(look)
  }
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(260px,1fr))] gap-4">
      {!isMobile && (
        <Start icon={<FolderOpen size={18} />} title="Read it from my code" text="Cloth finds the colours and fonts you already use.">
          <Button size="sm" variant="primary" loading={reading} onClick={() => void choose()}>
            Choose a folder
          </Button>
        </Start>
      )}
      <Start icon={<ChatText size={18} />} title="Describe a look" text="“Calm, green, lots of space, friendly type.”">
        <Button size="sm" onClick={onDescribe}>
          Describe it
        </Button>
      </Start>
      {!compact && (
        <Start icon={<Palette size={18} />} title="Start from a finished look" text="Pick one, then change anything.">
          <Button size="sm" onClick={onLooks}>
            See all looks
          </Button>
        </Start>
      )}
      {found && (
        <FoundLook
          look={found}
          onClose={() => setFound(null)}
          onUse={() => onLook({ name: found.name, why: '', description: `Read from the code in ${found.name}`, input: found.input })}
        />
      )}
    </div>
  )
}

function FoundLook({ look, onClose, onUse }: { look: CodeLook; onClose(): void; onUse(): void }) {
  const { colors, fonts, unknownFonts, radius, files, fileCount } = look.found
  const nothing = !colors.length && !fonts.length && !unknownFonts.length && radius === null
  const ok = useMemo(() => hasReadableText(look.input), [look.input])
  return (
    <Modal
      open
      onClose={onClose}
      title={nothing ? 'No look found' : `The look in ${look.name}`}
      width={680}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          {!nothing && (
            <Button variant="primary" onClick={onUse}>
              Use this look
            </Button>
          )}
        </>
      }
    >
      {nothing ? (
        <p className="text-ui text-muted">Cloth read {plural(fileCount, 'style file')} and found no colours or fonts. Try the folder that holds your styles, or describe a look instead.</p>
      ) : (
        <div className="grid gap-4">
          <div className="pointer-events-none h-[260px] overflow-hidden rounded-[12px] border border-line" aria-hidden="true">
            <div style={{ zoom: 0.55 }}>
              <SampleScreen input={look.input} theme={look.input.mode === 'dark' ? 'dark' : 'light'} name={look.name} />
            </div>
          </div>
          <dl className="grid grid-cols-[90px_minmax(0,1fr)] gap-x-4 gap-y-2 text-ui">
            {colors.length > 0 && (
              <>
                <dt className="text-dim">Colours</dt>
                <dd className="flex flex-wrap gap-1.5">
                  {colors.map((c) => (
                    <span key={c} title={c} className="h-5 w-5 rounded-md border border-line-strong" style={{ background: c }}>
                      <span className="sr-only">{c}</span>
                    </span>
                  ))}
                </dd>
              </>
            )}
            {(fonts.length > 0 || unknownFonts.length > 0) && (
              <>
                <dt className="text-dim">Fonts</dt>
                <dd>
                  {fonts.join(', ')}
                  {unknownFonts.length > 0 && <span className="block text-caption text-dim">Not available here, so a similar font is used: {unknownFonts.join(', ')}</span>}
                </dd>
              </>
            )}
            {radius !== null && (
              <>
                <dt className="text-dim">Corners</dt>
                <dd>{radius} px</dd>
              </>
            )}
            <dt className="text-dim">Read from</dt>
            <dd className="min-w-0 break-words text-muted" title={files.join('\n')}>
              {plural(fileCount, 'file')}
            </dd>
          </dl>
          {!ok && (
            <p className="flex items-center gap-2 text-caption text-warn">
              <Warning size={14} aria-hidden="true" />
              Some text may be hard to read in these colours. You can change them in the next steps.
            </p>
          )}
        </div>
      )}
    </Modal>
  )
}

export function FinishedLooks({ onLook, onAll }: { onLook(look: Look): void; onAll(): void }) {
  const looks = useMemo(() => presetLooks().filter((l) => hasReadableText(l.input)), [])
  return (
    <section aria-label="Finished looks" className="grid gap-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-ui font-semibold">Finished looks</h2>
        {looks.length > SHOWN && (
          <Button size="sm" variant="ghost" onClick={onAll}>
            See all looks
          </Button>
        )}
      </div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(260px,1fr))] gap-4">
        {looks.slice(0, SHOWN).map((l) => (
          <article key={l.name} className="overflow-hidden rounded-[12px] border border-line bg-panel">
            <div className="pointer-events-none h-[200px] overflow-hidden border-b border-line" aria-hidden="true">
              <div style={{ zoom: 0.5 }}>
                <SampleScreen input={l.input} theme={l.input.mode === 'dark' ? 'dark' : 'light'} />
              </div>
            </div>
            <div className="flex items-center gap-3 px-4 py-3">
              <h3 className="min-w-0 flex-1 truncate text-ui font-semibold">{l.name}</h3>
              <Button size="sm" aria-label={`Use this look: ${l.name}`} onClick={() => onLook(l)}>
                Use this look
              </Button>
            </div>
          </article>
        ))}
      </div>
      <p className="flex items-center gap-2 text-ui text-muted">
        <Check size={14} className="text-ok" aria-hidden="true" />
        Every look here is checked for readable text.
      </p>
    </section>
  )
}
