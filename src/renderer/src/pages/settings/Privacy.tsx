import { useState } from 'react'
import { ShieldCheck } from '@phosphor-icons/react'
import { plural } from '@shared/text'
import type { AskBeforeSending, SentFilter, Settings } from '@shared/types'
import { api, useAsync, useEvent } from '@/lib/api'
import { bytes } from '@/lib/format'
import { isMobile } from '@/lib/platform'
import { attempt, useApp } from '@/lib/store'
import { Button, Segmented, Spinner, confirmAction } from '@/components/ui'
import { HERE } from '../models/words'
import { Group, Row } from './parts'
import { whenText } from './when'

const ASK: { value: AskBeforeSending; label: string }[] = [
  { value: 'each', label: 'Ask each time' },
  { value: 'chat', label: 'Ask once per chat' },
  { value: 'never', label: 'Don’t ask' }
]

const ASK_HINTS: Record<AskBeforeSending, string> = {
  each: 'Chats ask before every reply from a cloud model, web request and outside app',
  chat: 'Each chat asks the first time it sends something to a place outside your network',
  never: 'Cloud models, web search and outside apps'
}

const FILTERS: { value: SentFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'chats', label: 'Chats' },
  { value: 'cloth', label: 'Cloth itself' }
]

const PAGE = 50
const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

export function PrivacySection({ settings }: { settings: Settings }) {
  const update = useApp((s) => s.updateSettings)
  const [filter, setFilter] = useState<SentFilter>('all')
  const [most, setMost] = useState(PAGE)
  const { data: rows, error, reload } = useAsync(() => api.privacy.list(filter), [filter])
  const { data: summary, reload: reloadSummary } = useAsync(() => api.privacy.summary(), [])
  const refresh = () => {
    void reload()
    void reloadSummary()
  }
  useEvent('sent', refresh)

  const save = async () => {
    const path = await attempt(() => api.privacy.save())
    if (path) useApp.getState().toast(`Saved ${path}`, 'ok')
  }
  const clear = async () => {
    if (!(await confirmAction('The list is emptied. This doesn’t take back anything that was sent.', { title: 'Clear the list?', confirmLabel: 'Clear list', danger: true }))) return
    await attempt(() => api.privacy.clear())
    refresh()
  }

  return (
    <>
      <div className="mb-3.5 flex flex-wrap items-center gap-4 rounded-[10px] border border-line bg-panel px-5 py-4">
        <ShieldCheck size={26} className="shrink-0 text-ok" aria-hidden="true" />
        <div className="min-w-48 flex-1">
          <div className="text-section font-semibold tracking-tight">
            {!summary ? 'Checking what was sent' : summary.chats ? `${plural(summary.chats, 'chat')} used a cloud model this week` : 'No chats used a cloud model this week'}
          </div>
          <div className="mt-0.5 text-ui text-muted">What Cloth sends out is listed below. The list stays on {HERE}.</div>
        </div>
        {!isMobile && !!summary?.total && <Button onClick={() => void save()}>Save the list</Button>}
      </div>

      <Group note="Applies to chats. Automations, boards and buttons you press yourself don’t ask. Places on your own network are listed but never asked about.">
        <Row label="Before anything is sent out" track="askBeforeSending" hint={ASK_HINTS[settings.askBeforeSending]}>
          <Segmented value={settings.askBeforeSending} onChange={(askBeforeSending) => void update({ askBeforeSending })} items={ASK} />
        </Row>
      </Group>

      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-body font-semibold">What left {HERE}</h3>
        <Segmented
          value={filter}
          onChange={(f) => {
            setFilter(f)
            setMost(PAGE)
          }}
          items={FILTERS}
        />
      </div>
      {error ? (
        <div role="alert" className="rounded-[10px] border border-danger-line bg-danger-soft px-4 py-3 text-ui text-danger-hi">
          {error}
        </div>
      ) : !rows ? (
        <div className="flex justify-center py-8">
          <Spinner />
        </div>
      ) : !rows.length ? (
        <div className="rounded-[10px] border border-dashed border-line-strong px-4 py-8 text-center text-ui text-muted">{filter === 'all' ? 'Nothing has been sent out yet.' : 'Nothing to show here.'}</div>
      ) : (
        <div className="overflow-x-auto rounded-[10px] border border-line bg-panel">
          <table className="w-full min-w-[640px] text-left text-ui">
            <thead>
              <tr className="border-b border-line text-caption text-dim">
                <th className="px-3.5 py-2.5 font-medium">When</th>
                <th className="px-3.5 py-2.5 font-medium">Went to</th>
                <th className="px-3.5 py-2.5 font-medium">What was sent</th>
                <th className="px-3.5 py-2.5 font-medium">Why</th>
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, most).map((r) => (
                <tr key={r.id} className="border-b border-line align-top last:border-b-0">
                  <td className="whitespace-nowrap px-3.5 py-2.5 text-fg">{upper(whenText(r.at))}</td>
                  <td className="px-3.5 py-2.5">
                    <span className="selectable break-all font-mono text-caption text-fg">{r.host}</span>
                    {r.network === 'lan' && <span className="block text-caption text-dim">Your network</span>}
                  </td>
                  <td className="px-3.5 py-2.5 text-muted">
                    {r.what}
                    {(r.times > 1 || r.bytes > 0) && <span className="block text-caption text-dim">{[r.times > 1 ? `${r.times} times` : null, r.bytes > 0 ? bytes(r.bytes) : null].filter(Boolean).join(', ')}</span>}
                  </td>
                  <td className="px-3.5 py-2.5 text-muted">
                    {r.why}
                    {r.chatTitle && <span className="block text-caption text-dim">{r.chatTitle}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length > most && (
            <button type="button" onClick={() => setMost((n) => n + PAGE)} className="w-full border-t border-line px-3.5 py-2.5 text-caption text-muted outline-none hover:bg-elev hover:text-fg focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-crimson-line">
              Show more ({rows.length - most} left)
            </button>
          )}
        </div>
      )}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-[64ch] text-caption text-dim">Commands and outside programs that Cloth runs can make connections of their own. Cloth can’t see those, so they aren’t listed.</p>
        {!isMobile && !!summary?.total && (
          <Button size="sm" variant="ghost" onClick={() => void clear()}>
            Clear list
          </Button>
        )}
      </div>
    </>
  )
}
