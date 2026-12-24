import { useState } from 'react'
import { ArrowCounterClockwise, Check } from '@phosphor-icons/react'
import { plural } from '@shared/text'
import type { Settings } from '@shared/types'
import { isMobile } from '@/lib/platform'
import { changedSettings, resetSettings } from '@/lib/settings-changes'
import { openSettingsSection } from '@/lib/settings-place'
import { sectionById } from '@/lib/settings-sections'
import { useApp } from '@/lib/store'
import { Button, Modal } from '@/components/ui'

export function ChangesLine({ settings }: { settings: Settings }) {
  const [open, setOpen] = useState(false)
  const update = useApp((s) => s.updateSettings)
  const changed = changedSettings(settings).filter((t) => !(isMobile && sectionById(t.section).desktopOnly))
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-1 text-caption text-muted">
      <Check size={13} className="shrink-0 text-ok" aria-hidden="true" />
      <span>
        Changes save by themselves.{' '}
        {changed.length ? `${plural(changed.length, 'setting')} ${changed.length === 1 ? 'differs' : 'differ'} from the defaults.` : 'Everything here is at its default.'}
      </span>
      {changed.length > 0 && (
        <button type="button" onClick={() => setOpen(true)} className="rounded font-medium text-crimson-text outline-none hover:underline focus-visible:ring-2 focus-visible:ring-crimson-line">
          Review {changed.length === 1 ? 'it' : 'them'}
        </button>
      )}
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Changed settings"
        footer={
          <>
            <Button disabled={!changed.length} onClick={() => void update(resetSettings(settings, changed))}>
              Reset all
            </Button>
            <Button variant="primary" onClick={() => setOpen(false)}>
              Done
            </Button>
          </>
        }
      >
        {changed.length ? (
          <ul className="divide-y divide-line">
            {changed.map((t) => (
              <li key={t.key} className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false)
                    openSettingsSection(t.section)
                  }}
                  className="min-w-0 flex-1 rounded text-left outline-none hover:underline focus-visible:ring-2 focus-visible:ring-crimson-line"
                >
                  <span className="block text-ui font-medium text-fg">{t.name}</span>
                  <span className="block text-caption text-dim">{sectionById(t.section).name}</span>
                </button>
                <Button size="sm" icon={<ArrowCounterClockwise size={13} />} aria-label={`Reset ${t.name}`} onClick={() => void update(t.reset(settings))}>
                  Reset
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-ui text-muted">Every setting is at its default.</p>
        )}
        <p className="mt-3 text-caption text-dim">Models, instructions, reasoning levels and connections are yours to choose, so they aren’t listed here.</p>
      </Modal>
    </div>
  )
}
